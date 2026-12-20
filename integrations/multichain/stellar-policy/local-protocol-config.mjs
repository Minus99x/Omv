// Apply the pinned upstream Quickstart protocol-23 testnet resource settings
// to this disposable standalone ledger using Core's own upgrade transactions.
// No public network, arbitrary endpoint, customer key, or policy bytecode change.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {Keypair,Networks,TransactionBuilder,rpc,xdr} from '@stellar/stellar-sdk';
const [core,codec,enable,settings]=process.argv.slice(2);
assert.deepEqual(readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()),['lo']);
assert.equal(readFileSync('/proc/net/route','utf8').trim().split('\n').length,1);
const digest=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
assert.equal(digest(codec),'17361cbd00976655815c0e96cd0cbf895f2b66aa1f137e9faf309213124b6fdb');
assert.equal(digest(enable),'ebd4658f8aba1f823e74e609f1c6393f29b29d8430810e075b6f55b28ca911bf');
assert.equal(digest(settings),'aa87af45605997f775064824a7490cf856cb2025699ec66d05a334fab392d001');
const net=Networks.STANDALONE,server=new rpc.Server('http://127.0.0.1:8003',{allowHttp:true}),root=Keypair.master(net);
const info=await server.getNetwork();assert.equal(info.passphrase,net);assert.equal(Number(info.protocolVersion),23);
const run=(exe,args,input)=>{
  const p=spawnSync(exe,args,{input,encoding:'utf8',maxBuffer:2**20});
  assert.equal(p.status,0,`Native settings tool failed: ${exe.split('/').at(-1)} (exit ${p.status}) ${p.stderr.slice(0,300)}`);
  return p.stdout.trim();
};
const wait=async(fn,label)=>{for(let i=0;i<160;i++){const v=await fn();if(v)return v;await sleep(500)}throw Error('timeout '+label)};
const query=async(e)=>{
 const key=xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({configSettingId:xdr.ConfigSettingId.fromName(e.type)}));
 const r=await server.getLedgerEntries(key);
 const val=r.entries[0]?.val?.configSetting;
 return val?.toXDR('base64')===e.toXDR('base64');
};
for(const [label,file] of [['enable',enable],['testnet',settings]]){
 const encoded=run(codec,['encode','--type','ConfigUpgradeSet'],readFileSync(file));
 const set=xdr.ConfigUpgradeSet.fromXDR(encoded,'base64').updatedEntry;
 const account=await server.getAccount(root.publicKey());
 const output=run(core,['get-settings-upgrade-txs',root.publicKey(),account.sequenceNumber(),net,'--xdr',encoded,'--signtxs'],root.secret()+'\n');
 const lines=output.split('\n').map(s=>s.trim()).filter(Boolean);
 assert([7,9].includes(lines.length),'unexpected native upgrade transaction output');
 const key=lines.pop(),receipts=[];
 for(let i=0;i<lines.length;i+=2){
  const tx=TransactionBuilder.fromXDR(lines[i],net),hash=Buffer.from(tx.hash()).toString('hex');
  assert.equal(hash,lines[i+1].toLowerCase());
  const submitted=await wait(async()=>{const r=await server.sendTransaction(tx);if(r.status==='TRY_AGAIN_LATER')return null;assert(['PENDING','DUPLICATE'].includes(r.status),r.status);return r;},'submit '+label);
  assert.equal(submitted.hash,hash);
  const r=await wait(async()=>{const r=await server.getTransaction(hash);return r.status==='NOT_FOUND'?null:r;},'upgrade receipt');
  assert.equal(r.status,'SUCCESS');assert.equal(r.txHash,hash);receipts.push({hash,ledger:r.ledger});
 }
 const url=new URL('http://127.0.0.1:11626/upgrades');
 url.search=new URLSearchParams({mode:'set',upgradetime:'1970-01-01T00:00:00Z',configupgradesetkey:key});
 const response=await fetch(url);assert(response.ok);const body=await response.text();assert(!body.includes('Error'),body);
 // The upstream fixture includes the exact compute/ledger-cost settings used
 // for upload and execution. Confirm all configured entries from live RPC.
 await wait(async()=>{try{return (await Promise.all(set.map(query))).every(Boolean)}catch{return false}},'native settings applied '+label);
 console.log('OMEGAVAULT_STELLAR_CONFIG '+JSON.stringify({label,settingsSha256:digest(file),entries:set.length,receipts}));
}
