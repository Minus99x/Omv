import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {Transaction} from '@mysten/sui/transactions';
import {prepareLocalReview} from './wallet-review.mjs';
import {acceptSuiCliReview} from './cli-review.mjs';
import {disposableOwsSigner} from './disposable-ows-signer.mjs';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';

test('independent native OWS signer authorizes exact genesis-bound enrollment and transaction intent',async()=>{
  const keys=Array.from({length:3},()=>new Ed25519Keypair()),[owner,g1,g2]=keys.map(k=>k.toSuiAddress());
  const signer=disposableOwsSigner(keys);
  try{
    const dest=new Ed25519Keypair().toSuiAddress(),packageId='0x'+'8'.repeat(64),chainIdentifier='disposable';
    const session=createLocalSuiEnrollment({origin:'http://127.0.0.1:8765',chainIdentifier,packageId,owner,destination:dest,
      guardians:[g1,g2],threshold:2,delayMs:1000n,amountMist:1000000n});
    assert.equal(await session.submit(owner,signer.proof(g1,session.message(owner))),false);
    for(const account of [owner,g1,g2])assert.equal(await session.submit(account,signer.proof(account,session.message(account))),true);
    assert.equal(session.status().allKeysVerified,true);
    const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier})};
    const tx=new Transaction();tx.setSender(owner);tx.setGasPrice(1000);tx.setGasBudget(5000000);
    tx.setGasPayment([{objectId:'0x123',version:'1',digest:'1'.repeat(32)}]);const [coin]=tx.splitCoins(tx.gas,[1]);tx.transferObjects([coin],dest);
    const request=await prepareLocalReview({client,transaction:tx,account:owner,chainIdentifier});
    const response=signer.sign(owner,request.bytes),wrong=JSON.parse(signer.sign(g1,request.bytes));
    await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...wrong,suiAddress:owner})),/Public key/);
    await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...JSON.parse(response),rawTxData:'AAAA'})),/changed/);
    await assert.rejects(acceptSuiCliReview(request,JSON.stringify({...JSON.parse(response),rawSignatureHex:wrong.rawSignatureHex})));
    const signed=await acceptSuiCliReview(request,response);
    assert.equal(signed.signatures.length,1);
    await assert.rejects(acceptSuiCliReview(request,response),/closed/);
  }finally{signer.dispose();}
});

test('external browser enrollment proof imports exact participant, nonce, origin and policy only once',async()=>{
  const {acceptExternalEnrollmentProof}=await import('./external-enrollment-proof.mjs');
  const keys=Array.from({length:3},()=>new Ed25519Keypair()),[owner,g1,g2]=keys.map(k=>k.toSuiAddress());
  const signer=disposableOwsSigner(keys),scope={origin:'http://127.0.0.1:8765',chainIdentifier:'disposable',packageId:'0x'+'8'.repeat(64)};
  try{
    const session=createLocalSuiEnrollment({...scope,owner,destination:new Ed25519Keypair().toSuiAddress(),guardians:[g1,g2],threshold:2,delayMs:1000n,amountMist:1000000n});
    const good=signer.proofResponse(owner,session.message(owner));
    assert.equal(await acceptExternalEnrollmentProof(session,scope,owner,signer.proofResponse(g1,session.message(owner))),false);
    assert.equal(await acceptExternalEnrollmentProof(session,{...scope,origin:'http://127.0.0.1:8888'},owner,good),false);
    assert.equal(await acceptExternalEnrollmentProof(session,scope,owner,good,()=>false),false);
    assert.equal(await acceptExternalEnrollmentProof(session,scope,owner,good),true);
    assert.equal(await acceptExternalEnrollmentProof(session,scope,owner,good),false);
    for(const actor of [g1,g2])assert.equal(await acceptExternalEnrollmentProof(session,scope,actor,signer.proofResponse(actor,session.message(actor))),true);
    assert(session.status().allKeysVerified);
  }finally{signer.dispose();}
});
