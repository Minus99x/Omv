// OmegaVault offline signing adapter for Polkadot AccountId32, v4 extrinsics.
// Uses caller-supplied, trusted runtime metadata and chain context. No live RPC.
import {TypeRegistry,Metadata} from '@polkadot/types';
import {decorateExtrinsics} from '@polkadot/types/metadata/decorate/extrinsics';
import {checkAddress,decodeAddress,encodeAddress,cryptoWaitReady,signatureVerify,blake2AsU8a} from '@polkadot/util-crypto';
import {hexToU8a} from '@polkadot/util';

const extensions = new Set(['CheckNonZeroSender','CheckSpecVersion','CheckTxVersion','CheckGenesis',
  'CheckMortality','CheckNonce','CheckWeight','ChargeTransactionPayment','PrevalidateAttests','CheckMetadataHash']);
const hash = v => typeof v==='string' && /^0x[0-9a-f]{64}$/.test(v) && !/^0x0+$/.test(v);
const u32 = v => Number.isInteger(v) && v>=0 && v<=0xffffffff;
export function polkadotAddress(value) {
  if(typeof value!=='string'||!checkAddress(value,0)[0]) return;
  const bytes=decodeAddress(value);
  if(bytes.length===32 && bytes.some(Boolean) && encodeAddress(bytes,0)===value) return value;
}
export async function verifyPolkadotProof(address,bytes,signature) {
  if(!polkadotAddress(address)||!(signature instanceof Uint8Array)||signature.length!==65||
      ![0,1].includes(signature[0])) return false;
  await cryptoWaitReady();
  const result=signatureVerify(bytes,signature,address);
  return result.isValid && !result.isWrapped &&
    result.crypto===(signature[0]===0?'ed25519':'sr25519');
}
// Only the explicitly supported v4 runtime extension set is handled.
// An immortal extrinsic uses the supplied genesis hash and native account nonce.
// A fresh trusted runtime context and signed nonce are required before submission;
// this function never contacts or asserts the existence of a live network.
export function preparePolkadotTransfer({metadata,genesisHash,specVersion,transactionVersion,sender,destination,amount,nonce}) {
  if(!polkadotAddress(sender)||!polkadotAddress(destination)||sender===destination||
      !hash(genesisHash)||!u32(specVersion)||!u32(transactionVersion)||!u32(nonce)||
      typeof amount!=='bigint'||amount<=0n||amount>=2n**128n)
    throw Error('Invalid Polkadot transfer context');
  const registry=new TypeRegistry(), m=new Metadata(registry,metadata);
  if(m.version!==15||!m.asLatest.extrinsic.versions.includes(4))
    throw Error('Unsupported runtime metadata version');
  const names=m.asLatest.extrinsic.transactionExtensions.map(ext=>ext.identifier.toString());
  if(names.some(name=>!extensions.has(name))) throw Error('Unsupported signed extension');
  registry.setMetadata(m);
  for(const name of ['CheckGenesis','CheckNonce','CheckSpecVersion','CheckTxVersion','CheckMortality','ChargeTransactionPayment'])
    if(!registry.signedExtensions.includes(name)) throw Error('Required signed extension absent');
  const api=decorateExtrinsics(registry,m.asLatest,m.version);
  const call=api.balances?.transferKeepAlive?.(destination,amount);
  if(!call) throw Error('Unsupported transfer call');
  const payloadFields={method:call.toHex(),genesisHash,blockHash:genesisHash,nonce,era:0,tip:0,
    specVersion,transactionVersion,mode:0,metadataHash:null};
  const payload=registry.createType('ExtrinsicPayload',payloadFields,{version:4});
  const encoded=payload.toU8a({method:true});
  const signingBytes=encoded.length>256?blake2AsU8a(encoded):encoded;
  return Object.freeze({
    sender,destination,amount,genesisHash,nonce,
    payload:()=>new Uint8Array(signingBytes),
    async assemble(signature) {
      if(!await verifyPolkadotProof(sender,signingBytes,signature)) throw Error('Invalid native signature');
      const extrinsic=registry.createType('Extrinsic',call,{version:4});
      extrinsic.addSignature(sender,signature,payloadFields);
      return extrinsic.toHex();
    }
  });
}
