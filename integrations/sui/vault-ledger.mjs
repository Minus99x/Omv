import {readClosure} from './recovery-receipt.mjs';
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
const finalPayloads = new Map();
const replayChecks = {};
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
    const account={address:key.toSuiAddress(),chains:['sui:localnet'],features:['sui:signTransaction']};
    const wallet={accounts:[account],chains:account.chains,features:{
      'sui:signTransaction':{signTransaction:async ({transaction,chain})=>{
        assert.equal(chain,'sui:localnet');
        const restored=Transaction.from(await transaction.toJSON());
        return key.signTransaction(await restored.build());
      }}
    }};
    const signed=await approveLocalReview({wallet,account},request);
    if(label==='recover'||label==='cancel') finalPayloads.set(label,signed);
    await client.executeTransaction(signed);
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
const tx=new Transaction();
const [cap]=tx.publish({modules:[readFileSync('/tmp/policy/build/omega_policy/bytecode_modules/omega_policy.mv','base64')],dependencies:['0x1','0x2']});
tx.transferObjects([cap],owner.toSuiAddress());
const pkg=(await send('publish',owner,tx)).find(o=>o.outputState==='PackageWrite').objectId;
const policy={kind:'enroll',destination,guardians:[alice.toSuiAddress(),bob.toSuiAddress()],
  threshold:2n,delayMs:5000n,amountMist:1000000n};
const enroll=async label=>(await send(label,owner,vaultAction(pkg,owner.toSuiAddress(),policy)))
  .find(o=>o.outputOwner?.$kind==='Shared').objectId;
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
const recovered=await call('recover',alice,'recover',1n);
assert(recovered.some(o=>o.objectId===vault && o.idOperation==='Deleted'));
await waitFor(async()=>await balance(destination)===policy.amountMist);
console.log('RECOVERY_RECEIPT',JSON.stringify(await readClosure(client,chainIdentifier,receipts.recover,after,'recover')));
await checkReplay('recover',after);
const consumed=vault;
vault=await enroll('reenroll');
await call('unauthorizedCancel',alice,'cancel',0n,2);
const active=await readVault(client,pkg,vault);
const cancelled=await call('cancel',owner,'cancel');
assert(cancelled.some(o=>o.objectId===vault && o.idOperation==='Deleted'));
console.log('CANCEL_RECEIPT',JSON.stringify(await readClosure(client,chainIdentifier,receipts.cancel,active,'cancel')));
assert.equal(await balance(destination),policy.amountMist);
await checkReplay('cancel',active);
console.log('OMEGAVAULT_VAULT',JSON.stringify({chainIdentifier,pkg,consumed,cancelled:vault,destination,
  receivedMist:String(policy.amountMist),replayChecks,receipts}));
