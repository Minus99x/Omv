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

import {localAccounts,approveLocalReview} from './local-wallet.mjs';
test('Wallet Standard forwards only connected localnet reviews and rejects session changes',async()=>{
  let calls=0;
  const selected={address:account,publicKey:owner.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signTransaction']};
  const wallet={chains:['sui:localnet'],accounts:[selected],features:{
    'sui:signTransaction':{signTransaction:async input=>{
      calls++;
      assert.equal(input.chain,'sui:localnet');
      const transaction=Transaction.from(await input.transaction.toJSON());
      return owner.signTransaction(await transaction.build());
    }}
  }};
  const [row]=localAccounts([wallet]);
  const review=await prepareLocalReview(setup());
  const payload=await approveLocalReview(row,review);
  assert.deepEqual(payload.transaction,fromBase64(review.bytes));
  await assert.rejects(approveLocalReview(row,review),/closed/);
  assert.equal(calls,1);
  const next=await prepareLocalReview(setup());
  const original=wallet.features['sui:signTransaction'].signTransaction;
  wallet.features['sui:signTransaction'].signTransaction=async input=>{
    wallet.accounts=[];
    return original(input);
  };
  await assert.rejects(approveLocalReview(row,next),/changed/);
  wallet.accounts=[selected];
  wallet.chains=['sui:mainnet'];
  assert.deepEqual(localAccounts([wallet]),[]);
});

test('equivalent freshly allocated Wallet Standard records work; changed public identity fails closed',async()=>{
  const fresh=()=>({address:account,publicKey:owner.getPublicKey().toRawBytes().slice(),chains:['sui:localnet'],features:['sui:signTransaction']});
  let mode='fresh',calls=0;
  const wallet={chains:['sui:localnet'],get accounts(){
    if(mode==='changed')return [{...fresh(),publicKey:other.getPublicKey().toRawBytes()}];
    if(mode==='ambiguous')return [fresh(),fresh()];
    return [fresh()];
  },features:{'sui:signTransaction':{signTransaction:async input=>{
    calls++;assert.equal(input.account.address,account);
    const tx=Transaction.from(await input.transaction.toJSON());
    return owner.signTransaction(await tx.build());
  }}}};
  const [row]=localAccounts([wallet]);
  assert.notEqual(row.account,wallet.accounts[0]);
  await approveLocalReview(row,await prepareLocalReview(setup()));
  mode='changed';
  await assert.rejects(approveLocalReview(row,await prepareLocalReview(setup())),/Connect/);
  mode='ambiguous';assert.deepEqual(localAccounts([wallet]),[]);
  assert.equal(calls,1);
  mode='fresh';
  const original=wallet.features['sui:signTransaction'].signTransaction;
  wallet.features['sui:signTransaction'].signTransaction=async input=>{
    const signed=await original(input);mode='changed';return signed;
  };
  await assert.rejects(approveLocalReview(row,await prepareLocalReview(setup())),/changed/);
});
