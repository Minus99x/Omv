import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {tonWalletRequest} from './native-ton/wallet.mjs';
import {Address,Cell,beginCell,storeStateInit} from '@ton/core';
import {keyPairFromSeed,sign} from '@ton/crypto';
import {Secp256k1HdWallet} from '@cosmjs/amino';
import {prepareEnrollment} from './policy-session.mjs';
import {checkDestinations} from './destinations.mjs';
import {cosmosProofSignDoc,tonProofDigest} from './ton-cosmos-proof.mjs';

const origin='https://omega.example.invalid',domain=new URL(origin).host;
const tonAccount=(key=keyPairFromSeed(randomBytes(32)),walletId)=>{
  const init=tonWalletRequest({op:'init',publicKey:key.publicKey.toString('hex'),...(walletId===undefined?{}:{walletId})});
  const w={address:Address.parseRaw(init.address),init:{code:Cell.fromBoc(Buffer.from(init.code,'base64'))[0],data:Cell.fromBoc(Buffer.from(init.data,'base64'))[0]}};
  return {key,w,address:w.address.toRawString(),stateInit:beginCell().store(storeStateInit(w.init)).endCell().toBoc().toString('base64')};
};
const sha=b=>createHash('sha256').update(b).digest();
function tonProof(account,payload,{timestamp=Math.floor(Date.now()/1000),host=domain,network='-3'}={}){
  // Independent byte layout from TON Connect v2 spec, using Node SHA256.
  const {w,key,stateInit}=account;
  const wc=Buffer.alloc(4),len=Buffer.alloc(4),ts=Buffer.alloc(8);
  wc.writeInt32BE(w.address.workChain);len.writeUInt32LE(Buffer.byteLength(host));ts.writeBigUInt64LE(BigInt(timestamp));
  const msg=Buffer.concat([Buffer.from('ton-proof-item-v2/'),wc,w.address.hash,len,Buffer.from(host),ts,Buffer.from(payload)]);
  const digest=sha(Buffer.concat([Buffer.from('ffff','hex'),Buffer.from('ton-connect'),sha(msg)]));
  assert.deepEqual(tonProofDigest(account.address,host,timestamp,payload),digest);
  return {network,stateInit,proof:{timestamp,domain:{value:host,lengthBytes:Buffer.byteLength(host)},payload,signature:sign(digest,key.secretKey).toString('base64')}};
}
function input(chain,network,owner,destination,guardians){
  return {origin,chain,network,owner:owner.address,destination:destination.address,guardians:guardians.map(a=>a.address),threshold:2,delayMs:90000n};
}

test('TON Connect v2 scoped default V4 proof: exact state-init, domain, challenge, network and one-time consumption',async()=>{
  const [owner,target,g1,g2]=Array.from({length:4},()=>tonAccount());
  const policy=input('ton','ton:-3',owner,target,[g1,g2]);
  const session=prepareEnrollment(policy),other=prepareEnrollment({...policy,network:'ton:-239'});
  const challenge=session.message(owner.address),good=tonProof(owner,challenge);
  assert.equal(checkDestinations([{chain:'ton',address:owner.w.address.toString({testOnly:true})}])[0].canonical,owner.address);
  for(const invalid of [tonProof(g1,challenge),tonProof(owner,other.message(owner.address),{network:'-239'}),
    tonProof(owner,challenge,{host:'other.example.invalid'}),tonProof(owner,challenge,{timestamp:1}),
    {...good,stateInit:g1.stateInit},{...good,network:'-239'},
    {...good,proof:{...good.proof,domain:{...good.proof.domain,lengthBytes:0}}}]){
    assert.equal(await session.submit(owner.address,invalid),false);
  }
  for(const a of [owner,g1,g2]){
    const signature=tonProof(a,session.message(a.address));
    assert.equal(await session.submit(a.address,signature),true);
    assert.equal(await session.submit(a.address,signature),false);
  }
  assert.equal(session.status().allKeysVerified,true);
  assert.equal(session.takeForReview({policyHash:session.policyHash,chain:'ton',network:policy.network,owner:owner.address}).destination,target.address);
  const alias=tonAccount(owner.key,698983192);
  const aliasSession=prepareEnrollment(input('ton','ton:-3',alias,target,[g1,g2]));
  assert.equal(await aliasSession.submit(alias.address,tonProof(alias,aliasSession.message(alias.address))),false);
});
async function cosmosAccount(){
  const wallet=await Secp256k1HdWallet.generate(24,{prefix:'cosmos'});
  return {wallet,address:(await wallet.getAccounts())[0].address};
}
async function cosmosSign(a,message,change={}){
  const doc={...cosmosProofSignDoc(a.address,Buffer.from(message)),...change};
  return (await a.wallet.signAmino(a.address,doc)).signature;
}
test('Cosmos ADR-036 scoped signer proof and guardian enrollment use actual Amino SDK signatures',async()=>{
  const [owner,target,g1,g2]=await Promise.all(Array.from({length:4},cosmosAccount));
  const policy=input('cosmos','cosmoshub-local-1',owner,target,[g1,g2]);
  const session=prepareEnrollment(policy),other=prepareEnrollment({...policy,delayMs:policy.delayMs+1n});
  const badNetwork=prepareEnrollment({...policy,network:'cosmoshub-local-2'});
  const message=session.message(owner.address);
  for(const bad of [await cosmosSign(g1,message),await cosmosSign(owner,other.message(owner.address)),
    await cosmosSign(owner,badNetwork.message(owner.address)),await cosmosSign(owner,message,{chain_id:'cosmoshub-local-1'}),
    await cosmosSign(owner,message,{fee:{amount:[{denom:'uatom',amount:'100'}],gas:'100'}})]){
    assert.equal(await session.submit(owner.address,bad),false);
  }
  for(const a of [owner,g1,g2]){
    const sig=await cosmosSign(a,session.message(a.address));
    assert.equal(await session.submit(a.address,sig),true);
    assert.equal(await session.submit(a.address,sig),false);
  }
  assert.equal(session.status().allKeysVerified,true);
  assert.equal(session.takeForReview({policyHash:session.policyHash,chain:'cosmos',network:policy.network,owner:owner.address}).destination,target.address);
  assert.equal(checkDestinations([{chain:'cosmos',address:owner.address.toUpperCase()}])[0].error,'invalid-format');
});
