import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {appendTransactionMessageInstructions,createTransactionMessage,generateKeyPairSigner,
  getSignatureFromTransaction,getBase64EncodedWireTransaction,lamports,pipe,createSolanaRpc,
  setTransactionMessageFeePayerSigner,setTransactionMessageLifetimeUsingBlockhash,signTransactionMessageWithSigners,signBytes,createKeyPairSignerFromPrivateKeyBytes,getTransactionEncoder} from '@solana/kit';
import {getCreateAccountInstruction} from '@solana-program/system';
import {VAULT_SIZE,encodeEnrollment,encodeAction,policyInstruction,prepareEnrollment} from './client.mjs';
import {openVerifiedSolanaValidatorVault} from './rpc-vault.mjs';
import {disposableOws} from '../ows-signer/disposable.mjs';
const [programAddress,elf]=process.argv.slice(2);assert(programAddress&&elf);
const rpc=createSolanaRpc('http://127.0.0.1:8899');
const wait=async(fn,label)=>{for(let i=0;i<160;i++){const ret=await fn();if(ret)return ret;await sleep(250)}throw Error('Timeout '+label)};
await wait(async()=>{try{return await rpc.getHealth().send()==='ok'}catch{return false}},'validator health');
const program=await rpc.getAccountInfo(programAddress,{encoding:'base64',commitment:'confirmed'}).send();assert(program.value?.executable);
const useOws=process.argv.includes('--ows'),ows=useOws?disposableOws():null;
async function fixtureSigner(){
 if(!ows)return generateKeyPairSigner();
 const secret=randomBytes(32);
 try{const signer=await createKeyPairSignerFromPrivateKeyBytes(secret);ows.add('solana',secret,signer.address);return signer;}
 finally{secret.fill(0);}
}
const [payer,owner,g1,g2,outsider,rescue,vault,canceled]=await Promise.all(Array.from({length:8},fixtureSigner));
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
const run=async(label,instructions,error,detached)=>{
 const latest=await wait(async()=>{const r=(await rpc.getLatestBlockhash({commitment:'confirmed'}).send()).value;return r.blockhash!==lastBlockhash?r:null},'fresh blockhash');lastBlockhash=latest.blockhash;
 const signed=detached?await detached():await pipe(createTransactionMessage({version:0}),m=>setTransactionMessageFeePayerSigner(payer,m),m=>setTransactionMessageLifetimeUsingBlockhash(latest,m),m=>appendTransactionMessageInstructions(instructions,m),signTransactionMessageWithSigners);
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
const scope=v=>({programAddress,genesisHash:evidence.genesisHash,elfSha256:evidence.elfSha256,vault:v.address,owner:owner.address,
 destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:20n,principal});
const open=v=>openVerifiedSolanaValidatorVault(scope(v));
const verified=await open(vault),verifiedCancel=await open(canceled);
await assert.rejects(openVerifiedSolanaValidatorVault({...scope(vault),genesisHash:'11111111111111111111111111111111'}),/genesis/);
await assert.rejects(openVerifiedSolanaValidatorVault({...scope(vault),elfSha256:'0'.repeat(64)}),/Immutable reviewed/);
const signerFor=new Map([payer,owner,g1,g2,vault,canceled].map(a=>[a.address,a]));
const captured={};
async function detachedRun(label,reader,kind,actor){
 const review=await reader.review(kind,actor.address,payer.address);
 const request=await review.transaction();
 const exact=Uint8Array.from(request.messageBytes);
 await assert.rejects(review.finish(),/Missing required signature/);
 const wrong=await signBytes(outsider.keyPair.privateKey,exact);
 await assert.rejects(review.accept(actor.address,{[actor.address]:wrong},exact),/Invalid detached/);
 for(const key of review.required){
   const tx=await review.transaction();
   let signature;
   if(ows){
     const external={chainId:'solana:localnet',unsignedHex:Buffer.from(getTransactionEncoder().encode(tx)).toString('hex')};
     signature=Uint8Array.from(Buffer.from(ows.sign(key,external),'hex'));
   }else{
     const [response]=await signerFor.get(key).signTransactions([tx]);signature=response[key];
   }
   const changed=exact.slice();changed[0]^=1;
   await assert.rejects(review.accept(key,{[key]:signature},changed),/Unexpected detached/);
   await review.accept(key,{[key]:signature},exact);
   await assert.rejects(review.accept(key,{[key]:signature},exact),/Unexpected detached/);
 }
 const result=await run(label,[],undefined,()=>review.finish());
 await assert.rejects(review.finish(),/closed/);
 captured[label]=evidence.receipts[label];
 return result;
}
await run('badDuplicateEnrollment',[create(vault),instruction(vault,owner,enroll([g1,g1]),undefined,true)],1);
await detachedRun('enroll',verified,'enroll',owner);
assert.equal((await verified.status(owner.address)).role,'owner');
await assert.rejects(verified.review('enroll',owner.address,payer.address),/already exists/);
const wrongPolicy=await openVerifiedSolanaValidatorVault({...scope(vault),destination:outsider.address});
await assert.rejects(wrongPolicy.status(owner.address),/Native policy mismatch/);
await assert.rejects(verified.review('recover',g1.address,payer.address),/conditions/);
await assert.rejects(verified.review('approve',g1.address,payer.address),/not eligible/);
await call('early',vault,g1,2,0,undefined,5);
await call('unauthorizedHeartbeat',vault,g1,1,0,undefined,2);
await maturity(vault);
await call('outsider',vault,outsider,2,0,undefined,3);
await detachedRun('firstApproval',verified,'approve',g1);
await call('duplicateApproval',vault,g1,2,0,undefined,6);
await call('underQuorum',vault,g1,3,0,rescue,7);
const stale=await verified.review('approve',g2.address,payer.address);
await detachedRun('heartbeat',verified,'heartbeat',owner);
await assert.rejects(stale.transaction(),/not eligible|state changed/);stale.cancel();
assert.equal((await read(vault)).readBigUInt64LE(20),1n);assert.equal((await read(vault)).readUInt16LE(28),0);
await call('staleRound',vault,g2,2,0,undefined,4);
await call('resetEarly',vault,g2,2,1,undefined,5);
await maturity(vault);
await detachedRun('approve1',verified,'approve',g1);
await detachedRun('approve2',verified,'approve',g2);
await call('wrongDestination',vault,g1,3,1,outsider,9);
const prior=await balance(rescue);
const signed=await detachedRun('recover',verified,'recover',g2);
assert.equal((await balance(rescue))-prior,principal);
assert.equal(await balance(vault),reserve);assert.equal((await read(vault))[1],1);
try{await rpc.sendTransaction(signed.wire,{encoding:'base64',skipPreflight:false}).send()}catch(e){console.log('SOLANA_REPLAY_SUBMIT_REJECTED',String(e.message))}
await call('freshReplay',vault,g2,3,1,rescue,8);
assert.equal((await balance(rescue))-prior,principal);
assert.equal((await verified.status(owner.address)).closed,true);
await assert.rejects(verified.review('recover',g2.address,payer.address),/closed/);
await detachedRun('enrollCancel',verifiedCancel,'enroll',owner);
await call('guardianCancel',canceled,g1,4,0,owner,2);
const before=await balance(owner);
await detachedRun('cancel',verifiedCancel,'cancel',owner);
assert.equal((await balance(owner))-before,principal);assert.equal((await read(canceled))[1],1);
await call('canceledRecovery',canceled,g2,3,0,rescue,8);
evidence.receivedLamports=principal.toString();evidence.replayNoSecondTransfer=true;evidence.heartbeatReset=true;
assert.equal((await verifiedCancel.status(owner.address)).closed,true);
evidence.detachedReceipts=captured;evidence.clientRejections={wrongGenesis:true,wrongProgramHash:true,wrongPolicy:true,early:true,underQuorum:true,missingSignature:true,wrongKey:true,changedBytes:true,duplicateSignature:true,staleRound:true,closed:true};
evidence.independentSigner=ows?'open-wallet-standard-1.4.5':'solana-kit-8.6.0';ows?.dispose();
console.log('OMEGAVAULT_SOLANA_VALIDATOR '+JSON.stringify(evidence));
