// Browser-to-ledger acceptance test. Only the wallet provider is a disposable
// Wallet Standard fixture; every RPC response and effect comes from Sui.
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {setTimeout:sleep}=require('node:timers/promises');
(async()=>{
  assert.equal(process.env.OMEGAVAULT_ISOLATED_LEDGER,'1','Run only in the network-disabled ledger container');
  const line=readFileSync(process.argv[2],'utf8').split('\n').find(l=>l.startsWith('OMEGAVAULT_VAULT '));
  assert(line,'Verified policy ledger output required');
  const {pkg:packageId,chainIdentifier}=JSON.parse(line.slice('OMEGAVAULT_VAULT '.length));
  const {SuiGrpcClient}=await import('@mysten/sui/grpc');
  const {Ed25519Keypair}=await import('@mysten/sui/keypairs/ed25519');
  const {getFaucetHost,requestSuiFromFaucetV2}=await import('@mysten/sui/faucet');
  const {readVault}=await import('./vault-state.mjs');
  const {readClosure}=await import('./recovery-receipt.mjs');
  const client=new SuiGrpcClient({network:'localnet',baseUrl:'http://127.0.0.1:9000'});
  assert.equal((await client.getChainIdentifier()).chainIdentifier,chainIdentifier);
  const keys=Array.from({length:3},()=>new Ed25519Keypair());
  const [owner,g1,g2]=keys.map(k=>k.toSuiAddress());
  const destination=new Ed25519Keypair().toSuiAddress();
  const balance=async address=>BigInt((await client.getBalance({owner:address})).balance.balance);
  for(const recipient of [owner,g1,g2]){
    await requestSuiFromFaucetV2({host:getFaucetHost('localnet'),recipient});
    for(let i=0;i<45&&await balance(recipient)<100000000n;i++)await sleep(500);
    assert(await balance(recipient)>=100000000n,'Faucet funding not confirmed');
  }
  const confirmed=async digest=>{
    const result=await client.getTransaction({digest,include:{effects:true}});
    assert.equal(result.$kind,'Transaction');
    assert.equal(result.Transaction.effects.transactionDigest,digest);
    assert.equal(result.Transaction.status.success,true);
    assert.equal(result.Transaction.effects.status.success,true);
    return result.Transaction.effects.changedObjects;
  };
  const shared=changes=>changes.find(o=>o.outputOwner?.$kind==='Shared'&&o.idOperation==='Created').objectId;
  const js=buildSync({stdin:{contents:`
    export {mountRecoveryApp} from './recovery-app.mjs';
    export {getWallets} from '@mysten/wallet-standard';
    export {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
    export {Transaction} from '@mysten/sui/transactions';
    export {SuiGrpcClient} from '@mysten/sui/grpc';
  `,resolveDir:__dirname},bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try{
    const p=await browser.newPage({viewport:{width:375,height:800}});
    const rpcCalls=[];
    p.on('pageerror',error=>console.error('Browser error:',error.message));
    // Same-origin bridge solely for this fixture. Never resolve arbitrary hosts,
    // never rewrite an RPC payload or fabricate a response, never forward cookies.
    await p.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!=='https://localhost')return route.abort();
      if(url.pathname==='/'&&request.method()==='GET')return route.fulfill({contentType:'text/html',body:'<main></main>'});
      if(request.method()!=='POST'||!/^\/sui\.rpc\.v2\.[A-Za-z]+\/[A-Za-z]+$/.test(url.pathname))return route.abort();
      const headers=Object.fromEntries(Object.entries(request.headers()).filter(([name])=>/^(content-type|accept|x-grpc-web|x-user-agent|x-sui-client-protocol-version|grpc-timeout)$/.test(name)));
      rpcCalls.push(url.pathname);
      try{
        const response=await fetch('http://127.0.0.1:9000'+url.pathname,{method:'POST',headers,body:request.postDataBuffer(),redirect:'error',signal:AbortSignal.timeout(20000)});
        const replyHeaders=Object.fromEntries([...response.headers].filter(([name])=>!['content-length','transfer-encoding','content-encoding','connection'].includes(name)));
        await route.fulfill({status:response.status,headers:replyHeaders,body:Buffer.from(await response.arrayBuffer())});
      }catch(error){console.error('Local RPC bridge:',error.message);await route.abort();}
    });
    await p.goto('https://localhost/');
    await p.addScriptTag({content:js});
    await p.evaluate(async({secrets,packageId,chainIdentifier})=>{
      const {mountRecoveryApp,getWallets,Ed25519Keypair,Transaction,SuiGrpcClient}=Omega;
      const names=['Owner wallet','Guardian one','Guardian two'];
      const stats=window.stats={proof:0,sign:0};
      const providers=secrets.map((secret,i)=>{
        const key=Ed25519Keypair.fromSecretKey(secret);
        const account={address:key.toSuiAddress(),chains:['sui:localnet'],
          features:['sui:signTransaction','sui:signPersonalMessage'],publicKey:key.getPublicKey().toRawBytes()};
        const wallet={name:names[i],version:'1.0.0',icon:'data:image/svg+xml,<svg/>',chains:account.chains,accounts:[],
          features:{'standard:connect':{version:'1.0.0',async connect(){wallet.accounts=[account];return {accounts:wallet.accounts}}},
            'standard:events':{version:'1.0.0',on(){return ()=>{}}},
            'sui:signPersonalMessage':{version:'1.0.0',async signPersonalMessage({message,account:a,chain}){
              if(a!==account||chain!=='sui:localnet')throw Error('Wrong identity');stats.proof++;return key.signPersonalMessage(message);
            }},
            'sui:signTransaction':{version:'2.0.0',async signTransaction({transaction,account:a,chain}){
              if(a!==account||chain!=='sui:localnet')throw Error('Wrong identity');stats.sign++;
              return key.signTransaction(await Transaction.from(await transaction.toJSON()).build());
            }}}};
        return wallet;
      });
      getWallets().register(...providers);
      const client=new SuiGrpcClient({network:'localnet',baseUrl:location.origin});
      window.dispose=await mountRecoveryApp(document.querySelector('main'),{client,packageId,chainIdentifier});
    },{secrets:keys.map(k=>k.getSecretKey()),packageId,chainIdentifier});
    const select=async(name,address)=>{
      const row=p.getByRole('button',{name:name+' · '+address,exact:true});
      if(!await row.count())await p.getByRole('button',{name:'Connect '+name,exact:true}).click();
      await row.click();
    };
    const panel=p.locator('#panel');
    const receipts={};
    async function reviewAndSend(label){
      await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
      await p.getByRole('button',{name:'Request signature'}).click({timeout:20000});
      await p.getByText('Signed. Not submitted.').waitFor();
      const display=await p.locator('#submit p').textContent();
      const digest=display.match(/Transaction ([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
      assert(digest,'Reviewed digest missing');
      const count=rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length;
      await p.getByRole('button',{name:'Submit signed local transaction'}).click();
      await p.getByText('Local transaction confirmed.',{exact:true}).waitFor({timeout:25000});
      assert.equal(rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length,count+1);
      receipts[label]=digest;
      console.log('BROWSER_LEDGER',label,digest);
      return confirmed(digest);
    }
    const existing=async(kind,vault)=>{
      await p.getByRole('button',{name:'Open existing vault actions'}).click();
      await panel.locator('[name=kind]').selectOption(kind);
      await panel.getByLabel('Vault ID').fill(vault);
    };
    async function enroll(label,value,unit){
      await select('Owner wallet',owner);
      await p.getByLabel('Amount in MIST',{exact:true}).fill('1000000');
      await p.getByLabel('Fixed rescue address').fill(destination);
      await p.getByLabel('Guardian addresses, one per line').fill(g1+'\n'+g2);
      await p.getByLabel('Required approvals').fill('2');
      await p.locator('#policy').getByLabel('Inactivity period',{exact:true}).fill(value);
      await p.locator('#policy').getByLabel('Inactivity unit',{exact:true}).selectOption(unit);
      await p.getByRole('button',{name:'Start owner and guardian proofs'}).click();
      const proof=p.getByRole('button',{name:'Sign enrollment key proof'});
      await proof.click();await p.getByText('Owner: verified · Guardians: 0/2 · Active').waitFor();
      await select('Guardian one',g1);await proof.click();await p.getByText('Owner: verified · Guardians: 1/2 · Active').waitFor();
      await select('Guardian two',g2);await proof.click();await p.getByText('Owner: verified · Guardians: 2/2 · Active').waitFor();
      await select('Owner wallet',owner);
      await p.getByRole('button',{name:'Prepare verified enrollment'}).click();
      const id=shared(await reviewAndSend(label));
      const state=await readVault(client,packageId,id);
      assert.equal(state.owner,owner);assert.equal(state.destination,destination);
      assert.deepEqual([...state.guardians].sort(),[g1,g2].sort());
      assert.equal(state.threshold,'2');assert.equal(state.funds.balance,'1000000');
      assert.equal(state.delay_ms,unit==='days'?'86400000':'5000');
      return id;
    }
    const enrolled=await enroll('enroll','1','days');
    const cancelled=await readVault(client,packageId,enrolled);
    await existing('cancel',enrolled);await reviewAndSend('cancel');
    await p.getByText('Cancellation confirmed',{exact:true}).waitFor();
    await readClosure(client,chainIdentifier,receipts.cancel,cancelled,'cancel');
    // No seeded fixture: both enrollment and recovery originate exclusively in
    // the connected application. Localnet seconds use the same signed policy.
    const recovery=await enroll('recoverEnroll','5','seconds');
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',recovery);await reviewAndSend('priorApproval');
    const prior=await readVault(client,packageId,recovery);
    assert.deepEqual(prior.approvals,[g1]);
    await select('Owner wallet',owner);await existing('heartbeat',recovery);await reviewAndSend('heartbeat');
    const reset=await readVault(client,packageId,recovery);
    assert.equal(reset.round,'1');assert.deepEqual(reset.approvals,[]);
    assert(BigInt(reset.eligible_ms)>BigInt(prior.eligible_ms));
    assert.equal(await balance(destination),0n);
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',recovery);await reviewAndSend('approve1');
    const first=await readVault(client,packageId,recovery);assert.deepEqual(first.approvals,[g1]);assert.equal(await balance(destination),0n);
    await select('Guardian two',g2);await existing('approve',recovery);await reviewAndSend('approve2');
    const quorum=await readVault(client,packageId,recovery);assert.deepEqual([...quorum.approvals].sort(),[g1,g2].sort());
    await existing('recover',recovery);await reviewAndSend('recover');
    await p.getByText('Recovery confirmed',{exact:true}).waitFor();
    const closure=await readClosure(client,chainIdentifier,receipts.recover,quorum,'recover');
    assert.equal(closure.recipient,destination);assert.equal(await balance(destination),1000000n);
    assert.deepEqual(await p.evaluate(()=>stats),{proof:6,sign:8});
    assert.equal(new Set(Object.values(receipts)).size,8);
    await p.evaluate(()=>dispose());
    console.log('OMEGAVAULT_BROWSER_LEDGER '+JSON.stringify({sha:process.env.GITHUB_SHA,chainIdentifier,packageId,
      enrolled,recovery,heartbeatReset:true,recoveryEnrolledByBrowser:true,receivedMist:'1000000',receipts,provider:'disposable-wallet-standard',rpcCalls:rpcCalls.length}));
  }finally{await browser.close()}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
