import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {Account,SignedTransaction,Deserializer,AccountAddress} from '@aptos-labs/ts-sdk';
import {Keyring} from '@polkadot/keyring';
import {cryptoWaitReady,encodeAddress} from '@polkadot/util-crypto';
import {compactStripLength,hexToU8a} from '@polkadot/util';
import {TypeRegistry,Metadata} from '@polkadot/types';
import metadataHex from '@polkadot/types-support/metadata/v15/polkadot-hex';
import version from '@polkadot/types-support/metadata/v15/polkadot-ver';
import v16 from '@polkadot/types-support/metadata/static-polkadot';
import {prepareEnrollment} from './policy-session.mjs';
import {checkDestinations} from './destinations.mjs';
import {prepareAptosTransfer} from './aptos-native.mjs';
import {preparePolkadotTransfer} from './substrate-native.mjs';

const origin='https://example.invalid';
const delayMs=1000n;
const policyInput=(chain,network,owner,destination,guardians)=>({origin,chain,network,owner,destination,guardians,threshold:2,delayMs});
const aptosAccount=()=>Account.generate();
const aptosAddr=k=>k.accountAddress.toStringLong();
const aptosSign=(key,bytes)=>({publicKey:key.publicKey.toUint8Array(),signature:key.sign(bytes).toUint8Array()});

test('Aptos unrotated keys verify scoped enrollment once; wrong key, modified policy and network rejected',async()=>{
  const [owner,dest,g1,g2]=Array.from({length:4},aptosAccount);
  const args=policyInput('aptos','chain:4',aptosAddr(owner),aptosAddr(dest),[aptosAddr(g1),aptosAddr(g2)]);
  const session=prepareEnrollment(args), other=prepareEnrollment({...args,network:'chain:1'});
  assert.equal(await session.submit(args.owner,aptosSign(g1,Buffer.from(session.message(args.owner)))),false);
  assert.equal(await session.submit(args.owner,aptosSign(owner,Buffer.from(other.message(args.owner)))),false);
  for(const key of [owner,g1,g2]){
    const address=aptosAddr(key), proof=aptosSign(key,Buffer.from(session.message(address)));
    assert.equal(await session.submit(address,proof),true);assert.equal(await session.submit(address,proof),false);
  }
  assert.equal(session.status().allKeysVerified,true);
  assert.equal(session.takeForReview({policyHash:session.policyHash,chain:args.chain,network:args.network,owner:args.owner}).destination,args.destination);
  assert.equal(session.status().active,false);
});
test('Aptos native BCS transfer binds recipient, amount, sender, sequence and chain ID',()=>{
  const [owner,receiver,other]=Array.from({length:3},aptosAccount);
  const args={sender:aptosAddr(owner),destination:aptosAddr(receiver),amount:123456n,
    sequence:7n,chainId:4,maxGas:1000n,gasPrice:100n,expirationSecs:2000000000n};
  const tx=prepareAptosTransfer(args), proof=aptosSign(owner,tx.payload());
  const bytes=tx.assemble(proof);
  const deserializer=new Deserializer(bytes), decoded=SignedTransaction.deserialize(deserializer);deserializer.assertFinished();
  const raw=decoded.raw_txn, entry=raw.payload.entryFunction;
  assert.equal(raw.sender.toStringLong(),args.sender);assert.equal(raw.sequence_number,args.sequence);
  assert.equal(raw.chain_id.chainId,4);assert.equal(entry.function_name.identifier,'transfer');
  const reader=new Deserializer(entry.args[0].bcsToBytes());
  const destination=AccountAddress.deserialize(reader).toStringLong();
  assert.equal(destination,args.destination);
  const value=entry.args[1].bcsToBytes();
  assert.equal(new Deserializer(value).deserializeU64(),args.amount);
  for(const changed of [{destination:aptosAddr(other)},{amount:args.amount+1n},{sequence:8n},{chainId:1}]){
    assert.throws(()=>prepareAptosTransfer({...args,...changed}).assemble(proof),/signature/);
  }
  assert.throws(()=>tx.assemble(aptosSign(other,tx.payload())),/signature/);
});
const metadata=compactStripLength(hexToU8a(metadataHex).subarray(1))[1];
const polkadotGenesis='0x'+'11'.repeat(32); // synthetic offline context, not a live chain
await cryptoWaitReady();
const ring=new Keyring({type:'sr25519',ss58Format:0});
const subAccount=()=>ring.addFromSeed(randomBytes(32));
const subSign=(key,bytes)=>key.sign(bytes,{withType:true});

test('Polkadot native sr25519 ownership uses canonical prefix, exact policy and distinct keys',async()=>{
  const [owner,dest,g1,g2]=Array.from({length:4},subAccount);
  const args=policyInput('polkadot','genesis:'+polkadotGenesis,owner.address,dest.address,[g1.address,g2.address]);
  const session=prepareEnrollment(args), other=prepareEnrollment({...args,delayMs:delayMs+1n});
  assert.equal(checkDestinations([{chain:'polkadot',address:encodeAddress(owner.publicKey,2)}])[0].error,'invalid-format');
  assert.equal(await session.submit(args.owner,subSign(g1,Buffer.from(session.message(args.owner)))),false);
  assert.equal(await session.submit(args.owner,subSign(owner,Buffer.from(other.message(args.owner)))),false);
  for(const key of [owner,g1,g2]){
    const proof=subSign(key,Buffer.from(session.message(key.address)));
    assert.equal(await session.submit(key.address,proof),true);assert.equal(await session.submit(key.address,proof),false);
  }
  assert.equal(session.status().allKeysVerified,true);
  assert.equal(session.takeForReview({policyHash:session.policyHash,chain:args.chain,network:args.network,owner:args.owner}).destination,args.destination);
});
test('Polkadot SCALE v4 transfer uses upstream runtime metadata and native signature, rejecting altered context',async()=>{
  const [owner,dest,other]=Array.from({length:3},subAccount);
  const args={metadata,genesisHash:polkadotGenesis,specVersion:version.specVersion,transactionVersion:version.transactionVersion,
    sender:owner.address,destination:dest.address,amount:123456789n,nonce:7};
  const tx=preparePolkadotTransfer(args), signature=subSign(owner,tx.payload());
  const signed=await tx.assemble(signature);
  const registry=new TypeRegistry();registry.setMetadata(new Metadata(registry,metadata));
  const decoded=registry.createType('Extrinsic',signed);
  assert.equal(decoded.isSigned,true); assert.equal(decoded.method.section,'balances');assert.equal(decoded.method.method,'transferKeepAlive');
  assert.equal(encodeAddress(decoded.method.args[0].toU8a().subarray(1),0),dest.address);
  assert.equal(decoded.method.args[1].toBigInt(),args.amount);assert.equal(decoded.nonce.toNumber(),7);
  assert.equal(encodeAddress(decoded.signer.toU8a().subarray(1),0),owner.address);
  assert.deepEqual(decoded.signature.toU8a(),signature.subarray(1));
  for(const change of [{destination:other.address},{nonce:8},{amount:args.amount+1n},{genesisHash:'0x'+'22'.repeat(32)},{specVersion:args.specVersion+1}]){
    await assert.rejects(preparePolkadotTransfer({...args,...change}).assemble(signature),/signature/);
  }
  await assert.rejects(tx.assemble(subSign(other,tx.payload())),/signature/);
  assert.throws(()=>preparePolkadotTransfer({...args,metadata:v16}),/Unsupported runtime/);
});
