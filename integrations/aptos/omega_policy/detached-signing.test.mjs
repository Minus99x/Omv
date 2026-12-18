import test from 'node:test';
import assert from 'node:assert/strict';
import {Account,RawTransaction,ChainId,EntryFunction,TransactionPayloadEntryFunction,SimpleTransaction,U64,
  AccountAddress,AuthenticationKey} from '@aptos-labs/ts-sdk';
import {prepareAptosSignatureReview} from './detached-signing.mjs';
const [guardian,rotated,outsider,owner,module]=Array.from({length:5},()=>Account.generate());
const address=a=>a.accountAddress.toStringLong();
const authKey=a=>AuthenticationKey.fromPublicKey({publicKey:a.publicKey}).derivedAddress().toStringLong();
function tx({sender=guardian,round=4n,chainId=4,sequence=7n,feePayer}={}){
  return new SimpleTransaction(new RawTransaction(sender.accountAddress,sequence,new TransactionPayloadEntryFunction(
    EntryFunction.build(address(module)+'::vault','approve',[],[owner.accountAddress,new U64(round)])),
    100000n,100n,2000n,new ChainId(chainId)),feePayer);
}
async function fixture(transaction=tx(),signer=guardian,opts={}){
  let state={scope:'exact-local-genesis/deployment',policyFingerprint:'vault-round-4',authenticationKey:authKey(signer),sequence:7n,ledgerSeconds:1000n};
  const request=await prepareAptosSignatureReview({transaction,actor:address(guardian),state,readState:async()=>state,maxFeeOctas:10000000n,...opts});
  return {request,change:patch=>{state={...state,...patch}}};
}
const response=(request,signer,transaction=tx())=>({transactionBcs:request.review.transactionBcs,
  authenticatorBcs:signer.signTransactionWithAuthenticator(transaction).bcsToHex().toString()});
test('real upstream Ed25519 authenticator binds exact BCS; rotated authentication key is distinct from account address',async()=>{
  for(const signer of [guardian,rotated]){
    const transaction=tx(),{request}=await fixture(transaction,signer);
    const payload=await request.accept(response(request,signer,transaction));
    assert.equal(payload.transaction.bcsToHex().toString(),request.review.transactionBcs);
    assert.equal(payload.senderAuthenticator.public_key.toString(),signer.publicKey.toString());
    await assert.rejects(request.accept(response(request,signer,transaction)),/consumed/);
  }
});
test('detached signing denies outsider, altered payload, changed bytes and noncanonical/trailing authenticator data',async()=>{
  let f=await fixture();await assert.rejects(f.request.accept(response(f.request,outsider)),/Wrong Aptos/);
  f=await fixture();await assert.rejects(f.request.accept(response(f.request,guardian,tx({round:5n}))),/Wrong Aptos/);
  f=await fixture();await assert.rejects(f.request.accept({...response(f.request,guardian),transactionBcs:tx({round:5n}).bcsToHex().toString()}),/changed transaction/);
  f=await fixture();const r=response(f.request,guardian);await assert.rejects(f.request.accept({...r,authenticatorBcs:r.authenticatorBcs+'00'}));
});
test('freshness before release rejects changed genesis, key, sequence, round or expiry and cancels consent',async()=>{
  for(const patch of [{scope:'other'},{authenticationKey:authKey(outsider)},{sequence:8n},{policyFingerprint:'vault-round-5'},{ledgerSeconds:2000n}]){
    const {request,change}=await fixture();change(patch);await assert.rejects(request.accept(response(request,guardian)),/Stale/);
  }
  const {request}=await fixture();request.cancel();await assert.rejects(request.accept(response(request,guardian)),/cancelled/);
});
test('rejects fee sponsorship, wrong sender or chain, sequence and excessive maximum fee',async()=>{
  await assert.rejects(fixture(tx({feePayer:outsider.accountAddress})),/single-sender/);
  await assert.rejects(fixture(tx({sender:outsider})),/Sender/);
  await assert.rejects(fixture(tx({chainId:1})),/Sender/);
  await assert.rejects(fixture(tx({sequence:8n})),/Sender/);
  await assert.rejects(fixture(tx(),guardian,{maxFeeOctas:9999999n}),/fee mismatch/);
});

import {createHash} from 'node:crypto';
import {openVerifiedAptosPolicy} from '../../multichain/aptos-policy.mjs';
test('shared deployment-bound application prepares native BCS and invalidates prior guardian consent on heartbeat',async()=>{
  // Transport fixture ONLY: all bytes and signatures come from the actual
  // pinned SDK. This does not claim the fixture is a local validator.
  const genesis='0x'+'12'.repeat(32),published='0x'+'34'.repeat(32),bytecode='0x010203';
  const moduleSha256=createHash('sha256').update(Buffer.from(bytecode.slice(2),'hex')).digest('hex');
  let round='4',sequence='7',auth=authKey(guardian);
  const scope={destination:address(outsider),guardians:[address(guardian),address(rotated)]};
  const aptos={config:{network:'local',fullnode:'http://127.0.0.1:8080/v1'},
    getLedgerInfo:async()=>({chain_id:4,ledger_version:'100',ledger_timestamp:'1000000000'}),
    getTransactionByVersion:async()=>({type:'genesis_transaction',hash:genesis}),
    getAccountModule:async()=>({bytecode}),
    getAccountResource:async()=>({packages:[{name:'OmegaVaultPolicy',upgrade_policy:{policy:2},modules:[{name:'vault'}]}]}),
    getTransactionByHash:async()=>({type:'user_transaction',hash:published,success:true,sender:address(module),
      changes:[{type:'write_module',address:address(module),data:{abi:{name:'vault'},bytecode}}]}),
    getAccountInfo:async()=>({authentication_key:auth,sequence_number:sequence}),
    view:async()=>[scope.destination,scope.guardians,'2','10','100',round,[],'1000000',false],
    transaction:{build:{simple:async({sender,data})=>{
      assert.equal(data.function,address(module)+'::vault::approve');
      assert.deepEqual(data.functionArguments,[address(owner),round]);
      return tx({round:BigInt(round),sequence:BigInt(sequence)});
    }}}
  };
  const verified=await openVerifiedAptosPolicy({aptos,moduleAddress:address(module),genesisHash:genesis,publishHash:published,moduleSha256});
  const request=await verified.review(address(guardian),{kind:'approve',owner:address(owner),maxFeeOctas:10000000n});
  assert.equal(request.review.transactionBcs,tx().bcsToHex().toString());
  assert.equal((await request.accept(response(request,guardian))).transaction.rawTransaction.sequence_number,7n);
  const stale=await verified.review(address(guardian),{kind:'approve',owner:address(owner),maxFeeOctas:10000000n});
  round='5';
  await assert.rejects(stale.accept(response(stale,guardian)),/Stale/);
  const newer=await verified.review(address(guardian),{kind:'approve',owner:address(owner),maxFeeOctas:10000000n});
  auth=authKey(rotated);
  await assert.rejects(newer.accept(response(newer,guardian,tx({round:5n}))),/Stale/);
  await assert.rejects(verified.review(address(guardian),{kind:'cancel',owner:address(owner),maxFeeOctas:10000000n}),/Owner required/);
});
