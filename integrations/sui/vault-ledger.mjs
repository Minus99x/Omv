import {SUI_TYPE} from './coin-type.mjs';
import {acceptSuiCliReview} from './cli-review.mjs';
import {disposableCliSigner} from './disposable-cli-signer.mjs';
import {immutablePublication,verifyImmutableDeployment} from './immutable-deployment.mjs';
import {readClosure} from './recovery-receipt.mjs';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {prepareSuiEnrollment} from './sui-enrollment-transaction.mjs';
import {approveEnrollmentProof} from './enrollment-wallet.mjs';
import {localSubmission} from './local-submission.mjs';
import {approveLocalReview} from './local-wallet.mjs';
import {prepareLocalReview} from './wallet-review.mjs';
// Invoked only in the network-disabled disposable ledger container.
import {coreClientResolveTransactionPlugin} from '@mysten/sui/transactions';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {getFaucetHost, requestSuiFromFaucetV2} from '@mysten/sui/faucet';
import {Ed25519Keypair, Transaction, grpc} from './index.mjs';
import {readVault} from './vault-state.mjs';
import {vaultAction} from './vault-actions.mjs';

const client = new grpc.SuiGrpcClient({network:'localnet',baseUrl:'http://127.0.0.1:9000'});
const [owner,alice,bob] = Array.from({length:3},()=>new Ed25519Keypair());
const destination = new Ed25519Keypair().toSuiAddress();
const balance = async address => BigInt((await client.getBalance({owner:address})).balance.balance);
async function waitFor(predicate) {
  for (let i=0;i<45;i++) {
    if (await predicate()) return;
    await sleep(500);
  }
  throw new Error('Ledger read did not converge');
}
for (const key of [owner,alice,bob]) {
  const recipient=key.toSuiAddress();
  await requestSuiFromFaucetV2({host:getFaucetHost('localnet'), recipient});
  await waitFor(async()=>await balance(recipient)>100000000n);
}
const {chainIdentifier}=await client.getChainIdentifier();
const receipts = {};
const signedSubmissionReceipts = {};
const cliSignedSubmissionReceipts = {};
const cliLabels=new Set(['first','heartbeat','second','fresh','recover','cancel']);
const cli=disposableCliSigner([owner,alice,bob]);
let wrongCliSignerRejected=false;
const enrollmentProofs = {};
const finalPayloads = new Map();
const replayChecks = {};
const closedChecks = {};
async function sharedVersion(id) {
  const {object}=await client.getObject({objectId:id});
  assert.equal(object.owner.$kind,'Shared');
  return object.owner.Shared.initialSharedVersion;
}
async function checkClosed(label,state,initialSharedVersion,key,kind,round=0n) {
  const objectId=state.funds.id;
  const read=async()=> (await client.getObject({objectId,include:{previousTransaction:true}})).object;
  const before=await read();
  assert.equal(before.previousTransaction,receipts[label]);
  // Deliberately bypass object ID resolution: construct a new validly signed PTB
  // with the original shared object reference but current gas, after closure.
  const tx=new Transaction();
  const sender=key.toSuiAddress();
  tx.setSender(sender);
  const vaultRef=tx.sharedObjectRef({objectId:state.id,initialSharedVersion,mutable:true});
  const args=[vaultRef];
  if(kind==='recover') args.push(tx.pure.u64(round),tx.object.clock());
  tx.moveCall({target:pkg+'::omega_policy::'+kind,arguments:args,typeArguments:[SUI_TYPE]});
  const {objects:coins}=await client.listCoins({owner:sender});
  const gas=coins.find(c=>c.objectId!==objectId && BigInt(c.balance)>=2000000000n);
  assert(gas,'Fresh gas coin required');
  tx.setGasPayment([{objectId:gas.objectId,version:gas.version,digest:gas.digest}]);
  tx.setGasBudget(2000000000n);
  tx.addBuildPlugin(coreClientResolveTransactionPlugin);
  const bytes=await tx.build({client});
  const digest=await Transaction.from(bytes).getDigest();
  assert.notEqual(digest,receipts[label]);
  const {signature}=await key.signTransaction(bytes);
  let result, rejection;
  try {
    result=await client.executeTransaction({transaction:bytes,signatures:[signature],include:{effects:true}});
  } catch(error) {
    // A transport outage or invalid gas is not acceptable evidence of deletion.
    const detail=String(error.message);
    assert.match(detail,/deleted|not found|does not exist|not exist/i);
    assert(detail.includes(state.id),detail);
    rejection='validator-object-rejection';
  }
  if(result) {
    assert.equal(result.$kind,'FailedTransaction');
    assert.equal(result.FailedTransaction.digest,digest);
    await client.waitForTransaction({digest});
    const confirmed=await client.getTransaction({digest,include:{effects:true}});
    assert.equal(confirmed.$kind,'FailedTransaction');
    assert.equal(confirmed.FailedTransaction.effects.transactionDigest,digest);
    const error=confirmed.FailedTransaction.status.error;
    // gRPC 3.1.1 emits the validator enum as an Unknown description when
    // the protobuf error has no objectId details. Require the exact enum.
    assert.equal(confirmed.FailedTransaction.effects.status.success,false);
    assert(error?.ObjectIdError?.name==='InputObjectDeleted' ||
      (error?.$kind==='Unknown' && error.message==='InputObjectDeleted'),JSON.stringify(error));
    rejection='confirmed-input-deleted';
  }
  const current=await read();
  assert.equal(current.version,before.version);
  assert.equal(current.digest,before.digest);
  assert.deepEqual(current.owner,before.owner);
  assert.equal(current.previousTransaction,receipts[label]);
  closedChecks[label]={digest,rejection,unchangedCoinVersion:current.version};
  console.log('CLOSED_VAULT_ATTEMPT',label,JSON.stringify(closedChecks[label]));
}

