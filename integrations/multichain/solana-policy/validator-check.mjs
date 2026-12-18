import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {appendTransactionMessageInstructions,createTransactionMessage,generateKeyPairSigner,
  getSignatureFromTransaction,getBase64EncodedWireTransaction,lamports,pipe,createSolanaRpc,
  setTransactionMessageFeePayerSigner,setTransactionMessageLifetimeUsingBlockhash,signTransactionMessageWithSigners} from '@solana/kit';
import {getCreateAccountInstruction} from '@solana-program/system';
import {VAULT_SIZE,encodeEnrollment,encodeAction,policyInstruction,prepareEnrollment} from './client.mjs';
const [programAddress,elf]=process.argv.slice(2);assert(programAddress&&elf);
const rpc=createSolanaRpc('http://127.0.0.1:8899');
const wait=async(fn,label)=>{for(let i=0;i<160;i++){const ret=await fn();if(ret)return ret;await sleep(250)}throw Error('Timeout '+label)};
await wait(async()=>{try{return await rpc.getHealth().send()==='ok'}catch{return false}},'validator health');
const program=await rpc.getAccountInfo(programAddress,{encoding:'base64',commitment:'confirmed'}).send();assert(program.value?.executable);
const [payer,owner,g1,g2,outsider,rescue,vault,canceled]=await Promise.all(Array.from({length:8},()=>generateKeyPairSigner()));
const evidence={runtime:'Agave solana-test-validator 2.3.13',genesisHash:await rpc.getGenesisHash().send(),program:programAddress,elfSha256:createHash('sha256').update(readFileSync(elf)).digest('hex'),receipts:{},denials:{}};
const confirm=async(signature)=>wait(async()=>{const s=(await rpc.getSignatureStatuses([signature],{searchTransactionHistory:true}).send()).value[0];return s&&['confirmed','finalized'].includes(s.confirmationStatus)?s:null},signature);
for(const x of [payer,owner,rescue,outsider]){
 const sig=await rpc.requestAirdrop(x.address,lamports(10_000_000_000n),{commitment:'confirmed'}).send();assert.equal((await confirm(sig)).err,null);
}
const size=VAULT_SIZE,principal=1_000_000n,reserve=await rpc.getMinimumBalanceForRentExemption(size,{commitment:'confirmed'}).send();
const enrollmentSpec=v=>({programAddress,owner,vault:v,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:20n,principal,rentReserve:reserve});
const enroll=(members=[g1,g2])=>encodeEnrollment({...enrollmentSpec(vault),guardians:members.map(g=>g.address)});
const instruction=(v,actor,data,destination,initial=false)=>policyInstruction({programAddress,vault:v,actor,data,destination:destination?.address,initial});
const create=v=>getCreateAccountInstruction({payer:owner,newAccount:v,space:size,lamports:reserve+principal,programAddress});
const read=async v=>{const a=(await rpc.getAccountInfo(v.address,{encoding:'base64',commitment:'confirmed'}).send()).value;assert.equal(a.owner,programAddress);return Buffer.from(a.data[0],'base64')};
const balance=async x=>(await rpc.getBalance(x.address,{commitment:'confirmed'}).send()).value;
const maturity=async v=>{const t=(await read(v)).readBigInt64LE(12);await wait(async()=>{const slot=await rpc.getSlot({commitment:'confirmed'}).send();const now=await rpc.getBlockTime(slot).send();return now!==null&&now>=t},'inactivity');};
let lastBlockhash;
const run=async(label,instructions,error)=>{
 const latest=await wait(async()=>{const r=(await rpc.getLatestBlockhash({commitment:'confirmed'}).send()).value;return r.blockhash!==lastBlockhash?r:null},'fresh blockhash');lastBlockhash=latest.blockhash;
 const signed=await pipe(createTransactionMessage({version:0}),m=>setTransactionMessageFeePayerSigner(payer,m),m=>setTransactionMessageLifetimeUsingBlockhash(latest,m),m=>appendTransactionMessageInstructions(instructions,m),signTransactionMessageWithSigners);
 const digest=getSignatureFromTransaction(signed),wire=getBase64EncodedWireTransaction(signed);
 assert.equal(await rpc.sendTransaction(wire,{encoding:'base64',skipPreflight:true}).send(),digest);
 const status=await confirm(digest);
 const tx=await wait(async()=>await rpc.getTransaction(digest,{encoding:'json',commitment:'confirmed',maxSupportedTransactionVersion:0}).send(),label);
 const err=tx.meta.err;
 if(error!==undefined){assert.deepEqual(err,{InstructionError:[BigInt(instructions.length-1),{Custom:BigInt(error)}]},label);assert.deepEqual(status.err,err);evidence.denials[label]={digest,slot:String(tx.slot),error}}
 else{assert.equal(err,null,label);assert.equal(status.err,null);evidence.receipts[label]={digest,slot:String(tx.slot)}}
 console.log('SOLANA_'+(error===undefined?'CONFIRMED':'DENIED'),label,digest,String(tx.slot));return {wire,digest};
};
const call=(label,v,actor,kind,round,destination,error)=>run(label,[instruction(v,actor,encodeAction(kind,round),destination)],error);
await run('badDuplicateEnrollment',[create(vault),instruction(vault,owner,enroll([g1,g1]),undefined,true)],1);
await run('enroll',prepareEnrollment(enrollmentSpec(vault)));
await call('early',vault,g1,2,0,undefined,5);
await call('unauthorizedHeartbeat',vault,g1,1,0,undefined,2);
await maturity(vault);
await call('outsider',vault,outsider,2,0,undefined,3);
await call('firstApproval',vault,g1,2,0);
await call('duplicateApproval',vault,g1,2,0,undefined,6);
await call('underQuorum',vault,g1,3,0,rescue,7);
await call('heartbeat',vault,owner,1,0);
assert.equal((await read(vault)).readBigUInt64LE(20),1n);assert.equal((await read(vault)).readUInt16LE(28),0);
await call('staleRound',vault,g2,2,0,undefined,4);
await call('resetEarly',vault,g2,2,1,undefined,5);
await maturity(vault);
await call('approve1',vault,g1,2,1);
await call('approve2',vault,g2,2,1);
await call('wrongDestination',vault,g1,3,1,outsider,9);
const prior=await balance(rescue);
const signed=await call('recover',vault,g2,3,1,rescue);
assert.equal((await balance(rescue))-prior,principal);
assert.equal(await balance(vault),reserve);assert.equal((await read(vault))[1],1);
try{await rpc.sendTransaction(signed.wire,{encoding:'base64',skipPreflight:false}).send()}catch(e){console.log('SOLANA_REPLAY_SUBMIT_REJECTED',String(e.message))}
await call('freshReplay',vault,g2,3,1,rescue,8);
assert.equal((await balance(rescue))-prior,principal);
await run('enrollCancel',prepareEnrollment(enrollmentSpec(canceled)));
await call('guardianCancel',canceled,g1,4,0,owner,2);
const before=await balance(owner);
await call('cancel',canceled,owner,4,0,owner);
assert.equal((await balance(owner))-before,principal);assert.equal((await read(canceled))[1],1);
await call('canceledRecovery',canceled,g2,3,0,rescue,8);
evidence.receivedLamports=principal.toString();evidence.replayNoSecondTransfer=true;evidence.heartbeatReset=true;
console.log('OMEGAVAULT_SOLANA_VALIDATOR '+JSON.stringify(evidence));
