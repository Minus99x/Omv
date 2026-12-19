// Browser UI integration: real Wallet Standard registry and SDK signatures,
// simulated wallet providers and local RPC responses. No network/ledger writes.
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
(async()=>{
  const js=buildSync({stdin:{contents:`
    export {mountRecoveryApp} from './recovery-app.mjs';
    export {getWallets} from '@mysten/wallet-standard';
    export {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
    export {Transaction} from '@mysten/sui/transactions';
    export {toBase58,fromBase64} from '@mysten/sui/utils';
    export {coinLayout} from './vault-state.mjs';
    export {coinType,coinObjectType} from './coin-type.mjs';
  `,resolveDir:__dirname},bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try{
    const p=await browser.newPage({viewport:{width:375,height:800}});
    await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
    await p.goto('https://localhost/');
    await p.addScriptTag({content:js});
    const fixture=await p.evaluate(async()=>{
      const {mountRecoveryApp,getWallets,Ed25519Keypair,Transaction,toBase58,coinLayout,coinType,coinObjectType}=Omega;
      const keys=Array.from({length:4},()=>new Ed25519Keypair());
      const [owner,destination,g1,g2]=keys.map(k=>k.toSuiAddress());
      const packageId='0x'+'12'.repeat(32),chainIdentifier=toBase58(new Uint8Array(32));
      const address='0x'+'34'.repeat(32),coinId='0x'+'56'.repeat(32),type=coinType('0x42::asset::TOKEN');
      const stats=window.stats={connect:0,proof:0,sign:0,send:0};
      const providers=keys.map((key,i)=>{
        const listeners=new Set();
        const account={address:key.toSuiAddress(),chains:[i===1?'sui:mainnet':'sui:localnet'],
          features:['sui:signTransaction','sui:signPersonalMessage'],publicKey:key.getPublicKey().toRawBytes()};
        const wallet={name:['Owner wallet','Mainnet wallet','Guardian one','Guardian two'][i],version:'1.0.0',
          icon:'data:image/svg+xml,<svg/>',chains:account.chains,accounts:[],
          features:{'standard:connect':{version:'1.0.0',async connect(){
            stats.connect++;wallet.accounts=[account];return {accounts:wallet.accounts};
          }},'standard:events':{version:'1.0.0',on(event,cb){listeners.add(cb);return ()=>listeners.delete(cb)}},
          'sui:signPersonalMessage':{version:'1.0.0',async signPersonalMessage({message,account:a,chain}){
            if(a!==account||chain!=='sui:localnet')throw Error('Wrong identity');
            stats.proof++;return key.signPersonalMessage(message);
          }},'sui:signTransaction':{version:'2.0.0',async signTransaction({transaction,account:a,chain}){
            if(a!==account||chain!=='sui:localnet')throw Error('Wrong identity');
            stats.sign++;const tx=Transaction.from(await transaction.toJSON());
            const data=tx.getData();
            window.reviewed={sender:data.sender,call:data.commands.at(-1).MoveCall,commands:data.commands.length,inputs:data.inputs};
            return key.signTransaction(await tx.build());
          }}},disconnect(){wallet.accounts=[];for(const cb of listeners)cb({accounts:[]})}};
        return wallet;
      });
      const registry=getWallets();
      const unreg=registry.register(...providers);
      const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier}),
        listCoins:async({owner:actor,coinType:asset,limit})=>{
          if(actor!==owner||asset!==type||limit!==20)return {objects:[],hasNextPage:false};
          return {objects:[{objectId:coinId,type:coinObjectType(type),owner:{$kind:'AddressOwner',AddressOwner:owner},
            version:'7',digest:toBase58(new Uint8Array(32).fill(7)),balance:'713'}],hasNextPage:false};
        },
        getObject:async({objectId})=>{
          if(objectId!==coinId)throw Error('Unknown coin');
          return {object:{type:coinObjectType(type),owner:{$kind:'AddressOwner',AddressOwner:owner},
            version:'7',digest:toBase58(new Uint8Array(32).fill(7)),content:coinLayout.serialize({id:coinId,balance:713n}).toBytes()}};
        },
        core:{resolveTransactionPlugin:()=>async(data,options,next)=>{
          data.gasData.price='1000';data.gasData.budget='5000000';
          data.gasData.payment=[{objectId:address,version:'1',digest:'1'.repeat(32)}];
          await next();
        }},
        executeTransaction:async()=>{stats.send++;throw Error('No live submission in browser fixture');}};
      window.dispose=await mountRecoveryApp(document.querySelector('main'),{client,packageId,chainIdentifier});
      window.disconnectOwner=()=>providers[0].disconnect();
      window.unregister=unreg;
      return {owner,destination,g1,g2,packageId,coinId,type};
    });
    const select=async(name,address)=>{
      await p.getByRole('button',{name:'Connect '+name,exact:true}).click();
      await p.getByRole('button',{name:name+' · '+address,exact:true}).click();
    };
    assert.equal(await p.getByText('Connect Mainnet wallet',{exact:true}).count(),0);
    assert.equal(await p.getByText('No account selected.').count(),1);
    await p.evaluate(()=>document.querySelector('main').shadowRoot.querySelector('#providers button').click());
    assert.deepEqual(await p.evaluate(()=>stats),{connect:0,proof:0,sign:0,send:0});
    await select('Owner wallet',fixture.owner);
    await p.getByLabel('Amount in MIST',{exact:true}).fill('1000000');
    await p.getByLabel('Fixed rescue address').fill(fixture.destination);
    await p.getByLabel('Guardian addresses, one per line',{exact:true}).fill(fixture.g1+'\n'+fixture.g2);
    await p.getByLabel('Required approvals',{exact:true}).fill('2');
    await p.getByLabel('Inactivity period').fill('1');
    const start=p.getByRole('button',{name:'Start owner and guardian proofs'});
    const prepare=p.getByRole('button',{name:'Prepare verified enrollment'});
    const proof=p.getByRole('button',{name:'Sign enrollment key proof'});
    await start.click();
    await proof.click();await p.getByText('Enrollment key proof verified. No transaction sent.').waitFor();
    assert(await prepare.isDisabled());
    // Policy edits must discard previously collected signatures.
    await p.getByLabel('Amount in MIST',{exact:true}).fill('1000001');
    await p.getByText('No enrollment session.').waitFor();
    await p.getByLabel('Amount in MIST',{exact:true}).fill('1000000');
    await start.click();await proof.click();await p.getByText('Owner: verified · Guardians: 0/2 · Active').waitFor();
    await select('Guardian one',fixture.g1);await proof.click();await p.getByText('Owner: verified · Guardians: 1/2 · Active').waitFor();
    await select('Guardian two',fixture.g2);await proof.click();await p.getByText('Owner: verified · Guardians: 2/2 · Active').waitFor();
    assert(await prepare.isDisabled());
    await p.getByRole('button',{name:'Owner wallet · '+fixture.owner,exact:true}).click();
    assert(await prepare.isEnabled());await prepare.click();
    const panel=p.locator('#panel');
    assert.equal(await panel.locator('[name=amountMist]').inputValue(),'1000000');
    assert.equal(await panel.locator('[name=destination]').inputValue(),fixture.destination);
    assert.equal(await panel.locator('[name=amountMist]').getAttribute('readonly'),'');
    await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
    await p.getByRole('button',{name:'Request signature'}).click({timeout:10000});
    await p.getByText('Signed. Not submitted.').waitFor();
    assert(await prepare.isDisabled());
    await p.getByText('Owner: pending · Guardians: 0/2 · Closed or expired').waitFor();
    const result=await p.evaluate(()=>({stats,reviewed}));
    assert.equal(result.reviewed.sender,fixture.owner);
    assert.equal(result.reviewed.call.package,fixture.packageId);
    assert.equal(result.reviewed.call.function,'enroll');
    assert.equal(result.reviewed.commands,2);
    assert.equal(result.stats.sign,1);assert.equal(result.stats.send,0);
    await p.evaluate(()=>disconnectOwner());
    assert.equal(await p.getByRole('button',{name:'Submit signed local transaction'}).count(),0);
    assert(await prepare.isDisabled());
    await select('Owner wallet',fixture.owner);
    await p.getByRole('button',{name:'Open existing vault actions'}).click();
    assert.equal(await panel.locator('option[value=enroll]').count(),0);
    assert.equal(await panel.locator('[name=kind]').inputValue(),'heartbeat');
    // Native type, exact owned coin and raw amount are displayed in the
    // consent UI. The fixture has no real node and never submits.
    await p.getByLabel('Non-SUI coin type (optional)').fill(fixture.type);
    await p.getByRole('button',{name:'Find owned coins of this type'}).click();
    await p.getByRole('button',{name:'Use 713 base units · '+fixture.coinId,exact:true}).click();
    assert.equal(await p.getByLabel('Whole owned coin ID (required for non-SUI)').inputValue(),fixture.coinId);
    assert.equal(await p.getByLabel('Amount in base units',{exact:true}).inputValue(),'713');
    await start.click();await proof.click();await p.getByText('Owner: verified · Guardians: 0/2 · Active').waitFor();
    await p.getByRole('button',{name:'Guardian one · '+fixture.g1,exact:true}).click();
    await proof.click();await p.getByText('Owner: verified · Guardians: 1/2 · Active').waitFor();
    await p.getByRole('button',{name:'Guardian two · '+fixture.g2,exact:true}).click();
    await proof.click();await p.getByText('Owner: verified · Guardians: 2/2 · Active').waitFor();
    await p.getByRole('button',{name:'Owner wallet · '+fixture.owner,exact:true}).click();
    await prepare.click();
    assert.equal(await panel.locator('[name=coinType]').inputValue(),fixture.type);
    assert.equal(await panel.locator('[name=coinId]').inputValue(),fixture.coinId);
    assert.equal(await panel.locator('[name=amountMist]').inputValue(),'713');
    await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
    await p.getByRole('button',{name:'Request signature'}).click({timeout:10000});
    await p.getByText('Signed. Not submitted.').waitFor();
    const typed=await p.evaluate(()=>reviewed);
    assert.equal(typed.commands,1);assert.deepEqual(typed.call.typeArguments,[fixture.type]);
    assert.equal(typed.inputs[0].Object.ImmOrOwnedObject.objectId,fixture.coinId);
    await p.evaluate(()=>unregister());
    assert.equal(await panel.locator('form').count(),0);
    assert.equal(await p.getByText('No eligible localnet Wallet Standard provider detected.').count(),1);
    assert.deepEqual(await p.evaluate(()=>stats),{connect:4,proof:7,sign:2,send:0});
    assert(await p.evaluate(()=>document.body.scrollWidth<=375));
    await p.evaluate(()=>dispose());assert.equal(await p.getByText('OmegaVault recovery',{exact:true}).count(),0);
    console.log('PASS: Wallet Standard registry, explicit connection, policy edit invalidation, owner + 2 guardians, owner-only review, typed whole-coin and SUI signed transactions, disconnect/unregister invalidation, no send, mobile width');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
