import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {LiteSVM,FailedTransactionMetadata} from 'litesvm';
import {appendTransactionMessageInstructions,createTransactionMessage,generateKeyPairSigner,
  getSignatureFromTransaction,lamports,pipe,createKeyPairSignerFromPrivateKeyBytes,compileTransaction,getTransactionEncoder,signBytes,verifySignature,getPublicKeyFromAddress,setTransactionMessageFeePayerSigner,signTransactionMessageWithSigners} from '@solana/kit';
import {getCreateAccountInstruction} from '@solana-program/system';
import {VAULT_SIZE,encodeEnrollment,encodeAction,policyInstruction,prepareEnrollment} from './client.mjs';
import {openVerifiedSolanaSandboxVault} from './verified-vault.mjs';
import {solanaOwsRequest,acceptSolanaOws} from '../ows-signer/public-review.mjs';
const elf=process.argv[2];assert(elf,'Supply locally compiled SBF ELF');
const vm=new LiteSVM().withSigverify(true).withBlockhashCheck(true);
const useOws=process.argv.includes('--ows'),ows=useOws?(await import('../ows-signer/disposable.mjs')).disposableOws():null;
async function fixtureSigner(){
  if(!ows)return generateKeyPairSigner();
  const secret=randomBytes(32);
  try{const signer=await createKeyPairSignerFromPrivateKeyBytes(secret);ows.add('solana',secret,signer.address);return signer;}
  finally{secret.fill(0);}
}
const [program,payer,owner,g1,g2,outsider,rescue,vault,canceled]=await Promise.all(Array.from({length:9},fixtureSigner));
vm.addProgramFromFile(program.address,elf);
for(const x of [payer,owner,rescue,outsider])assert(!(vm.airdrop(x.address,lamports(10_000_000_000n)) instanceof FailedTransactionMetadata));
const evidence={runtime:'LiteSVM 1.6.4',program:program.address,elfSha256:createHash('sha256').update(readFileSync(elf)).digest('hex'),receipts:{},denials:{}};
const size=VAULT_SIZE,principal=1_000_000n,reserve=vm.minimumBalanceForRentExemption(size);
const enrollmentSpec=v=>({programAddress:program.address,owner,vault:v,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:10n,principal,rentReserve:reserve});
const enroll=(members=[g1,g2])=>encodeEnrollment({...enrollmentSpec(vault),guardians:members.map(g=>g.address)});
const action=encodeAction;
const instruction=(v,actor,data,destination,initial=false)=>policyInstruction({programAddress:program.address,vault:v,actor,data,destination:destination?.address,initial});
const create=v=>getCreateAccountInstruction({payer:owner,newAccount:v,space:size,lamports:reserve+principal,programAddress:program.address});
const time=t=>{const c=vm.getClock();c.unixTimestamp=BigInt(t);vm.setClock(c)};
const read=v=>{const a=vm.getAccount(v.address);assert(a.exists);assert.equal(a.programAddress,program.address);return Buffer.from(a.data)};
const balance=x=>vm.getBalance(x.address);
const native=async v=>openVerifiedSolanaSandboxVault({vm,programAddress:program.address,elfSha256:evidence.elfSha256,vault:v.address,owner:owner.address,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:10n,principal});
const run=async(label,instructions,error,detached)=>{
  vm.expireBlockhash();
  const signed=detached?await detached():ows&&error===undefined?await signedEnrollment(instructions):await pipe(createTransactionMessage({version:0}),m=>setTransactionMessageFeePayerSigner(payer,m),m=>vm.setTransactionMessageLifetimeUsingLatestBlockhash(m),m=>appendTransactionMessageInstructions(instructions,m),signTransactionMessageWithSigners);
  const digest=getSignatureFromTransaction(signed),r=vm.sendTransaction(signed);
  if(error!==undefined){
    assert(r instanceof FailedTransactionMetadata,label+' unexpectedly succeeded');
    const logs=r.meta().logs();assert(logs.some(l=>l.includes('custom program error: 0x'+error.toString(16))),label+': '+logs.join(' '));
    evidence.denials[label]={digest,error,logs};
  }else{assert(!(r instanceof FailedTransactionMetadata),label+': '+r.toString());evidence.receipts[label]=digest}
  assert(vm.getTransaction(digest),'missing indexed receipt '+label);return signed;
};
async function signedEnrollment(instructions){
  const compiled=pipe(createTransactionMessage({version:0}),m=>setTransactionMessageFeePayerSigner(payer,m),m=>vm.setTransactionMessageLifetimeUsingLatestBlockhash(m),m=>appendTransactionMessageInstructions(instructions,m),compileTransaction);
  const request={chainId:'solana:localnet',unsignedHex:Buffer.from(getTransactionEncoder().encode(compiled)).toString('hex')};
  const signatures={};
  for(const address of Object.keys(compiled.signatures)){
    const raw=Buffer.from(ows.sign(address,request),'hex');
    assert.equal(raw.length,64);assert(await verifySignature(await getPublicKeyFromAddress(address),raw,compiled.messageBytes));
    signatures[address]=raw;
  }
  return {...compiled,signatures};
}
const detachedReceipts={};
const call=async(label,v,actor,kind,round,destination,error)=>{
  if(error!==undefined)return run(label,[instruction(v,actor,action(kind,round),destination)],error);
  const state=await native(v);
  const tx=await run(label,[],undefined,async()=>{
    const review=state.review(['','heartbeat','approve','recover','cancel'][kind],actor.address,payer.address);
    assert.throws(()=>review.finish(),/Missing required signature/);
    const request=review.transaction();
    if(ows){
      const external=solanaOwsRequest(review),wrong=ows.sign(outsider.address,external);
      await assert.rejects(acceptSolanaOws(review,actor.address,external,wrong),/Invalid detached/);
      const a=ows.sign(actor.address,external);
      await assert.rejects(acceptSolanaOws(review,actor.address,{...external,messageHex:'00'},a),/review changed/);
      await acceptSolanaOws(review,actor.address,external,a);
      await assert.rejects(acceptSolanaOws(review,actor.address,external,a),/Unexpected signer/);
      await acceptSolanaOws(review,payer.address,external,ows.sign(payer.address,external));
    }else{
      const wrong=await signBytes(outsider.keyPair.privateKey,request.messageBytes);
      await assert.rejects(review.accept(actor.address,{[actor.address]:wrong},request.messageBytes),/Invalid detached/);
      const [a]=await actor.signTransactions([request]);
      const changed=request.messageBytes.slice();changed[0]^=1;
      await assert.rejects(review.accept(actor.address,a,changed),/Unexpected signer or message/);
      await review.accept(actor.address,a,request.messageBytes);
      await assert.rejects(review.accept(actor.address,a,request.messageBytes),/Unexpected signer/);
      const [p]=await payer.signTransactions([review.transaction()]);
      await review.accept(payer.address,p,request.messageBytes);
    }
    const result=review.finish();
    assert.throws(()=>review.finish(),/closed/);
    return result;
  });
  detachedReceipts[label]=evidence.receipts[label];
  return tx;
};
time(100);
await run('badDuplicateEnrollment',[create(vault),instruction(vault,owner,enroll([g1,g1]),undefined,true)],1);
assert.throws(()=>prepareEnrollment({...enrollmentSpec(vault),guardians:[g1.address,g1.address]}));
await run('enroll',prepareEnrollment(enrollmentSpec(vault)));
assert.equal(read(vault).readBigUInt64LE(20),0n);
const verified=await native(vault);assert.equal(verified.status(owner.address).role,'owner');
const wrongPolicy=await openVerifiedSolanaSandboxVault({vm,programAddress:program.address,elfSha256:evidence.elfSha256,vault:vault.address,owner:owner.address,destination:outsider.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:10n,principal});
assert.throws(()=>wrongPolicy.status(owner.address),/Native policy mismatch/);
assert.throws(()=>verified.prepare('recover',g1),/conditions/);
await assert.rejects(openVerifiedSolanaSandboxVault({vm,programAddress:program.address,elfSha256:'0'.repeat(64),vault:vault.address,owner:owner.address,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delaySeconds:10n,principal}),/Immutable reviewed/);
await call('early',vault,g1,2,0,undefined,5);
await call('unauthorizedHeartbeat',vault,g1,1,0,undefined,2);
time(110);
const changedState=verified.review('approve',g1.address,payer.address);
time(109);assert.throws(()=>changedState.transaction(),/state or blockhash changed/);changedState.cancel();time(110);
const staleReview=verified.review('approve',g1.address,payer.address);
vm.expireBlockhash();
assert.throws(()=>staleReview.transaction(),/blockhash changed/);
staleReview.cancel();
await call('outsider',vault,outsider,2,0,undefined,3);
await call('firstApproval',vault,g1,2,0);
assert.deepEqual(verified.status(g1.address).approvals,[g1.address]);assert.throws(()=>verified.prepare('approve',g1),/not eligible/);
await call('duplicateApproval',vault,g1,2,0,undefined,6);
await call('underQuorum',vault,g1,3,0,rescue,7);
await call('heartbeat',vault,owner,1,0);
assert.deepEqual(verified.status(g1.address).approvals,[]);assert.equal(read(vault).readBigUInt64LE(20),1n);assert.equal(read(vault).readUInt16LE(28),0);
await call('staleRound',vault,g2,2,0,undefined,4);
await call('resetEarly',vault,g2,2,1,undefined,5);
time(120);
await call('approve1',vault,g1,2,1);
await call('approve2',vault,g2,2,1);
await call('wrongDestination',vault,g1,3,1,outsider,9);
const prior=balance(rescue);
const signed=await call('recover',vault,g2,3,1,rescue);
assert.equal(balance(rescue)-prior,principal);
assert.equal(balance(vault),reserve);assert.equal(read(vault)[1],1);
assert((await native(vault)).status(owner.address).closed);assert.throws(()=>verified.prepare('recover',g1),/closed/);
assert(vm.sendTransaction(signed) instanceof FailedTransactionMetadata);
await call('freshReplay',vault,g2,3,1,rescue,8);
assert.equal(balance(rescue)-prior,principal);
await run('enrollCancel',prepareEnrollment(enrollmentSpec(canceled)));
await call('guardianCancel',canceled,g1,4,0,owner,2);
const before=balance(owner);
await call('cancel',canceled,owner,4,0,owner);
assert.equal(balance(owner)-before,principal);assert.equal(read(canceled)[1],1);assert((await native(canceled)).status(owner.address).closed);
await call('canceledRecovery',canceled,g2,3,0,rescue,8);
evidence.detachedReceipts=detachedReceipts;evidence.detachedWrongSignerRejected=true;evidence.detachedExpiredBlockhashRejected=true;evidence.detachedChangedStateRejected=true;
evidence.receivedLamports=principal.toString();evidence.signedReplayRejected=true;evidence.heartbeatReset=true;evidence.verifiedNativeAccount=true;evidence.immutableProgramHashChecked=true;evidence.wrongPolicyRejected=true;
if(ows){evidence.independentSigner='open-wallet-standard-1.4.5';evidence.owsEnrollmentReceipts=[evidence.receipts.enroll,evidence.receipts.enrollCancel];ows.dispose();}
console.log('OMEGAVAULT_SOLANA_POLICY '+JSON.stringify(evidence));
