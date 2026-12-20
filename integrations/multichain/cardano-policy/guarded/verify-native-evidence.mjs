// Reconcile retained native node/follower records, not an emulator or a new ledger test.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CML,Data,valueToAssets} from '@lucid-evolution/lucid';
const evidence=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert.equal(evidence.verifiedLifecycle,true);
assert.equal(evidence.validatorHash,'1af727070c9beec7cfe69c78dc47850353a1cb576bc42d4e577e12cb');
const decode=r=>CML.Transaction.from_cbor_hex(r.signedCbor).body();
const hash=b=>CML.hash_transaction(b).to_hex();
const inputs=b=>Array.from({length:b.inputs().len()},(_,i)=>{const x=b.inputs().get(i);return x.transaction_id().to_hex()+'#'+x.index()});
const outputs=b=>Array.from({length:b.outputs().len()},(_,i)=>b.outputs().get(i));
const signerKeys=b=>Array.from({length:b.required_signers()?.len()??0},(_,i)=>b.required_signers().get(i).to_hex());
const pos=evidence.receipts, neg=evidence.denials;
for(const v of Object.values(pos)){
 assert.equal(hash(decode(v)),v.receipt.transaction);
 assert.equal(v.offered.offeredTx,v.receipt.transaction);
 assert.equal(v.receipt.valid,true);assert(v.summary.goodFound&&!v.summary.badFound&&v.summary.tipSlot>v.receipt.slot);
 assert.deepEqual(outputs(decode(v)).map(o=>({address:o.address().to_bech32(),lovelace:o.amount().coin().toString()})),v.receipt.outputs);
}
for(const v of Object.values(neg)){
 assert.equal(hash(decode(v)),v.hash);assert.equal(v.offered.offeredTx,v.hash);
 if(v.nativePhase2Invalid){assert.equal(v.receipt.valid,false);assert.equal(v.receipt.transaction,v.hash);assert(v.summary.goodFound&&!v.summary.badFound&&v.summary.tipSlot>v.receipt.slot);}
 else {assert.equal(v.event.data.tx.txid,v.hash.slice(0,8));assert(v.scan.goodFound&&!v.scan.badFound);assert.match(JSON.stringify(v.event.data.err.reason),/BadInputsUTxO|All inputs are spent/);}
}
const marker=evidence.enrollmentMarker.unit;
const enroll=decode(pos.enroll),hb=decode(pos.heartbeat),recovery=decode(pos.recover),cancelEnroll=decode(pos.enrollCancel),cancel=decode(pos.cancel);
const marked=(b,unit)=>outputs(b).findIndex(o=>valueToAssets(o.amount())[unit]===1n);
const ei=marked(enroll,marker),hi=marked(hb,marker);assert(ei>=0&&hi>=0);
const datum=o=>Data.from(o.datum().as_datum().to_cbor_hex());
const p=datum(outputs(enroll)[ei]),next=datum(outputs(hb)[hi]);
assert.equal(p.fields[0],signerKeys(enroll)[0]);assert.equal(p.fields[0],signerKeys(hb)[0]);
assert.equal(p.fields[3],2n);
assert.equal(new Set(p.fields[2]).size,p.fields[2].length);
assert.deepEqual(next.fields.slice(0,5),p.fields.slice(0,5));
assert.deepEqual(next.fields[6],p.fields[6]);assert(next.fields[5]>p.fields[5]);
const enrollOut=pos.enroll.receipt.transaction+'#'+ei,hbOut=pos.heartbeat.receipt.transaction+'#'+hi;
assert(inputs(hb).includes(enrollOut));
assert(inputs(recovery).includes(hbOut));
assert(inputs(decode(neg.staleSignedRecovery)).includes(enrollOut));
assert(inputs(decode(neg.freshReplay)).includes(hbOut));
assert.equal(new Set(signerKeys(recovery)).size,2);assert(signerKeys(recovery).every(s=>p.fields[2].includes(s)));
const rescueKey=p.fields[1].fields[0].fields[0];
const ownerKey=p.fields[0];
const payout=(body,key,receipt)=>{
 const i=outputs(body).findIndex(o=>o.address().payment_cred()?.as_pub_key()?.to_hex()===key&&o.amount().coin()===20000000n);
 assert(i>=0);assert.equal(receipt.outputs[i].lovelace,'20000000');
 return receipt.outputs[i];
};
const rescued=payout(recovery,rescueKey,pos.recover.receipt);
const returned=payout(cancel,ownerKey,pos.cancel.receipt);
assert(!outputs(recovery).some(o=>valueToAssets(o.amount())[marker]));
const ci=outputs(cancelEnroll).findIndex(o=>o.address().to_bech32()===outputs(enroll)[ei].address().to_bech32());
assert(ci>=0);assert(inputs(cancel).includes(pos.enrollCancel.receipt.transaction+'#'+ci));
assert(inputs(decode(neg.canceledReplay)).includes(pos.enrollCancel.receipt.transaction+'#'+ci));
for(const n of ['unauthorizedEnrollment','duplicateEnrollment','guardianHeartbeat','earlyRecovery','underQuorum','wrongDestination','guardianCancel'])assert.equal(neg[n].nativePhase2Invalid,true);
console.log(JSON.stringify({nativeRecordsReconciled:true,successes:Object.keys(pos).length,nativePhase2Invalid:Object.values(neg).filter(x=>x.nativePhase2Invalid).length,nativeMempoolDenials:Object.values(neg).filter(x=>!x.nativePhase2Invalid).length,recovery:pos.recover.receipt.transaction,rescued,cancellation:pos.cancel.receipt.transaction,returned,staleOutpoint:enrollOut,consumedVault:hbOut,exactSignedTerminalReplaySeparatelyTested:false,scope:'Native one-shot UTxO replay denials and exact independently read payouts; not a new native run.'},null,2));
