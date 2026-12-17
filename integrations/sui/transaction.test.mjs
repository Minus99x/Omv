import test from 'node:test';
import assert from 'node:assert/strict';
import {executeQuorum} from './transaction.mjs';
function fixture() {
  const bytes = Uint8Array.of(1,2,3), digest = 'test-digest', calls = [];
  const ok = {$kind:'Transaction', Transaction:{digest, status:{success:true}, effects:{}}};
  const publicKey = {toSuiAddress: () => 'sender',combinePartialSignatures: s => s.join(','), verifyTransaction: async (b,s) => b.join() === '1,2,3' && s === 'a,b'};
  const client = {executeTransaction: async input => {calls.push(['execute',input]); return ok;}, waitForTransaction: async input => {calls.push(['wait',input]); return ok;}};
  return {args:{client,publicKey,bytes,signatures:['a','b'],digest,inspect:async()=>({digest,sender:'sender'})},calls,ok};
}
test('verified quorum submits once and waits for matching effects', async()=>{
  const {args,calls,ok}=fixture();
  assert.equal(await executeQuorum(args),ok.Transaction);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0][1].signatures,['a,b']);
  assert.equal(calls[1][1].digest,args.digest);
});
test('insufficient quorum never reaches transport',async()=>{
  const {args,calls}=fixture();args.signatures=['a'];
  await assert.rejects(executeQuorum(args),/invalid transaction quorum/);assert.equal(calls.length,0);
});
test('altered bytes never reach transport',async()=>{
  const {args,calls}=fixture();args.bytes[0]=9;
  await assert.rejects(executeQuorum(args),/invalid transaction quorum/);assert.equal(calls.length,0);
});
test('execution failure is not success',async()=>{
  const {args,calls}=fixture();args.client.executeTransaction=async()=>({$kind:'FailedTransaction',FailedTransaction:{digest:args.digest,status:{success:false}}});
  await assert.rejects(executeQuorum(args),/transaction failed/);assert.equal(calls.length,0);
});
test('mismatched confirmation fails closed',async()=>{
  const {args,ok}=fixture();args.client.waitForTransaction=async()=>({...ok,Transaction:{...ok.Transaction,digest:'other'}});
  await assert.rejects(executeQuorum(args),/confirmation mismatch/);
});
test('missing effects fails closed',async()=>{
  const {args,ok}=fixture();args.client.waitForTransaction=async()=>({...ok,Transaction:{...ok.Transaction,effects:undefined}});
  await assert.rejects(executeQuorum(args),/confirmation mismatch/);
});
test('wrong digest or sender never reaches transport',async()=>{
  const {args,calls}=fixture();args.inspect=async()=>({digest:'other',sender:'sender'});
  await assert.rejects(executeQuorum(args),/identity mismatch/);
  args.inspect=async()=>({digest:args.digest,sender:'other'});
  await assert.rejects(executeQuorum(args),/identity mismatch/);assert.equal(calls.length,0);
});
