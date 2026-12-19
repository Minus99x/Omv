import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {TronWeb,utils} from 'tronweb';
import {disposableOws} from '../ows-signer/disposable.mjs';
import {prepareTronDetachedReview} from './detached-review.mjs';

test('native TRON OWS signatures commit exact policy calldata, actor, ledger, permission and expiration',async()=>{
  const ows=disposableOws();
  try{
    function account(){
      const secret=randomBytes(32);
      try{const address=TronWeb.address.fromPrivateKey(secret.toString('hex'));ows.add('tron',secret,address);return address;}
      finally{secret.fill(0);}
    }
    const actor=account(),outsider=account(),vault=account(),genesisId='a'.repeat(64),epoch=2n;
    const encode=raw_data=>{
      const tx={visible:false,raw_data},pb=utils.transaction.txJsonToPb(tx);
      return {...tx,txID:utils.transaction.txPbToTxID(pb).replace(/^0x/,''),raw_data_hex:utils.transaction.txPbToRawDataHex(pb)};
    };
    const data=TronWeb.sha3('recover(uint256)').slice(2,10)+epoch.toString(16).padStart(64,'0'),time=1700000000000;
    const transaction=encode({contract:[{type:'TriggerSmartContract',parameter:{type_url:'type.googleapis.com/protocol.TriggerSmartContract',
      value:{owner_address:TronWeb.address.toHex(actor),contract_address:TronWeb.address.toHex(vault),data}}}],
      ref_block_bytes:'1234',ref_block_hash:'1234567890123456',fee_limit:500000000,expiration:time+60000,timestamp:time});
    const initial={genesisId,stateKey:'epoch2/quorum',timestamp:time,account:{address:TronWeb.address.toHex(actor),
      owner_permission:{id:0,type:0,threshold:1,keys:[{address:TronWeb.address.toHex(actor),weight:1}]}}};
    let live=initial;
    const args={actor,vault,kind:'recover',epoch,transaction,genesisId,read:async()=>live};
    const review=await prepareTronDetachedReview(args),request=review.request;
    const signature=ows.sign(actor,request),wrong=ows.sign(outsider,request);
    await assert.rejects(review.accept(request,wrong),/Wrong native signer/);
    await assert.rejects(review.accept({...request,unsignedHex:'00'},signature),/review changed/);
    for(const patch of [{stateKey:'epoch3'},{genesisId:'b'.repeat(64)},{timestamp:time+60000},
      {account:{...initial.account,owner_permission:{...initial.account.owner_permission,threshold:2}}}]){
      live={...initial,...patch};await assert.rejects(review.accept(request,signature),/changed|permission/);
    }
    live=initial;
    const altered=structuredClone(transaction.raw_data);altered.contract[0].parameter.value.data=TronWeb.sha3('cancel()').slice(2,10);
    await assert.rejects(prepareTronDetachedReview({...args,transaction:encode(altered)}),/differs/);
    altered.contract[0].parameter.value.data=data;altered.contract[0].Permission_id=2;
    await assert.rejects(prepareTronDetachedReview({...args,transaction:encode(altered)}),/differs/);
    const canceled=await prepareTronDetachedReview(args);canceled.cancel();await assert.rejects(canceled.accept(request,signature),/closed/);
    const signed=await review.accept(request,signature);
    assert.equal(signed.txID,transaction.txID);assert.deepEqual(signed.raw_data,transaction.raw_data);
    assert.equal(utils.crypto.ecRecover(signed.txID,signed.signature[0]).toLowerCase(),TronWeb.address.toHex(actor).toLowerCase());
    await assert.rejects(review.accept(request,signature),/closed/);
  }finally{ows.dispose();}
});
