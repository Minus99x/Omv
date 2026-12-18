import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Address,Asset,Contract,Keypair,Networks,SorobanDataBuilder,TransactionBuilder,buildAuthorizationEntryPreimage,hash,nativeToScVal,scValToNative,xdr} from '@stellar/stellar-sdk';
import {policyClient} from './client.mjs';
import {authorizeReviewedPolicy,assembleReviewedPolicyTransaction,buildPolicySimulationTransaction} from './authorization.mjs';
const keys=Array.from({length:5},()=>Keypair.random()),[owner,g1,g2,rescue,other]=keys.map(k=>k.publicKey());
const contractId=Address.contract(Buffer.alloc(32,1)).toString(),otherContract=Address.contract(Buffer.alloc(32,2)).toString();
const scope={destination:rescue,guardians:[g1,g2],threshold:2,delaySeconds:10n,principalStroops:1000000n};
const networkPassphrase=Networks.STANDALONE,policy=policyClient(contractId);
const invocation=(op,subInvocations=[])=>new xdr.SorobanAuthorizedInvocation({
 function:xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(op.body.invokeHostFunctionOp.hostFunction.invokeContract),subInvocations
});
const native=new Contract(Asset.native().contractId(networkPassphrase));
const child=(destination=contractId,amount=scope.principalStroops)=>invocation(native.call('transfer',
 Address.fromString(owner).toScVal(),Address.fromString(destination).toScVal(),nativeToScVal(amount,{type:'i128'})));
const entry=(actor,rootInvocation,nonce=123n)=>new xdr.SorobanAuthorizationEntry({
 credentials:xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
  address:Address.fromString(actor).toScAddress(),nonce:xdr.Int64(nonce),signatureExpirationLedger:0,signature:xdr.ScVal.scvVoid()
 })),rootInvocation
});
const prefs={contractId,networkPassphrase,latestLedger:100,expirationLedger:120,scope,round:2n};
const sign=k=>async(_preimage,payload)=>k.sign(payload);
const envelope=(kind,actor,simulatedAuth,signer,overrides={})=>authorizeReviewedPolicy({...prefs,kind,actor,simulatedAuth,sign:signer,...overrides});
const signatureCheck=(op,actor)=>{
 const [auth]=op.body.invokeHostFunctionOp.auth;
 const c=auth.credentials.address,[sig]=scValToNative(c.signature);
 assert.equal(c.signatureExpirationLedger,120);
 assert.deepEqual(Buffer.from(sig.public_key),Buffer.from(Keypair.fromPublicKey(actor).rawPublicKey()));
 const p=hash(buildAuthorizationEntryPreimage(auth,120,networkPassphrase).toXdr());
 assert(Keypair.fromPublicKey(actor).verify(p,sig.signature));
 assert(!Keypair.fromPublicKey(actor).verify(hash(buildAuthorizationEntryPreimage(auth,120,Networks.TESTNET).toXdr()),sig.signature));
 assert(!Keypair.fromPublicKey(actor).verify(hash(buildAuthorizationEntryPreimage(auth,121,networkPassphrase).toXdr()),sig.signature));
 return auth;
};
test('exact native enrollment and SAC transfer authorization with classic wallet signature',async()=>{
 const root=invocation(policy.enrollment(owner,scope),[child()]);
 const original=entry(owner,root);
 const op=await envelope('enroll',owner,[original],sign(keys[0]));
 const signed=signatureCheck(op,owner);
 assert.deepEqual(signed.rootInvocation.toXdr(),root.toXdr());
 assert.equal(original.credentials.address.signatureExpirationLedger,0);
});
test('each lifecycle action binds actor, exact method and round in signed XDR',async()=>{
 for(const [kind,actor,i] of [['heartbeat',owner,0],['approve',g1,1],['recover',g2,2],['cancel',owner,0]]){
  const root=invocation(policy.action(actor,{kind,round:2n}));
  const signed=signatureCheck(await envelope(kind,actor,[entry(actor,root)],sign(keys[i])),actor);
  assert.deepEqual(signed.rootInvocation.toXdr(),root.toXdr());
  const altered=entry(actor,invocation(policy.action(actor,{kind,round:3n})));
  const [sig]=scValToNative(signed.credentials.address.signature);
  assert(!Keypair.fromPublicKey(actor).verify(hash(buildAuthorizationEntryPreimage(altered,120,networkPassphrase).toXdr()),sig.signature));
 }
});
test('unexpected root, extra token child, amount and destination denied before wallet prompt',async()=>{
 let calls=0;const signer=async(...args)=>{calls++;return sign(keys[0])(...args)};
 for(const children of [[],[child(otherContract)],[child(contractId,2n)],[child(),child()]]){
  await assert.rejects(envelope('enroll',owner,[entry(owner,invocation(policy.enrollment(owner,scope),children))],signer),/differs/);
 }
 const altered=invocation(policyClient(otherContract).action(owner,{kind:'heartbeat',round:2n}));
 await assert.rejects(envelope('heartbeat',owner,[entry(owner,altered)],signer),/differs/);
 assert.equal(calls,0);
});
test('wrong actor, source credentials, extra entries, wrong round, network and expiry denied',async()=>{
 const root=invocation(policy.action(g1,{kind:'approve',round:2n}));
 const e=entry(g1,root);
 const src=new xdr.SorobanAuthorizationEntry({rootInvocation:root,credentials:xdr.SorobanCredentials.sorobanCredentialsSourceAccount()});
 const s=sign(keys[1]);
 await assert.rejects(envelope('approve',g1,[entry(other,root)],s),/actor/);
 await assert.rejects(envelope('approve',g1,[src],s),/credentials/);
 await assert.rejects(envelope('approve',g1,[e,e],s),/exactly one/);
 await assert.rejects(envelope('approve',g1,[e],s,{round:3n}),/differs/);
 await assert.rejects(envelope('approve',g1,[e],s,{networkPassphrase:Networks.PUBLIC}),/disposable/);
 await assert.rejects(envelope('approve',g1,[e],s,{expirationLedger:100}),/expiration/);
 await assert.rejects(envelope('approve',g1,[e],s,{expirationLedger:201}),/expiration/);
 await assert.rejects(envelope('approve',g1,[e],sign(keys[4])),/signature/);
});

