// Uses the same local development dependencies as panel-check.cjs.
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
(async()=>{
  const js=buildSync({stdin:{contents:`
    export * from './wallet-consent.mjs';
    export * from './wallet-review.mjs';
    export {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
    export {Transaction} from '@mysten/sui/transactions';`,resolveDir:__dirname},
    bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:375,height:800}});
    await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
    await p.goto('https://localhost/');
    await p.addScriptTag({content:js});
    await p.evaluate(()=>{
      const {Transaction,Ed25519Keypair,prepareLocalReview,mountWalletConsent}=Omega;
      const key=new Ed25519Keypair();
      const account={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signTransaction']};
      window.calls=window.delivered=0;
      const wallet={accounts:[account],chains:account.chains,features:{'sui:signTransaction':{
        async signTransaction({transaction}){
          window.calls++;
          const tx=Transaction.from(await transaction.toJSON());
          return key.signTransaction(await tx.build());
        }
      }}};
      window.prepare=async()=>{
        const tx=new Transaction();
        tx.setSender(account.address);
        tx.setGasPrice(1000);
        tx.setGasBudget(5000000);
        tx.setGasPayment([{objectId:'0x123',version:'1',digest:'1'.repeat(32)}]);
        const [coin]=tx.splitCoins(tx.gas,[1]);
        tx.transferObjects([coin],account.address);
        const chainIdentifier='fixture';
        const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier})};
        const request=await prepareLocalReview({client,transaction:tx,account:account.address,chainIdentifier});
        mountWalletConsent(document.querySelector('main'),{wallet,account},
          {request,details:'Disposable test transfer'},()=>window.delivered++);
      };
    });
    await p.evaluate(()=>window.prepare());
    const button=p.getByText('Request signature');
    await button.evaluate(b=>b.click());
    await p.getByText('Decline').click();
    assert.equal(await p.evaluate(()=>window.calls),0);
    await p.evaluate(()=>window.prepare());
    await button.click();
    await p.getByText(/Signature verified/).waitFor({timeout:5000});
    assert(await button.isDisabled());
    assert.deepEqual(await p.evaluate(()=>[window.calls,window.delivered,document.body.scrollWidth<=375]),[1,1,true]);
    console.log('PASS: synthetic click ignored, decline unsigned, one confirmed handoff, mobile width');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
