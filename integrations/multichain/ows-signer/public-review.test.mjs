import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {DirectSecp256k1Wallet} from '@cosmjs/proto-signing';
import {encodeSecp256k1Pubkey} from '@cosmjs/amino';
import {TxRaw,TxBody,AuthInfo} from 'cosmjs-types/cosmos/tx/v1beta1/tx.js';
import {MsgExecuteContract} from 'cosmjs-types/cosmwasm/wasm/v1/tx.js';
import {prepareCosmosDirectReview} from '../../cosmos/direct-review.mjs';
import {disposableOws} from './disposable.mjs';
import {cosmosOwsRequest,acceptCosmosOws} from './public-review.mjs';

test('OWS signs exact Cosmos DIRECT vault action; SDK denies wrong signer, altered document, stale state and replay',async()=>{
  const ows=disposableOws();
  try{
    async function account(){
      const secret=randomBytes(32);
      try {
        const wallet=await DirectSecp256k1Wallet.fromKey(secret,'cosmos'),[actor]=await wallet.getAccounts();
        ows.add('cosmos',secret,actor.address);return actor;
      }finally{secret.fill(0);}
    }
    const [actor,other]=await Promise.all([account(),account()]);
    let live={chainId:'ov-cosmos-policy-local-1',firstBlockId:'AB'.repeat(32),height:20,stateKey:'round1/quorum',
      account:{address:actor.address,pubkey:encodeSecp256k1Pubkey(actor.pubkey),accountNumber:13,sequence:4},
      message:{typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:MsgExecuteContract.fromPartial({
        sender:actor.address,contract:other.address,msg:new TextEncoder().encode('{"recover":{"round":1}}'),funds:[]})}};
    const args={actor:actor.address,publicKey:actor.pubkey,fee:{gas:'1000000',amount:[{denom:'stake',amount:'1000'}]},read:async()=>live};
    const review=await prepareCosmosDirectReview(args),request=cosmosOwsRequest(review);
    const raw=ows.sign(actor.address,request),wrong=ows.sign(other.address,request);
    await assert.rejects(acceptCosmosOws(review,actor.pubkey,request,wrong),/native signature/);
    await assert.rejects(acceptCosmosOws(review,other.pubkey,request,raw),/Wrong wallet signer/);
    await assert.rejects(acceptCosmosOws(review,actor.pubkey,{...request,unsignedHex:'00'},raw),/review changed/);
    await assert.rejects(acceptCosmosOws(review,actor.pubkey,request,raw.slice(0,-2)+'ff'),/recovery ID/);
    const original=live;live={...live,stateKey:'round2'};
    await assert.rejects(acceptCosmosOws(review,actor.pubkey,request,raw),/state or review expiry changed/);
    live=original;
    const tx=TxRaw.decode(await acceptCosmosOws(review,actor.pubkey,request,raw));
    assert.equal(tx.signatures.length,1);assert.equal(tx.signatures[0].length,64);
    const body=TxBody.decode(tx.bodyBytes),auth=AuthInfo.decode(tx.authInfoBytes);
    assert.equal(body.timeoutHeight,40n);assert.equal(auth.signerInfos[0].sequence,4n);
    const action=MsgExecuteContract.decode(body.messages[0].value);
    assert.equal(action.sender,actor.address);assert.equal(action.contract,other.address);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(action.msg)),{recover:{round:1}});
    await assert.rejects(acceptCosmosOws(review,actor.pubkey,request,raw),/closed/);
  }finally{ows.dispose();}
});
