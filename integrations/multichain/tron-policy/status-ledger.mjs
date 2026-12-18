import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {TronWeb} from 'tronweb';
import {compile} from './compile.mjs';
import {localTron,tronPolicyClient} from './client.mjs';
import {openVerifiedTronVault} from './verified-vault.mjs';
const keys=JSON.parse(readFileSync(process.argv[2],'utf8')),artifact=compile(process.argv[3]),tron=localTron();
const addr=role=>keys[role].address.base58,genesisId=(await tron.trx.getBlockByNumber(0)).blockID;
assert.equal((await tron.trx.getCurrentBlock()).block_header.raw_data.witness_address.toLowerCase(),keys.witness.address.hex.toLowerCase());
const scope={owner:addr('owner'),rescue:addr('rescue'),guardians:[addr('guardian1'),addr('guardian2'),addr('outsider')],
 threshold:2,delaySeconds:12n},amountSun=1000000n;
const low=await tronPolicyClient({tron,genesisId,artifact,...scope});
const wait=async fn=>{for(let i=0;i<150;i++){const r=await fn();if(r)return r;await sleep(400)}throw Error('Confirmed state timeout')};
const receipts={};
async function send(label,tx,role){
 assert.equal(tx.raw_data.contract[0].parameter.value.owner_address.toLowerCase(),keys[role].address.hex.toLowerCase());
 const signed=await tron.trx.sign(tx,keys[role].privateKey);
 assert.equal((await tron.trx.sendRawTransaction(signed)).result,true);
 const info=await wait(async()=>{const r=await tron.trx.getTransactionInfo(signed.txID);return r.id?r:null});
 assert.equal(info.receipt.result,'SUCCESS');
 const block=await tron.trx.getBlockByNumber(info.blockNumber);
 assert(block.transactions.some(t=>t.txID===info.id));
 receipts[label]={txID:info.id,blockNumber:info.blockNumber,blockID:block.blockID,status:info.receipt.result};
 return info;
}
const deployed=await send('enroll',await low.enroll(scope.owner,amountSun),'owner');
const vault=TronWeb.address.fromHex(deployed.contract_address);
const options={tron,genesisId,artifact,...scope,amountSun,vault,deploymentTxID:deployed.id};
const open=()=>openVerifiedTronVault(options);
const client=await open();
await assert.rejects(openVerifiedTronVault({...options,guardians:scope.guardians.slice(0,2)}),/Deployment policy mismatch/);
await assert.rejects(openVerifiedTronVault({...options,amountSun:amountSun+1n}),/Deployment policy mismatch/);
const changedArtifact={...artifact,runtimeBytecode:(artifact.runtimeBytecode[0]==='0'?'1':'0')+artifact.runtimeBytecode.slice(1)};
await assert.rejects(openVerifiedTronVault({...options,artifact:changedArtifact}),/Unexpected runtime/);
await assert.rejects(openVerifiedTronVault({...options,genesisId:'0'.repeat(64)}),/Unexpected isolated ledger/);
await assert.rejects(client.prepare('cancel',addr('guardian1')),/Owner required/);
const initial=await client.status(scope.owner);assert.equal(initial.amountSun,amountSun);assert.equal(initial.role,'owner');
assert.equal(initial.approvals,0n);assert.equal(initial.guardianCount,3);
await assert.rejects(client.prepare('recover',addr('guardian1')),/Recovery conditions not met/);
await wait(async()=>(await client.status(addr('guardian1'))).eligible);
await send('approveBeforeReset',await client.prepare('approve',addr('guardian1')),'guardian1');
assert.equal((await client.status(addr('guardian1'))).approved,true);
await assert.rejects(client.prepare('approve',addr('guardian1')),/Guardian approval not eligible/);
await send('heartbeat',await client.prepare('heartbeat',scope.owner),'owner');
const reset=await client.status(addr('guardian1'));assert.equal(reset.epoch,2n);assert.equal(reset.approvals,0n);assert.equal(reset.approved,false);
await wait(async()=>(await client.status(addr('guardian1'))).eligible);
await send('approve1',await client.prepare('approve',addr('guardian1')),'guardian1');
await send('approve2',await client.prepare('approve',addr('guardian2')),'guardian2');
const quorum=await client.status(addr('outsider'));assert.equal(quorum.approvals,2n);assert.equal(quorum.approved,false);assert.equal(quorum.recoverable,true);
const old=BigInt(await tron.trx.getBalance(scope.rescue));
await send('recover',await client.prepare('recover',addr('outsider')),'outsider');
const final=await client.status(scope.owner);assert.equal(final.recovered,true);assert.equal(final.amountSun,0n);assert.equal(final.active,false);
assert.equal(BigInt(await tron.trx.getBalance(scope.rescue))-old,amountSun);
await assert.rejects(client.prepare('recover',addr('outsider')),/Vault closed/);
const resumed=await open();assert.equal((await resumed.status(scope.owner)).recovered,true);
console.log('OMEGAVAULT_TRON_STATUS '+JSON.stringify({genesisId,vault,receipts,runtimeVerified:true,exactGuardianList:true,
 wrongAmountRejected:true,wrongGenesisRejected:true,wrongCodeRejected:true,unauthorizedCancelRejected:true,heartbeatReset:true,
 nonApprovingGuardianExecuted:true,receivedSun:String(amountSun),closedVaultRejected:true,reopenedReadOnly:true}));
