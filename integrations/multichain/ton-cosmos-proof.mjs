// Off-chain key possession adapters. No chain authorization or ledger state claim.
// TON Connect v2, standard Wallet V4 R2 default wallet ID, workchain 0 only.
// Cosmos ADR-036, native Cosmos Hub-style secp256k1 account, no EVM aliases.
import {Address,Cell,contractAddress,loadStateInit,domainSignVerify} from '@ton/core';
import {sha256_sync} from '@ton/crypto';
import {fromBech32,toBech32,toBase64} from '@cosmjs/encoding';
import {decodeSignature,pubkeyToAddress,makeSignDoc,serializeSignDoc} from '@cosmjs/amino';
import {Secp256k1,Secp256k1Signature,sha256} from '@cosmjs/crypto';

const walletV4R2CodeHash='feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0';
const defaultWalletId=698983191;
export function tonAddress(input){
  const a=Address.parse(input);
  if(a.workChain===0&&a.hash.some(Boolean))return a.toRawString();
}
export function cosmosAddress(input){
  const {prefix,data}=fromBech32(input,90);
  if(prefix==='cosmos'&&data.length===20&&data.some(Boolean)&&toBech32(prefix,data)===input)return input;
}
function canonicalBase64(input,max){
  if(typeof input!=='string'||input.length>max||!input.length)throw Error('Invalid encoded proof');
  const raw=Buffer.from(input,'base64');
  if(raw.toString('base64')!==input)throw Error('Noncanonical base64');
  return raw;
}

// Exact standard double-hash TON Connect v2 envelope. The payload already
// includes origin, chain, network, participant and entire canonical policy.
export function tonProofDigest(address,domain,timestamp,payload){
  const a=Address.parseRaw(address), host=Buffer.from(domain,'utf8');
  if(!Number.isSafeInteger(timestamp)||timestamp<0||host.length===0||host.length>253)throw Error('Invalid TON proof scope');
  const wc=Buffer.alloc(4),length=Buffer.alloc(4),ts=Buffer.alloc(8);
  wc.writeInt32BE(a.workChain);length.writeUInt32LE(host.length);ts.writeBigUInt64LE(BigInt(timestamp));
  const inner=sha256_sync(Buffer.concat([Buffer.from('ton-proof-item-v2/'),wc,a.hash,length,host,ts,Buffer.from(payload,'utf8')]));
  return sha256_sync(Buffer.concat([Buffer.from([255,255]),Buffer.from('ton-connect'),inner]));
}

export function verifyTonProof({address,origin,network,message,signature:response}){
  if(!['ton:-239','ton:-3'].includes(network)||response?.network!==network.slice(4))return false;
  const {proof,stateInit}=response;
  if(!proof||proof.payload!==message||proof.domain?.value!==new URL(origin).host||
     proof.domain.lengthBytes!==Buffer.byteLength(proof.domain.value,'utf8'))return false;
  const ts=proof.timestamp,now=Math.floor(Date.now()/1000);
  if(!Number.isSafeInteger(ts)||ts<now-300||ts>now+30)return false;
  const raw=canonicalBase64(stateInit,24000),cells=Cell.fromBoc(raw);
  if(cells.length!==1)return false;
  const slice=cells[0].beginParse(),init=loadStateInit(slice);
  if(slice.remainingBits||slice.remainingRefs||init.code?.hash().toString('hex')!==walletV4R2CodeHash||!init.data||
     !contractAddress(0,init).equals(Address.parseRaw(address)))return false;
  // Restrict to one default subwallet per Ed25519 key so aliases cannot
  // inflate the guardian count. Compare canonical StateInit layout.
  const data=init.data.beginParse();
  if(data.loadUint(32)!==0||data.loadUint(32)!==defaultWalletId)return false;
  const key=data.loadBuffer(32);
  if(data.loadBit()||data.remainingBits||data.remainingRefs||!key.some(Boolean))return false;
  // Reject additional StateInit features that could create an alias address
  // from the same signing key under a different initialization envelope.
  if(init.splitDepth!==undefined&&init.splitDepth!==null)return false;
  if(init.special||init.libraries?.size)return false;
  const signature=canonicalBase64(proof.signature,88);
  return signature.length===64&&domainSignVerify({data:tonProofDigest(address,proof.domain.value,ts,message),
    signature,publicKey:key,domain:{type:'empty'}});
}

export function cosmosProofSignDoc(address,bytes){
  return makeSignDoc([{type:'sign/MsgSignData',value:{signer:address,data:toBase64(bytes)}}],
    {gas:'0',amount:[]},'','',0,0);
}
export async function verifyCosmosProof(address,bytes,signature){
  if(signature?.pub_key?.type!=='tendermint/PubKeySecp256k1'||
    canonicalBase64(signature.pub_key.value,44).length!==33||
    canonicalBase64(signature.signature,88).length!==64)return false;
  const decoded=decodeSignature(signature);
  if(![2,3].includes(decoded.pubkey[0])||pubkeyToAddress(signature.pub_key,'cosmos')!==address)return false;
  return Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(decoded.signature),
    sha256(serializeSignDoc(cosmosProofSignDoc(address,bytes))),decoded.pubkey);
}
