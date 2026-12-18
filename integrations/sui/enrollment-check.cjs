// Browser integration check: genuine disposable SDK signatures, trusted local
// proof session, simulated Wallet Standard extension interface (not a real wallet).
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
(async()=>{
  const {createLocalSuiEnrollment}=await import('./sui-enrollment-session.mjs');
  const {Ed25519Keypair}=await import('@mysten/sui/keypairs/ed25519');
  const keys=Array.from({length:4},()=>new Ed25519Keypair());
  const [owner,destination,g1,g2]=keys.map(k=>k.toSuiAddress());
  const session=createLocalSuiEnrollment({origin:'https://localhost',chainIdentifier:'fixture',
    packageId:'0x'+'12'.repeat(32),amountMist:1000000n,owner,destination,guardians:[g1,g2],threshold:2,delayMs:1000n});
  const js=buildSync({stdin:{contents:`
    export * from './enrollment-wallet.mjs';export {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
    export {toBase64} from '@mysten/sui/utils';`,resolveDir:__dirname},
    bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:375,height:800}});
    await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
    await p.goto('https://localhost/');
    await p.exposeFunction('submitProof',(address,signature)=>session.submit(address,signature));
    await p.exposeFunction('proofStatus',()=>session.status());
    await p.addScriptTag({content:js});
    // The browser receives only disposable test keys. The test proof service is
    // deliberately not a production transport or persistence implementation.
    await p.evaluate(({keyStrings,challenges})=>{
      const {mountEnrollmentProof,Ed25519Keypair,toBase64}=Omega;
      window.calls=window.delivered=0;
      window.mount=(index,mode)=>{
        const key=Ed25519Keypair.fromSecretKey(keyStrings[index]), wrong=Ed25519Keypair.fromSecretKey(keyStrings[1]);
        const account={address:key.toSuiAddress(),chains:['sui:localnet'],features:['sui:signPersonalMessage']};
        const wallet={accounts:[account],chains:account.chains,features:{'sui:signPersonalMessage':{
          async signPersonalMessage({message}){
            window.calls++;
            const proof=await (mode==='wrong'?wrong:key).signPersonalMessage(message);
            if(mode==='disconnect') wallet.accounts=[];
            if(mode==='alter')proof.bytes=toBase64(new Uint8Array([0]));
            return proof;
          }
        }}};
        const session={message:address=>challenges[address],submit:window.submitProof,status:()=>({active:true})};
        mountEnrollmentProof(document.querySelector('main'),{wallet,account},session,()=>window.delivered++);
      };
    },{keyStrings:keys.map(k=>k.getSecretKey()),challenges:Object.fromEntries([owner,g1,g2].map(a=>[a,session.message(a)]))});
    const button=p.getByText('Sign enrollment key proof');
    await p.evaluate(()=>mount(0,'valid'));
    assert.match(await p.locator('pre').textContent(),/Enrollment policy/);
    await button.evaluate(b=>b.click());
    assert.equal(await p.evaluate(()=>window.calls),0);
    for(const mode of ['wrong','disconnect','alter']){
      await p.evaluate(mode=>mount(0,mode),mode);
      await button.click();await p.getByText(/Proof not accepted/).waitFor();
      assert.equal(session.status().ownerVerified,false);
    }
    for(const index of [0,2,3]){
      await p.evaluate(index=>mount(index,'valid'),index);
      await button.click();await p.getByText(/Enrollment key proof verified/).waitFor();
      assert(await button.isDisabled());
    }
    assert.equal(session.status().allKeysVerified,true);
    await p.evaluate(()=>mount(0,'valid'));await button.click();
    await p.getByText(/Proof not accepted/).waitFor();
    assert.deepEqual(await p.evaluate(()=>[window.calls,window.delivered,document.body.scrollWidth<=375]),[7,3,true]);
    console.log('PASS: trusted clicks, owner and two guardians, wrong-key/message/disconnect/replay denials, mobile width');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,700));process.exitCode=1});
