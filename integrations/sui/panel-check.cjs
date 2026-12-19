// Development check only. Run with esbuild, playwright and Chromium on the test host.
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
(async()=>{
  const js=buildSync({stdin:{contents:"export * from './vault-panel.mjs'; export {vaultLayout} from './vault-state.mjs';",resolveDir:__dirname},bundle:true,globalName:'Omega',write:false}).outputFiles[0].text;
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const p=await b.newPage({viewport:{width:375,height:850}});
    await p.setContent('<div id="host"></div>');
    await p.addScriptTag({content:js});
    await p.evaluate(()=>{
      const addr=n=>'0x'+String(n).repeat(64);
      window.prepared=[];
      const content=Omega.vaultLayout.serialize({id:addr(6),funds:{id:addr(7),balance:'10000'},owner:addr(2),
        destination:addr(5),guardians:[addr(3),addr(4)],threshold:'2',delay_ms:'86400000',
        eligible_ms:'1700000000000',round:'5',approvals:[addr(4)]}).toBytes();
      const client={network:'localnet',getObject:async()=>({object:{
        type:addr(1)+'::omega_policy::Vault<0x2::sui::SUI>',owner:{$kind:'Shared'},content}})};
      const host=document.getElementById('host');
      Omega.mountVaultPanel(host,{packageId:addr(1),account:addr(2),client,review:({transaction})=>{
        window.prepared.push(transaction.getData().commands.at(-1).MoveCall.function);
      }});
    });
    const addr=n=>'0x'+String(n).repeat(64);
    const field=n=>p.locator('[name="'+n+'"]');
    const go=()=>p.getByRole('button',{name:'Prepare unsigned transaction'}).click();
    for(const [key,value] of Object.entries({amountMist:'10000',guardians:addr(3)+'\n'+addr(4),destination:addr(5),threshold:'2',days:'30'}))
      await field(key).fill(value);
    await go();
    await field('guardians').fill(addr(3)+'\n'+addr(3));
    await go();
    assert.match(await p.locator('[role=status]').textContent(),/Could not/);
    for(const kind of ['heartbeat','approve','recover','cancel']){
      await field('kind').selectOption(kind);
      assert(await field('destination').isDisabled());
      await field('vault').fill(addr(6));
      await go();
      await p.getByText(/Ready for review/).waitFor({timeout:3000});
      assert((await p.locator('pre').textContent()).includes(addr(5)));
    }
    assert.deepEqual(await p.evaluate(()=>window.prepared),['enroll','heartbeat','approve','recover','cancel']);
    assert(await p.evaluate(()=>document.body.scrollWidth<=375));
    console.log('PASS: 5 unsigned actions, duplicate denial, fixed destination, mobile width');
  } finally {await b.close()}
})().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
