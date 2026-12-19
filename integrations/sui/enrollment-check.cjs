// Browser integration check: genuine disposable SDK signatures, trusted local
// proof session, simulated Wallet Standard extension interface (not a real wallet).
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
(async()=>{
  const js=buildSync({stdin:{contents:`
    export * from './enrollment-wallet.mjs';export * from './sui-enrollment-session.mjs';export * from './sui-enrollment-transaction.mjs';export {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
    export {toBase64} from '@mysten/sui/utils';`,resolveDir:__dirname},
    bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:375,height:800}});
    await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
    await p.goto('https://localhost/');
    await p.addScriptTag({content:js});
    // Browser owns ephemeral session and disposable test keys; no bridge or
    // trusted proof callback simulation. Wallet Standard interface alone mocked.
    await p.evaluate(()=>{
      const {mountEnrollmentProof,Ed25519Keypair,toBase64,createLocalSuiEnrollment,prepareSuiEnrollment}=Omega;
      const keys=Array.from({length:4},()=>new Ed25519Keypair());
      const [owner,destination,g1,g2]=keys.map(k=>k.toSuiAddress());
      const packageId='0x'+'12'.repeat(32),chainIdentifier='fixture',amountMist=1000000n;
      const session=createLocalSuiEnrollment({origin:location.origin,chainIdentifier,packageId,amountMist,
        owner,destination,guardians:[g1,g2],threshold:2,delayMs:86400000n});
      window.proofStatus=()=>session.status();
      window.prepare=(changed={})=>{
        const tx=prepareSuiEnrollment(session,{account:owner,packageId,chainIdentifier,amountMist,
          policyHash:session.policyHash,...changed});
        const data=tx.getData();
        return {sender:data.sender,expected:owner,move:data.commands.at(-1).MoveCall,packageId};
      };
      window.calls=window.delivered=0;
      window.mount=(index,mode)=>{
        const key=keys[index],wrong=keys[1];
        const account={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signPersonalMessage']};
        const wallet={accounts:[account],chains:account.chains,features:{'sui:signPersonalMessage':{
          async signPersonalMessage({message}){
            window.calls++;
            const proof=await (mode==='wrong'?wrong:key).signPersonalMessage(message);
            if(mode==='disconnect') wallet.accounts=[];
            if(mode==='alter')proof.bytes=toBase64(new Uint8Array([0]));
            return proof;
          }
        }}};
        mountEnrollmentProof(document.querySelector('main'),{wallet,account},session,()=>window.delivered++);
      };
    });
    const button=p.getByText('Sign enrollment key proof');
    await p.evaluate(()=>mount(0,'valid'));
    assert.match(await p.locator('pre').textContent(),/Enrollment policy/);
    await button.evaluate(b=>b.click());
    assert.equal(await p.evaluate(()=>window.calls),0);
    for(const mode of ['wrong','disconnect','alter']){
      await p.evaluate(mode=>mount(0,mode),mode);
      await button.click();await p.getByText(/Proof not accepted/).waitFor();
      assert.equal(await p.evaluate(()=>proofStatus().ownerVerified),false);
    }
    for(const index of [0,2,3]){
      await p.evaluate(index=>mount(index,'valid'),index);
      await button.click();await p.getByText(/Enrollment key proof verified/).waitFor();
      assert(await button.isDisabled());
    }
    assert.equal(await p.evaluate(()=>proofStatus().allKeysVerified),true);
    await p.evaluate(()=>mount(0,'valid'));await button.click();
    await p.getByText(/Proof not accepted/).waitFor();
    assert.deepEqual(await p.evaluate(()=>[window.calls,window.delivered,document.body.scrollWidth<=375]),[7,3,true]);
    await assert.rejects(p.evaluate(()=>prepare({amountMist:1000001n})),/scope mismatch/);
    await assert.rejects(p.evaluate(()=>prepare({chainIdentifier:'other'})),/mismatch/);
    const tx=await p.evaluate(()=>prepare());
    assert.equal(tx.sender,tx.expected);assert.equal(tx.move.package,tx.packageId);
    assert.equal(tx.move.function,'enroll');
    await assert.rejects(p.evaluate(()=>prepare()),/mismatch|incomplete/i);
    assert.equal(await p.evaluate(()=>proofStatus().active),false);
    console.log('PASS: browser-native enrollment session, trusted clicks, 3 signatures, wrong-key/message/disconnect/replay denial, exact scoped unsigned transaction, mobile width');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,700));process.exitCode=1});