async function checkReplay(label,state) {
  const objectId=state.funds.id;
  const read=async()=> (await client.getObject({objectId,include:{previousTransaction:true}})).object;
  const before=await read();
  assert.equal(before.previousTransaction,receipts[label]);
  const replay=await client.executeTransaction(finalPayloads.get(label));
  assert.equal(replay.$kind,'Transaction');
  assert.equal(replay.Transaction.digest,receipts[label]);
  const current=await read();
  assert.equal(current.version,before.version);
  assert.equal(current.digest,before.digest);
  assert.deepEqual(current.owner,before.owner);
  replayChecks[label]={digest:receipts[label],unchangedCoinVersion:current.version};
  finalPayloads.delete(label);
}
async function send(label, key, tx, abortCode) {
  tx.setSender(key.toSuiAddress());
  // Publish uses SDK gas estimation. Negative cases must reach consensus.
  if (abortCode) {
    tx.setGasBudget(2000000000n);
    tx.addBuildPlugin(coreClientResolveTransactionPlugin);
  }
  let digest;
  if (abortCode) {
    const bytes=await tx.build({client});
    digest=await Transaction.from(bytes).getDigest();
    const {signature}=await key.signTransaction(bytes);
    await client.executeTransaction({transaction:bytes,signatures:[signature]});
  } else {
    const request=await prepareLocalReview({client,transaction:tx,account:key.toSuiAddress(),chainIdentifier});
    digest=request.digest;
    // A disposable Wallet Standard provider signs the same JSON surfaced to a wallet.
    const account={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signTransaction']};
    const wallet={accounts:[account],chains:account.chains,features:{
      'sui:signTransaction':{signTransaction:async ({transaction,chain})=>{
        assert.equal(chain,'sui:localnet');
        const restored=Transaction.from(await transaction.toJSON());
        return key.signTransaction(await restored.build());
      }}
    }};
    let signed;
    if(cliLabels.has(label)){
      const output=cli.sign(account.address,request.bytes);
      if(!wrongCliSignerRejected){
        const wrong=cli.sign(owner.toSuiAddress(),request.bytes);
        assert.notEqual(account.address,owner.toSuiAddress());
        await assert.rejects(acceptSuiCliReview(request,wrong),/signer/);
        await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...JSON.parse(wrong),suiAddress:account.address})));
        wrongCliSignerRejected=true;
      }
      signed=await acceptSuiCliReview(request,output);
    }else signed=await approveLocalReview({wallet,account},request);
    if(label==='recover'||label==='cancel') finalPayloads.set(label,signed);
    signedSubmissionReceipts[label]=(await localSubmission({client,request,payload:signed}).submit()).digest;
    if(cliLabels.has(label))cliSignedSubmissionReceipts[label]=signedSubmissionReceipts[label];
  }
  await client.waitForTransaction({digest});
  const result=await client.getTransaction({digest,include:{effects:true}});
  const record=result[result.$kind];
  assert.equal(record.digest,digest);
  assert.equal(record.effects.transactionDigest,digest);
  if (abortCode) {
    assert.equal(result.$kind,'FailedTransaction');
    assert.equal(record.status.error?.MoveAbort?.abortCode,String(abortCode));
    assert.equal(record.status.error.MoveAbort.location.module,'omega_policy');
  } else assert.equal(record.status.success,true,JSON.stringify(record.status.error));
  receipts[label]=digest;
  console.log(label,digest);
  return record.effects.changedObjects;
}
const moduleBytes=readFileSync('/tmp/policy/build/omega_policy/bytecode_modules/omega_policy.mv');
const {transaction:publication,moduleSha256}=immutablePublication(moduleBytes);
const pkg=(await send('publish',owner,publication)).find(o=>o.outputState==='PackageWrite').objectId;
const deployment=await verifyImmutableDeployment(client,{chainIdentifier,packageId:pkg,publishDigest:receipts.publish,moduleSha256});

