import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectSecp256k1HdWallet} from '@cosmjs/proto-signing';
import {encodeSecp256k1Pubkey} from '@cosmjs/amino';
import {TxRaw,TxBody,AuthInfo} from 'cosmjs-types/cosmos/tx/v1beta1/tx.js';
import {MsgExecuteContract} from 'cosmjs-types/cosmwasm/wasm/v1/tx.js';
import {prepareCosmosDirectReview} from './direct-review.mjs';
const fee={gas:'1000000',amount:[{denom:'stake',amount:'1000000'}]};
async function setup(){
 const wallet=await DirectSecp256k1HdWallet.generate(12,{prefix:'cosmos'});
 const other=await DirectSecp256k1HdWallet.generate(12,{prefix:'cosmos'});
 const [{address:actor,pubkey:publicKey}]=await wallet.getAccounts();
 const [{address:contract,pubkey:otherKey}]=await other.getAccounts();
 let live={chainId:'ov-cosmos-policy-local-1',firstBlockId:'AB'.repeat(32),height:12,stateKey:'round1/quorum',
   account:{address:actor,pubkey:encodeSecp256k1Pubkey(publicKey),accountNumber:13,sequence:2},
   message:{typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:MsgExecuteContract.fromPartial({
      sender:actor,contract,msg:new TextEncoder().encode('{"recover":{"round":1}}'),funds:[]})}};
 const args={actor,publicKey,fee,read:async()=>live};
 return {wallet,other,actor,publicKey,otherKey,contract,args,set:patch=>live={...live,...patch},get:()=>live};
}
test('native CosmJS direct sign review yields exact single vault action TxRaw',async()=>{
 const f=await setup(),r=await prepareCosmosDirectReview(f.args);
 const doc=r.signDoc();
 assert.equal(doc.accountNumber,13n);
 const response=await f.wallet.signDirect(f.actor,doc);
 const raw=TxRaw.decode(await r.accept(response));
 assert.equal(raw.signatures.length,1);
 const body=TxBody.decode(raw.bodyBytes),auth=AuthInfo.decode(raw.authInfoBytes);
 assert.equal(body.messages.length,1);assert.equal(body.timeoutHeight,32n);
 const action=MsgExecuteContract.decode(body.messages[0].value);
 assert.equal(action.sender,f.actor);assert.equal(action.contract,f.contract);
 assert.deepEqual(JSON.parse(new TextDecoder().decode(action.msg)),{recover:{round:1}});
 assert.deepEqual(action.funds,[]);
 assert.equal(auth.signerInfos[0].sequence,2n);assert.deepEqual(auth.fee.amount,fee.amount);
 await assert.rejects(r.accept(response),/closed/);
});
test('rejects modified account, transaction, fee, chain, or wrong external signer',async()=>{
 const f=await setup(),r=await prepareCosmosDirectReview(f.args);
 await assert.rejects(prepareCosmosDirectReview({...f.args,publicKey:f.otherKey}),/control actor/);
 await assert.rejects(prepareCosmosDirectReview({...f.args,fee:{...fee,payer:f.contract}}),/self-funded/);
 const doc=r.signDoc(),response=await f.wallet.signDirect(f.actor,doc);
 for(const change of [{chainId:'wrong'},{accountNumber:14n},{bodyBytes:new Uint8Array([1])},{authInfoBytes:new Uint8Array([1])}]){
   await assert.rejects(r.accept({...response,signed:{...response.signed,...change}}),/changed/);
 }
 const wrong=await f.other.signDirect(f.contract,doc);
 await assert.rejects(r.accept(wrong),/signer/);
 await assert.rejects(r.accept({...response,signature:{...response.signature,signature:wrong.signature.signature}}),/signature/);
 const exposed=r.signDoc();exposed.bodyBytes[0]^=1;
 assert.notDeepEqual(exposed.bodyBytes,r.signDoc().bodyBytes);
 await r.accept(response);
});
test('rejects native sequence, round, genesis, expiry, changed key and cancelled reviews',async()=>{
 const f=await setup();
 const base=f.get();
 for(const patch of [{height:32},{firstBlockId:'CD'.repeat(32)},{stateKey:'round2'},{account:{...base.account,sequence:3}},
  {account:{...base.account,pubkey:encodeSecp256k1Pubkey(f.otherKey)}}]){
  f.set(base);
  const r=await prepareCosmosDirectReview(f.args);
  const signed=await f.wallet.signDirect(f.actor,r.signDoc());
  f.set(patch);
  await assert.rejects(r.accept(signed),/changed|mismatch/);
 }
 f.set({...base,account:{...base.account,pubkey:null}});
 const first=await prepareCosmosDirectReview(f.args); // funded account with no previous outgoing transaction
 await first.accept(await f.wallet.signDirect(f.actor,first.signDoc()));
 const r=await prepareCosmosDirectReview(f.args);
 const signed=await f.wallet.signDirect(f.actor,r.signDoc());
 r.cancel();
 await assert.rejects(r.accept(signed),/closed/);
});
