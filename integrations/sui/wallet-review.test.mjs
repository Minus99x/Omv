import test from 'node:test';
import assert from 'node:assert/strict';
import {Transaction} from '@mysten/sui/transactions';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {fromBase64} from '@mysten/sui/utils';
import {prepareLocalReview} from './wallet-review.mjs';

const owner=new Ed25519Keypair(), other=new Ed25519Keypair();
const account=owner.toSuiAddress();
const chainIdentifier='disposable';
function setup() {
  const transaction=new Transaction();
  transaction.setSender(account);
  transaction.setGasPrice(1000);
  transaction.setGasBudget(5000000);
  transaction.setGasPayment([{objectId:'0x123',version:'1',digest:'1'.repeat(32)}]);
  const [coin]=transaction.splitCoins(transaction.gas,[1]);
  transaction.transferObjects([coin],other.toSuiAddress());
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier})};
  return {transaction,client,account,chainIdentifier};
}
test('wallet review rejects changed bytes, wrong key and duplicate acceptance',async()=>{
  const review=await prepareLocalReview(setup());
  const bytes=fromBase64(review.bytes);
  const response=await owner.signTransaction(bytes);
  await assert.rejects(review.accept({...response,bytes:''}),/changed/);
  await assert.rejects(review.accept(await other.signTransaction(bytes)));
  const results=await Promise.allSettled([review.accept(response),review.accept(response)]);
  const accepted=results.filter(r=>r.status==='fulfilled');
  assert.equal(accepted.length,1);
  assert.deepEqual(accepted[0].value.transaction,bytes);
});
test('decline and ledger changes invalidate a signing attempt',async()=>{
  const input=setup();
  await assert.rejects(prepareLocalReview({...input,account:other.toSuiAddress()}),/sender/);
  await assert.rejects(prepareLocalReview({...input,client:{network:'mainnet'}}),/localnet/);
  const review=await prepareLocalReview(input);
  const response=await owner.signTransaction(fromBase64(review.bytes));
  input.client.getChainIdentifier=async()=>({chainIdentifier:'other'});
  await assert.rejects(review.accept(response),/ledger/);
  review.cancel();
  await assert.rejects(review.accept(response),/closed/);
});