// Actual negative publication: the same module published with an UpgradeCap
// retained by a disposable owner must never pass the application's trust gate.
const mutable=new Transaction();
const [cap]=mutable.publish({modules:[moduleBytes.toString('base64')],dependencies:['0x1','0x2']});
mutable.transferObjects([cap],owner.toSuiAddress());
const mutablePkg=(await send('publishMutable',owner,mutable)).find(o=>o.outputState==='PackageWrite').objectId;
assert.notEqual(mutablePkg,pkg);
await assert.rejects(verifyImmutableDeployment(client,{chainIdentifier,packageId:mutablePkg,
  publishDigest:receipts.publishMutable,moduleSha256}),/atomic immutable publication/);
await assert.rejects(verifyImmutableDeployment(client,{...deployment,moduleSha256:'0'.repeat(64)}),/atomic immutable publication/);
console.log('IMMUTABLE_DEPLOYMENT',JSON.stringify({...deployment,mutablePublicationRejected:true,mutablePublishDigest:receipts.publishMutable}));
const policy={kind:'enroll',destination,guardians:[alice.toSuiAddress(),bob.toSuiAddress()],
  threshold:2n,delayMs:5000n,amountMist:1000000n};
async function enroll(label){
  const account=owner.toSuiAddress();
  const session=createLocalSuiEnrollment({origin:'https://example.org',chainIdentifier,packageId:pkg,
    owner:account,destination:policy.destination,guardians:policy.guardians,
    threshold:Number(policy.threshold),delayMs:policy.delayMs,amountMist:policy.amountMist});
  const args={account,policyHash:session.policyHash,packageId:pkg,amountMist:policy.amountMist,chainIdentifier};
  assert.throws(()=>prepareSuiEnrollment(session,args),/incomplete proofs/);
  const wrong=await alice.signPersonalMessage(new TextEncoder().encode(session.message(account)));
  assert.equal(await session.submit(account,wrong.signature),false);
  for(const key of [owner,alice,bob]){
    const member={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signPersonalMessage']};
    const wallet={accounts:[member],chains:member.chains,features:{
      'sui:signPersonalMessage':{signPersonalMessage:async({message,account:requested,chain})=>{
        assert.equal(chain,'sui:localnet');assert.equal(requested,member);
        return key.signPersonalMessage(message);
      }}
    }};
    await approveEnrollmentProof({wallet,account:member},session);
  }
  const status=session.status();
  assert.equal(status.allKeysVerified,true);
  assert.throws(()=>prepareSuiEnrollment(session,{...args,amountMist:policy.amountMist+1n}),/scope mismatch/);
  assert.throws(()=>prepareSuiEnrollment(session,{...args,chainIdentifier:'wrongGenesis'}),/review mismatch/);
  const unsigned=prepareSuiEnrollment(session,args);
  assert.throws(()=>prepareSuiEnrollment(session,args),/incomplete proofs/);
  const changes=await send(label,owner,unsigned);
  const vaultId=changes.find(o=>o.outputOwner?.$kind==='Shared').objectId;
  const state=await readVault(client,pkg,vaultId);
  assert.equal(state.owner,account);
  assert.equal(state.destination,policy.destination);
  assert.deepEqual([...state.guardians].sort(),[...policy.guardians].sort());
  assert.equal(state.threshold,String(policy.threshold));
  assert.equal(state.delay_ms,String(policy.delayMs));
  assert.equal(state.funds.balance,String(policy.amountMist));
  enrollmentProofs[label]={policyHash:session.policyHash,verifiedGuardians:status.guardiansVerified,ownerVerified:status.ownerVerified,
    chainIdentifier,packageId:pkg,amountMist:String(policy.amountMist),digest:receipts[label],vaultId};
  return vaultId;
}
let vault=await enroll('enroll');
const call=(label,key,kind,round=0n,abort)=>send(label,key,
  vaultAction(pkg,key.toSuiAddress(),{kind,vault,round}),abort);
await call('early',alice,'approve',0n,5);
await sleep(5500);
await call('first',alice,'approve');
const before=await readVault(client,pkg,vault);
assert.deepEqual(before.approvals,[alice.toSuiAddress()]);
assert.equal(before.destination,destination);
assert.equal(before.funds.balance,String(policy.amountMist));
await call('heartbeat',owner,'heartbeat');
const after=await readVault(client,pkg,vault);
assert.equal(after.round,'1');
assert.deepEqual(after.approvals,[]);
assert(BigInt(after.eligible_ms)>BigInt(before.eligible_ms));
await call('stale',bob,'approve',0n,4);
await sleep(5500);
await call('second',bob,'approve',1n);
await call('duplicate',bob,'approve',1n,6);
await call('resetQuorum',bob,'recover',1n,7);
assert.equal(await balance(destination),0n);
await call('fresh',alice,'approve',1n);
const recoverySharedVersion=await sharedVersion(vault);
const recovered=await call('recover',alice,'recover',1n);
assert(recovered.some(o=>o.objectId===vault && o.idOperation==='Deleted'));
await waitFor(async()=>await balance(destination)===policy.amountMist);
console.log('RECOVERY_RECEIPT',JSON.stringify(await readClosure(client,chainIdentifier,receipts.recover,after,'recover')));
await checkReplay('recover',after);
await checkClosed('recover',after,recoverySharedVersion,bob,'recover',1n);
assert.equal(await balance(destination),policy.amountMist);
const consumed=vault;
vault=await enroll('reenroll');
await call('unauthorizedCancel',alice,'cancel',0n,2);
const active=await readVault(client,pkg,vault);
const cancellationSharedVersion=await sharedVersion(vault);
const cancelled=await call('cancel',owner,'cancel');
assert(cancelled.some(o=>o.objectId===vault && o.idOperation==='Deleted'));
console.log('CANCEL_RECEIPT',JSON.stringify(await readClosure(client,chainIdentifier,receipts.cancel,active,'cancel')));
assert.equal(await balance(destination),policy.amountMist);
await checkReplay('cancel',active);
await checkClosed('cancel',active,cancellationSharedVersion,owner,'cancel');
assert.equal(await balance(destination),policy.amountMist);
cli.dispose();
console.log('OMEGAVAULT_VAULT',JSON.stringify({chainIdentifier,pkg,consumed,cancelled:vault,destination,
  receivedMist:String(policy.amountMist),deployment,mutablePublicationRejected:true,wrongModuleRejected:true,replayChecks,closedChecks,signedSubmissionReceipts,cliSignedSubmissionReceipts,wrongCliSignerRejected,enrollmentProofs,receipts}));
