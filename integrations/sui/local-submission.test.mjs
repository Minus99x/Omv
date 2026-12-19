import test from 'node:test';
import assert from 'node:assert/strict';
import {Transaction} from '@mysten/sui/transactions';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {toBase64} from '@mysten/sui/utils';
import {localSubmission} from './local-submission.mjs';

async function fixture(){
  const key=new Ed25519Keypair(),account=key.toSuiAddress();
  const tx=new Transaction();tx.setSender(account);tx.setGasBudget(1000000n);tx.setGasPrice(1000n);
  tx.setGasPayment([{objectId:'0x123',version:'1',digest:'1'.repeat(32)}]);
  const [coin]=tx.splitCoins(tx.gas,[1n]);tx.transferObjects([coin],account);
  const transaction=await tx.build(),digest=await tx.getDigest();
  const {signature}=await key.signTransaction(transaction);
  const request={account,digest,chainIdentifier:'local',bytes:toBase64(transaction)};
  const payload={transaction,signatures:[signature]};
  let sends=0;
  const record={digest,status:{success:true},effects:{transactionDigest:digest,status:{success:true}}};
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier:'local'}),
    executeTransaction:async input=>{assert.equal(toBase64(input.transaction),request.bytes);sends++;},
    waitForTransaction:async()=>{},getTransaction:async()=>({$kind:'Transaction',Transaction:record})};
  return {client,request,payload,record,count:()=>sends};
}
test('only exact signed review is sent once and confirmation is independently read',async()=>{
  const f=await fixture(),submission=localSubmission(f);
  assert.equal(f.count(),0);
  const [a,b]=await Promise.allSettled([submission.submit(),submission.submit()]);
  assert.equal(a.status,'fulfilled');assert.equal(b.status,'rejected');
  assert.equal(f.count(),1);assert.equal(submission.status(),'confirmed');
});
test('tampered transaction, wrong ledger, invalid signature, and cancelled review never send',async()=>{
  const f=await fixture(),{client,request,payload}=f;
  assert.throws(()=>localSubmission({...f,payload:{...payload,transaction:new Uint8Array([0])}}));
  const wrong=new Ed25519Keypair();
  const {signature}=await wrong.signTransaction(payload.transaction);
  await assert.rejects(localSubmission({...f,payload:{...payload,signatures:[signature]}}).submit());
  await assert.rejects(localSubmission({...f,client:{...client,getChainIdentifier:async()=>({chainIdentifier:'other'})}}).submit());
  await assert.rejects(localSubmission({...f,request:{...request,digest:'other'}}).submit());
  const s=localSubmission(f);s.cancel();await assert.rejects(s.submit());assert.equal(f.count(),0);
});
test('failed or unavailable confirmation never retries automatically',async()=>{
  const f=await fixture();const s=localSubmission({...f,client:{...f.client,getTransaction:async()=>{throw Error('offline');}}});
  await assert.rejects(s.submit());assert.equal(s.status(),'check-ledger');
  await assert.rejects(s.submit());assert.equal(f.count(),1);
});
