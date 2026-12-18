import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64} from '@mysten/sui/utils';
import {prepareLocalReview} from './wallet-review.mjs';
import {acceptSuiCliReview} from './cli-review.mjs';

async function fixture(){
  const key=new Ed25519Keypair(),other=new Ed25519Keypair();
  const account=key.toSuiAddress(),chainIdentifier='disposable';
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier})};
  const transaction=new Transaction();
  transaction.setSender(account);
  transaction.setGasPrice(1000);transaction.setGasBudget(5000000);
  transaction.setGasPayment([{objectId:'0x123',version:'1',digest:'1'.repeat(32)}]);
  const [coin]=transaction.splitCoins(transaction.gas,[1]);
  transaction.transferObjects([coin],other.toSuiAddress());
  const request=await prepareLocalReview({client,transaction,account,chainIdentifier});
  const bytes=fromBase64(request.bytes);
  const response={suiAddress:account,rawTxData:request.bytes,suiSignature:(await key.signTransaction(bytes)).signature};
  return {client,request,response,other,key,bytes};
}

test('CLI import binds signer, exact BCS, transaction intent and single acceptance',async()=>{
  const {request,response,other,key,bytes}=await fixture();
  await assert.rejects(acceptSuiCliReview(request,'invalid'),/Invalid/);
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...response,suiAddress:other.toSuiAddress()})),/signer/);
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...response,rawTxData:'AAAA'})),/changed/);
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...response,suiSignature:(await other.signTransaction(bytes)).signature})));
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...response,suiSignature:(await key.signPersonalMessage(bytes)).signature})));
  const payload=await acceptSuiCliReview(request,JSON.stringify(response));
  assert.deepEqual(payload.transaction,bytes);
  assert.deepEqual(payload.signatures,[response.suiSignature]);
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify(response)),/closed/);
});

test('CLI import refuses expired application review and changed genesis',async()=>{
  const {client,request,response}=await fixture();
  client.getChainIdentifier=async()=>({chainIdentifier:'different'});
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify(response)),/ledger/);
  request.cancel();
  await assert.rejects(acceptSuiCliReview(request,JSON.stringify(response)),/closed/);
});
