import test from 'node:test';
import assert from 'node:assert/strict';
import {localEndpoint, transferLocal} from './transfer.mjs';
const hash = 'A'.repeat(64);
function fixture() {
  const calls=[]; let reads=0;
  const client={getChainId:async()=> 'local',getBalance:async()=>({denom:'uatom',amount:reads++?'1010':'1000'}),signAndBroadcast:async(...args)=>{calls.push(args);return {code:0,height:7,transactionHash:hash};},getTx:async()=>({code:0,height:7,hash})};
  return {calls,args:{client,expectedChainId:'local',sender:'sender',recipient:'recipient',amount:'10',denom:'uatom',fee:{amount:[{denom:'uatom',amount:'1'}],gas:'100000'}}};
}
test('only explicit loopback RPC',()=>{
  assert.equal(localEndpoint('http://127.0.0.1:26657'),'http://127.0.0.1:26657');
  assert.equal(localEndpoint('http://[::1]:26657'),'http://[::1]:26657');
  for(const endpoint of ['https://rpc.example.org','http://127.0.0.1.example.org:26657','http://127.0.0.1:26657@evil.example','http://127.0.0.1:26657/proxy','http://127.0.0.1:26657/?target=mainnet']) assert.throws(()=>localEndpoint(endpoint));
});
test('signs once and checks receipt and balance',async()=>{const {args,calls}=fixture();assert.deepEqual(await transferLocal(args),{transactionHash:hash,height:7,recipientDelta:'10'});assert.equal(calls.length,1);assert.deepEqual(calls[0][1][0].value.amount,[{denom:'uatom',amount:'10'}]);});
test('wrong chain rejected before broadcast',async()=>{const {args,calls}=fixture();args.expectedChainId='other';await assert.rejects(transferLocal(args),/wrong chain/);assert.equal(calls.length,0);});
test('invalid amount rejected before broadcast',async()=>{const {args,calls}=fixture();args.amount='-1';await assert.rejects(transferLocal(args),/invalid transfer/);assert.equal(calls.length,0);});
test('failed execution not accepted',async()=>{const {args}=fixture();args.client.signAndBroadcast=async()=>({code:5,height:7,transactionHash:hash});await assert.rejects(transferLocal(args),/broadcast failed/);});
test('missing or mismatched receipt rejected',async()=>{const {args}=fixture();args.client.getTx=async()=>null;await assert.rejects(transferLocal(args),/receipt mismatch/);const other=fixture().args;other.client.getTx=async()=>({code:0,height:8,hash});await assert.rejects(transferLocal(other),/receipt mismatch/);});
test('incorrect recipient balance rejected',async()=>{const {args}=fixture();args.client.getBalance=async()=>({denom:'uatom',amount:'1000'});await assert.rejects(transferLocal(args),/recipient balance mismatch/);});
