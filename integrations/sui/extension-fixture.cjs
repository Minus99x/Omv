// Disposable, test-only installed Chromium extension. Not a distributable
// wallet, and never used on a public ledger. SDK owns all signing primitives.
const {buildSync}=require('esbuild');
const {mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
exports.createExtensionFixture=function(origin){
  if(!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin))throw Error('Exact loopback origin required');
  const dir=mkdtempSync(join(tmpdir(),'omega-extension-'));
  const put=(name,data)=>writeFileSync(join(dir,name),data);
  const bundle=(name,contents)=>put(name,buildSync({stdin:{contents,resolveDir:__dirname},bundle:true,platform:'browser',format:'iife',write:false}).outputFiles[0].text);
  const prefix='const origin='+JSON.stringify(origin)+';\n';
  put('manifest.json',JSON.stringify({manifest_version:3,name:'OmegaVault disposable test wallet',version:'1.0.0',
    background:{service_worker:'background.js'},host_permissions:['http://127.0.0.1/*'],
    content_scripts:[
      {matches:['http://127.0.0.1/*'],js:['bridge.js'],run_at:'document_start'},
      {matches:['http://127.0.0.1/*'],js:['provider.js'],run_at:'document_start',world:'MAIN'}
    ]}));
  bundle('background.js',prefix+`
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64,toBase64} from '@mysten/sui/utils';
const keys=Array.from({length:4},()=>new Ed25519Keypair());
const names=['Owner wallet','Guardian one','Guardian two','Guardian three'];
const accounts=keys.map((key,i)=>({name:names[i],address:key.toSuiAddress(),publicKey:toBase64(key.getPublicKey().toRawBytes())}));
const stats={proof:0,sign:0,declined:0};
globalThis.fixturePublic={accounts,stats};
const pending=new Map(), connected=new Set();
const originMatches=sender=>sender.frameId===0&&sender.url===origin+'/';
const approveBase=chrome.runtime.getURL('approve.html');
chrome.runtime.onMessage.addListener((request,sender,reply)=>{
  const fail=()=>reply({ok:false,error:'Wallet request denied'});
  if(sender.url?.startsWith(approveBase+'?id=')){
    const id=new URL(sender.url).searchParams.get('id'),task=pending.get(id);
    if(!task||id!==request.id)return fail();
    if(request.kind==='details'){reply({ok:true,value:task.details});return}
    if(request.kind!=='decision'||typeof request.approved!=='boolean')return fail();
    pending.delete(id);clearTimeout(task.timer);reply({ok:true});
    if(!request.approved){stats.declined++;task.reply({ok:false,error:'User declined'});return}
    (async()=>{
      const signed=task.kind==='proof'?await task.key.signPersonalMessage(task.bytes):await task.key.signTransaction(task.bytes);
      stats[task.kind]++;task.reply({ok:true,value:signed});
    })().catch(()=>task.reply({ok:false,error:'Signing failed'}));
    return;
  }
  if(!originMatches(sender)||!request||sender.id!==chrome.runtime.id)return fail();
  if(request.kind==='accounts'){reply({ok:true,value:accounts});return}
  const idx=accounts.findIndex(a=>a.address===request.address),key=keys[idx];
  if(!key||request.chain!=='sui:localnet')return fail();
  const identity=sender.tab.id+':'+idx;
  if(request.kind==='connect'){connected.add(identity);reply({ok:true,value:accounts[idx]});return}
  if(request.kind==='disconnect'){connected.delete(identity);reply({ok:true,value:true});return}
  if(!connected.has(identity)||!['proof','sign'].includes(request.kind)||typeof request.bytes!=='string'||request.bytes.length>120000)return fail();
  (async()=>{
    const bytes=fromBase64(request.bytes);
    if(toBase64(bytes)!==request.bytes)throw Error('Invalid bytes');
    let detail;
    if(request.kind==='proof'){
      detail=new TextDecoder().decode(bytes);
      if(!detail.startsWith('OmegaVault enrollment key proof v1\\n')||!detail.split('\\n').includes(origin)||
        !detail.split('\\n').includes(request.address))throw Error('Bad proof scope');
    }else{
      const tx=Transaction.from(bytes);
      if(tx.getData().sender!==request.address)throw Error('Wrong transaction sender');
      detail='Transaction digest: '+await tx.getDigest();
    }
    const id=crypto.randomUUID();
    const timer=setTimeout(()=>{if(pending.delete(id))fail()},25000);
    pending.set(id,{key,bytes,kind:request.kind,reply,timer,details:{account:request.address,origin,kind:request.kind,detail}});
    await chrome.tabs.create({url:approveBase+'?id='+id});
  })().catch(fail);
  return true;
});
`);
  bundle('bridge.js',prefix+`
if(location.origin===origin&&window.top===window){
  window.addEventListener('message',event=>{
    const data=event.data;
    if(event.source!==window||event.origin!==origin||data?.source!=='omega-wallet-page'||typeof data.id!=='string')return;
    chrome.runtime.sendMessage(data.request).then(response=>window.postMessage({source:'omega-wallet-extension',id:data.id,response},origin),
      ()=>window.postMessage({source:'omega-wallet-extension',id:data.id,response:{ok:false,error:'Extension unavailable'}},origin));
  });
}
`);
  bundle('provider.js',prefix+`
import {registerWallet} from '@mysten/wallet-standard';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64,toBase64} from '@mysten/sui/utils';
const chain='sui:localnet';
function invoke(request){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const finish=()=>{window.removeEventListener('message',onMessage);clearTimeout(timer)};
    const onMessage=event=>{
      if(event.source!==window||event.origin!==origin||event.data?.source!=='omega-wallet-extension'||event.data.id!==id)return;
      finish();const r=event.data.response;r?.ok?resolve(r.value):reject(Error(r?.error||'Wallet response invalid'));
    };
    const timer=setTimeout(()=>{finish();reject(Error('Wallet timeout'))},30000);
    window.addEventListener('message',onMessage);window.postMessage({source:'omega-wallet-page',id,request},origin);
  });
}
async function register(){
  if(location.origin!==origin||window.top!==window)return;
  // Bridge injection order is not guaranteed; wait for public account response.
  const accounts=await invoke({kind:'accounts'});
  for(const info of accounts){
    const account={address:info.address,chains:[chain],features:['sui:signTransaction','sui:signPersonalMessage'],publicKey:fromBase64(info.publicKey)};
    const call=(kind,extra)=>invoke({kind,address:info.address,chain,...extra});
    const listeners=new Set();let connected=false;
    const matches=a=>a.address===account.address&&toBase64(a.publicKey)===toBase64(account.publicKey);
    const emit=()=>{for(const listener of listeners)listener({accounts:wallet.accounts})};
    const wallet={name:info.name,version:'1.0.0',icon:'data:image/svg+xml,<svg/>',chains:[chain],get accounts(){return connected?[{...account,chains:[...account.chains],features:[...account.features],publicKey:account.publicKey.slice()}]:[]},
      features:{'standard:connect':{version:'1.0.0',async connect(){await call('connect');connected=true;emit();return {accounts:wallet.accounts}}},
        'standard:disconnect':{version:'1.0.0',async disconnect(){await call('disconnect');connected=false;emit()}},
        'standard:events':{version:'1.0.0',on(event,listener){if(event!=='change')throw Error('Unsupported event');listeners.add(listener);return ()=>listeners.delete(listener)}},
        'sui:signPersonalMessage':{version:'1.0.0',async signPersonalMessage({message,account:a,chain:c}){
          if(!matches(a)||c!==chain)throw Error('Wrong identity');return call('proof',{bytes:toBase64(message)});
        }},
        'sui:signTransaction':{version:'2.0.0',async signTransaction({transaction,account:a,chain:c}){
          if(!matches(a)||c!==chain)throw Error('Wrong identity');
          return call('sign',{bytes:toBase64(await Transaction.from(await transaction.toJSON()).build())});
        }}}};
    registerWallet(wallet);
  }
}
register().catch(error=>console.error('Wallet fixture unavailable:',error.message));
`);
  put('approve.html','<!doctype html><html><head><meta charset="utf-8"><title>Disposable wallet approval</title></head><body><h1>Disposable wallet approval</h1><pre id="details"></pre><button id="accept" disabled>Approve in wallet</button><button id="decline" disabled>Decline in wallet</button><script src="approve.js"></script></body></html>');
  put('approve.js',`
const id=new URL(location.href).searchParams.get('id');
const approve=document.querySelector('#accept'),decline=document.querySelector('#decline');
chrome.runtime.sendMessage({kind:'details',id}).then(r=>{
  if(!r.ok)return;document.querySelector('#details').textContent=JSON.stringify(r.value,null,2);
  approve.disabled=decline.disabled=false;
});
for(const [button,approved] of [[approve,true],[decline,false]])button.onclick=async e=>{
  if(!e.isTrusted)return;approve.disabled=decline.disabled=true;
  const r=await chrome.runtime.sendMessage({kind:'decision',id,approved});
  if(r.ok)window.close();
};
`);
  return {dir,dispose:()=>rmSync(dir,{recursive:true,force:true})};
};