test('upstream Soroban assembly produces bounded fee-payer envelope, then separate native signature',async()=>{
 const root=invocation(policy.action(g1,{kind:'approve',round:2n}));
 const opts={...prefs,kind:'approve',actor:g1,feePayer:other,sequence:'13',baseFee:'100',maximumFee:1000n,sign:sign(keys[1])};
 const raw=buildPolicySimulationTransaction(opts);
 assert.equal(raw.sequence,'14');assert.equal(raw.operations[0].auth.length,0);
 const simulation={_parsed:true,latestLedger:100,minResourceFee:'500',transactionData:new SorobanDataBuilder().setResourceFee(500),
  result:{auth:[entry(g1,root)],retval:xdr.ScVal.scvVoid()}};
 const tx=await assembleReviewedPolicyTransaction({...opts,simulation});
 assert.equal(tx.fee,'600');assert.equal(tx.source,other);assert.equal(tx.sequence,'14');
 assert.equal(tx.ledgerBounds.maxLedger,120);assert.equal(tx.signatures.length,0);
 tx.sign(keys[4]);
 const decoded=TransactionBuilder.fromXDR(tx.toXDR(),networkPassphrase);
 assert.equal(decoded.signatures.length,1);
 assert(keys[4].verify(decoded.hash(),decoded.signatures[0].signature));
 const authored=decoded.operations[0].auth[0];
 assert.deepEqual(authored.rootInvocation.toXdr(),root.toXdr());
 await assert.rejects(assembleReviewedPolicyTransaction({...opts,simulation,maximumFee:599n}),/fee/);
 await assert.rejects(assembleReviewedPolicyTransaction({...opts,simulation:{...simulation,minResourceFee:'499'}}),/fee mismatch/);
 await assert.rejects(assembleReviewedPolicyTransaction({...opts,simulation:{...simulation,latestLedger:99}}),/fresh/);
});
