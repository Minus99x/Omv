import test from 'node:test';
import assert from 'node:assert/strict';
import * as CSL from '@emurgo/cardano-serialization-lib-nodejs';
import * as CMS from '@emurgo/cardano-message-signing-nodejs';
import {Signer,Witness} from 'bip322-js';
import {payments,script,Transaction} from 'bitcoinjs-lib';
import {ECPairFactory} from 'ecpair';
import * as ecc from '@bitcoinerlab/secp256k1';
import {requestProof} from './enrollment.mjs';
import {prepareEnrollment} from './policy-session.mjs';

const fixture={origin:'https://example.org',network:'mainnet',policyHash:'af'.repeat(32)};
function bitcoinKey(){
  const wallet=ECPairFactory(ecc).makeRandom();
  const pubkey=wallet.publicKey;
  const {address}=payments.p2wpkh({pubkey});
  return {address,sign:message=>Signer.sign(wallet.toWIF(),address,message)};
}
function cardanoKey(stake){
  const secret=CSL.PrivateKey.generate_ed25519();
  const publicKey=secret.to_public();
  const cred=CSL.Credential.from_keyhash(publicKey.hash());
  const base=stake=>CSL.BaseAddress.new(1,cred,stake).to_address().to_bech32();
  const address=stake?base(stake):CSL.EnterpriseAddress.new(1,cred).to_address().to_bech32();
  const int=n=>CMS.Int.new_i32(n);
  const label=n=>CMS.Label.new_int(int(n));
  const txt=s=>CMS.Label.new_text(s);
  const sign=(message,{signedAddress=address,hashed=false,alg=-8}={})=>{
    const header=CMS.HeaderMap.new();
    header.set_algorithm_id(label(alg));
    header.set_header(txt('address'),CMS.CBORValue.new_bytes(CSL.Address.from_bech32(signedAddress).to_bytes()));
    const unprotected=CMS.HeaderMap.new();
    unprotected.set_header(txt('hashed'),CMS.CBORValue.new_special(CMS.CBORSpecial.new_bool(hashed)));
    const builder=CMS.COSESign1Builder.new(CMS.Headers.new(CMS.ProtectedHeaderMap.new(header),unprotected),Buffer.from(message),false);
    if(hashed) builder.hash_payload();
    const signed=secret.sign(builder.make_data_to_sign().to_bytes()).to_bytes();
    const coseKey=CMS.COSEKey.new(label(1));
    coseKey.set_algorithm_id(label(-8));
    coseKey.set_header(label(-1),CMS.CBORValue.new_int(int(6)));
    coseKey.set_header(label(-2),CMS.CBORValue.new_bytes(publicKey.as_bytes()));
    return {key:Buffer.from(coseKey.to_bytes()).toString('hex'),signature:Buffer.from(builder.build(signed).to_bytes()).toString('hex')};
  };
  return {address,base,sign};
}
for(const [chain,create] of [['bitcoin',bitcoinKey],['cardano',cardanoKey]]){
  test(chain+' complete enrollment proof: owner and independent guardians, wrong keys, replay and policy alteration', async()=>{
    const [owner,a,b,dest]=Array.from({length:4},()=>create());
    const session=prepareEnrollment({...fixture,chain,owner:owner.address,destination:dest.address,guardians:[a.address,b.address],threshold:2,delayMs:1000n});
    const message=session.message(a.address);
    assert.equal(await session.submit(a.address,b.sign(message)),false);
    assert.equal(await session.submit(a.address,a.sign(message.replace(dest.address,owner.address))),false);
    for(const key of [owner,a,b]){
      const sig=key.sign(session.message(key.address));
      assert.deepEqual((await Promise.all([session.submit(key.address,sig),session.submit(key.address,sig)])).sort(),[false,true]);
    }
    assert.equal(session.status().allKeysVerified,true);
    const expected={chain,network:'mainnet',owner:owner.address,policyHash:session.policyHash};
    assert.throws(()=>session.takeForReview({...expected,network:'testnet'}));
    assert.equal(session.takeForReview(expected),session.policy);
    assert.throws(()=>session.takeForReview(expected));
    assert.throws(()=>requestProof({...fixture,chain,address:owner.address,network:'testnet'}));
  });
}
test('Bitcoin rejects changed sighash and malformed witness',async()=>{
  const btc=bitcoinKey();
  const proof=requestProof({...fixture,chain:'bitcoin',address:btc.address});
  const sig=btc.sign(proof.message);
  const witness=Witness.deserialize(sig);
  const decoded=script.signature.decode(witness[0]);
  witness[0]=script.signature.encode(decoded.signature,Transaction.SIGHASH_NONE);
  assert.equal(await proof.consume(Witness.serialize(witness)),false);
  assert.equal(await proof.consume(sig+'AA'),false);
  assert.equal(await proof.consume(sig),true);
});
test('Cardano requires exact protected address, payment key, raw payload and EdDSA',async()=>{
  const a=cardanoKey(),b=cardanoKey();
  const proof=requestProof({...fixture,chain:'cardano',address:a.address});
  for(const change of [{signedAddress:b.address},{hashed:true},{alg:-7}]){
    assert.equal(await proof.consume(a.sign(proof.message,change)),false);
  }
  const good=a.sign(proof.message);
  assert.equal(await proof.consume({...good,key:b.sign(proof.message).key}),false);
  assert.equal(await proof.consume(good),true);
});
test('Cardano different stake addresses cannot inflate guardian threshold',()=>{
  const a=cardanoKey(),owner=cardanoKey(),dest=cardanoKey();
  const stake=()=>CSL.Credential.from_keyhash(CSL.PrivateKey.generate_ed25519().to_public().hash());
  const aliases=[a.base(stake()),a.base(stake())];
  assert.notEqual(...aliases);
  assert.throws(()=>prepareEnrollment({...fixture,chain:'cardano',owner:owner.address,destination:dest.address,
    guardians:aliases,threshold:2,delayMs:1000n}),/distinct Cardano payment keys/i);
});
