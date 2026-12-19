// Actual disposable Sui ledger execution, never a live chain or live asset.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {SuiGrpcClient} from '@mysten/sui/grpc';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {Transaction,coreClientResolveTransactionPlugin} from '@mysten/sui/transactions';
import {requestSuiFromFaucetV2,getFaucetHost} from '@mysten/sui/faucet';
import {fromBase64} from '@mysten/sui/utils';
import {immutablePublication,verifyImmutableDeployment} from './immutable-deployment.mjs';
import {coinType,SUI_TYPE} from './coin-type.mjs';
import {readVault,readVaultStatus,readOwnedAssetCoin} from './vault-state.mjs';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {prepareSuiAssetEnrollment} from './sui-enrollment-transaction.mjs';
import {reviewEnrollmentChallenge} from './enrollment-exchange.mjs';
import {prepareLocalReview} from './wallet-review.mjs';
import {localSubmission} from './local-submission.mjs';
import {readHistoricalClosure} from './recovery-receipt.mjs';
import {vaultAction} from './vault-actions.mjs';

assert.equal(process.env.OMEGAVAULT_ISOLATED_LEDGER,'1');
const client=new SuiGrpcClient({network:'localnet',baseUrl:'http://127.0.0.1:9000'});
const {chainIdentifier}=await client.getChainIdentifier();
const [owner,a,b,relay]=Array.from({length:4},()=>new Ed25519Keypair());
const address=key=>key.toSuiAddress(),destination=address(new Ed25519Keypair());
const balance=async key=>BigInt((await client.getBalance({owner:address(key)})).balance.balance);
for(const key of [owner,a,b,relay]){
  await requestSuiFromFaucetV2({host:getFaucetHost('localnet'),recipient:address(key)});
  for(let i=0;await balance(key)<2000000000n;i++){assert(i<60);await sleep(500);}
}
const receipts={},denials={},payloads={};
async function send(label,key,tx,abort){
  tx.setSender(address(key));
  let digest;
  if(abort){
    tx.setGasBudget(2000000000n);
    tx.addBuildPlugin(coreClientResolveTransactionPlugin);
    const bytes=await tx.build({client});
    digest=await Transaction.from(bytes).getDigest();
    const signed=await key.signTransaction(bytes);
    await client.executeTransaction({transaction:bytes,signatures:[signed.signature]});
  }else{
    const request=await prepareLocalReview({client,transaction:tx,account:address(key),chainIdentifier});
    digest=request.digest;
    const signed=await request.accept(await key.signTransaction(fromBase64(request.bytes)));
    payloads[label]=signed;
    await localSubmission({client,request,payload:signed}).submit();
  }
  await client.waitForTransaction({digest});
  const result=await client.getTransaction({digest,include:{effects:true}}),record=result[result.$kind];
  assert.equal(record.digest,digest);assert.equal(record.effects.transactionDigest,digest);
  if(abort){
    assert.equal(result.$kind,'FailedTransaction');
    assert.equal(record.status.error.MoveAbort?.abortCode,String(abort));
    assert.equal(record.status.error.MoveAbort?.location.module,'omega_policy');
    denials[label]=digest;
  }else{
    assert.equal(result.$kind,'Transaction');
    assert.equal(record.effects.status.success,true);
    receipts[label]=digest;
  }
  console.log('ASSET',label,digest);
  return record.effects.changedObjects;
}
const native=immutablePublication(readFileSync(process.env.OMEGA_POLICY_MODULE??'/tmp/policy/build/omega_policy/bytecode_modules/omega_policy.mv'));
const pkg=(await send('publish',owner,native.transaction)).find(o=>o.outputState==='PackageWrite').objectId;
const deployment=await verifyImmutableDeployment(client,{chainIdentifier,packageId:pkg,publishDigest:receipts.publish,moduleSha256:native.moduleSha256});
const fixture=immutablePublication(readFileSync(process.env.OMEGA_ASSET_MODULE??'/tmp/test-asset/build/omega_test_asset/bytecode_modules/omega_test_asset.mv'));
const fixturePkg=(await send('publishFixture',owner,fixture.transaction)).find(o=>o.outputState==='PackageWrite').objectId;
const type=coinType(fixturePkg+'::omega_test_asset::OMEGA_TEST_ASSET');
const {objects:coins}=await client.listCoins({owner:address(owner),coinType:type});
assert.deepEqual(coins.map(c=>String(c.balance)).sort(),['713','911']);
async function enroll(label,amount){
  const coin=coins.find(c=>BigInt(c.balance)===amount),coinId=coin.objectId;
  const session=createLocalSuiEnrollment({origin:'https://example.org',chainIdentifier,packageId:pkg,
    owner:address(owner),destination,guardians:[address(a),address(b)],threshold:2,delayMs:12000n,
    coinType:type,coinId,amountBaseUnits:amount});
  const args={account:address(owner),policyHash:session.policyHash,packageId:pkg,chainIdentifier,coinType:type,coinId,amountBaseUnits:amount,client};
  await assert.rejects(prepareSuiAssetEnrollment(session,args),/incomplete proofs/);
  for(const key of [owner,a,b]){
    const message=session.message(address(key));
    const reviewed=reviewEnrollmentChallenge(message,{origin:'https://example.org',chainIdentifier,packageId:pkg,account:address(key)});
    assert.equal(reviewed.policy.scope.coinId,coinId);
    const signed=await key.signPersonalMessage(new TextEncoder().encode(message));
    assert.equal(await session.submit(address(key),signed.signature),true);
  }
  for(const bad of [{coinId:destination},{coinType:SUI_TYPE},{amountBaseUnits:amount+1n},{chainIdentifier:'other'}])
    await assert.rejects(prepareSuiAssetEnrollment(session,{...args,...bad}),/scope mismatch/);
  await assert.rejects(readOwnedAssetCoin(client,{chainIdentifier,owner:address(a),id:coinId,type,amount}),/owner/);
  await assert.rejects(readOwnedAssetCoin(client,{chainIdentifier,owner:address(owner),id:coinId,type,amount:amount+1n}),/amount/);
  const tx=await prepareSuiAssetEnrollment(session,args);
  await assert.rejects(prepareSuiAssetEnrollment(session,args),/incomplete proofs/);
  const vault=(await send(label,owner,tx)).find(o=>o.outputOwner?.$kind==='Shared').objectId;
  const state=await readVault(client,pkg,vault);
  assert.equal(state.coinType,type);assert.equal(state.funds.id,coinId);assert.equal(state.funds.balance,String(amount));
  assert.equal(state.owner,address(owner));assert.equal(state.destination,destination);
  assert.deepEqual([...state.guardians].sort(),[address(a),address(b)].sort());
  return state;
}
let state=await enroll('enroll',713n);
const call=(label,key,kind,round=0n,abort)=>send(label,key,vaultAction(pkg,address(key),{kind,vault:state.id,round,coinType:type}),abort);
async function waitEligible(){
  for(let i=0;i<80;i++){
    if((await readVaultStatus(client,pkg,state.id,address(a),chainIdentifier)).eligible)return;
    await sleep(500);
  }
  throw Error('Ledger inactivity not reached');
}
await call('early',a,'approve',0n,5);
await waitEligible();
await call('first',a,'approve');
await call('underQuorum',relay,'recover',0n,7);
await call('heartbeat',owner,'heartbeat');
const reset=await readVault(client,pkg,state.id);
assert.equal(reset.round,'1');assert.deepEqual(reset.approvals,[]);
await call('stale',b,'approve',0n,4);
await call('resetEarly',b,'approve',1n,5);
await waitEligible();
await call('newFirst',b,'approve',1n);
await call('duplicate',b,'approve',1n,6);
await call('resetQuorum',relay,'recover',1n,7);
await call('newSecond',a,'approve',1n);
await call('recover',relay,'recover',1n);
const recovered=await readHistoricalClosure(client,chainIdentifier,pkg,state.id,receipts.recover);
assert.equal(recovered.coinType,type);assert.equal(recovered.enrolledBaseUnits,'713');
assert.equal(recovered.recipient,destination);assert.equal(recovered.coin,state.funds.id);
async function replay(label,receipt){
  const before=(await client.getObject({objectId:receipt.coin})).object;
  const result=await client.executeTransaction(payloads[label]);
  assert.equal(result.$kind,'Transaction');assert.equal(result.Transaction.digest,receipt.digest);
  const after=(await client.getObject({objectId:receipt.coin})).object;
  assert.equal(after.version,before.version);assert.equal(after.digest,before.digest);assert.deepEqual(after.owner,before.owner);
  assert.equal(after.owner.AddressOwner,receipt.recipient);
}
await replay('recover',recovered);
assert.equal((await client.listCoins({owner:destination,coinType:type})).objects[0].balance,'713');
state=await enroll('enrollCancel',911n);
await call('unauthorizedCancel',a,'cancel',0n,2);
await call('cancel',owner,'cancel');
const cancelled=await readHistoricalClosure(client,chainIdentifier,pkg,state.id,receipts.cancel);
assert.equal(cancelled.coinType,type);assert.equal(cancelled.enrolledBaseUnits,'911');assert.equal(cancelled.recipient,address(owner));
await replay('cancel',cancelled);
console.log('OMEGAVAULT_ASSET_LEDGER '+JSON.stringify({sha:process.env.GITHUB_SHA||'local',chainIdentifier,packageId:pkg,fixturePackageId:fixturePkg,coinType:type,
  receivedBaseUnits:'713',cancelledBaseUnits:'911',deployment,recovered,cancelled,receipts,denials,replayUnchanged:true,wholeCoinProofs:true,heartbeatReset:true}));
