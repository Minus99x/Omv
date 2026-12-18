// Verify enrollment key proofs only. No UTXOs, transaction broadcast or private keys.
// Cardano CIP-30 signData / CIP-8 COSE; Bitcoin BIP-322 simple P2WPKH.
import * as CSL from '@emurgo/cardano-serialization-lib-nodejs';
import * as CMS from '@emurgo/cardano-message-signing-nodejs';
import {Address as BitcoinAddress,BIP137,Verifier,Witness} from 'bip322-js';
import {script,Transaction} from 'bitcoinjs-lib';

export function cardanoPaymentKey(address){
  const parsed=CSL.Address.from_bech32(address);
  const credential=parsed.payment_cred();
  const hash=credential?.to_keyhash();
  try {return hash?.to_hex();}
  finally {hash?.free();credential?.free();parsed.free();}
}

export function supportsUtxoProof(chain,network,address){
  if(network!=='mainnet') return false; // current canonical format validators are mainnet only
  if(chain==='bitcoin') return BitcoinAddress.isP2WPKH(address);
  if(chain==='cardano') return !!cardanoPaymentKey(address);
  return false;
}

export function verifyBitcoinProof(address,message,signature){
  if(!BitcoinAddress.isP2WPKH(address)||typeof signature!=='string'||signature.length>256||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)||
    Buffer.from(signature,'base64').toString('base64')!==signature||
    BIP137.isBIP137Signature(signature)) return false;
  const witness=Witness.deserialize(signature);
  if(!BitcoinAddress.isP2WPKHWitness(witness)||Witness.serialize(witness)!==signature||
    witness.length!==2||witness[1].length!==33||
    script.signature.decode(witness[0]).hashType!==Transaction.SIGHASH_ALL) return false;
  return Verifier.verifySignature(address,message,signature,true);
}

function decodeHex(input,max){
  if(typeof input!=='string'||input.length>max||! /^(?:[0-9a-f]{2})+$/i.test(input))
    throw Error('Invalid COSE hex');
  return Buffer.from(input,'hex');
}
export function verifyCardanoProof(address,message,response){
  const handles=[];
  const own=value=>{if(value?.free) handles.push(value);return value;};
  const label=n=>own(CMS.Label.new_int(own(CMS.Int.new_i32(n))));
  const textLabel=s=>own(CMS.Label.new_text(s));
  const labelNumber=l=>own(own(l)?.as_int())?.as_i32();
  const valueNumber=v=>own(own(v)?.as_int())?.as_i32();
  try{
    const {key,signature}=response;
    const coseKey=own(CMS.COSEKey.from_bytes(decodeHex(key,1024)));
    const sign=own(CMS.COSESign1.from_bytes(decodeHex(signature,32768)));
    // COSE key type OKP (1), algorithm EdDSA (-8), curve Ed25519 (6).
    if(labelNumber(coseKey.key_type())!==1||labelNumber(coseKey.algorithm_id())!==-8||
      valueNumber(coseKey.header(label(-1)))!==6) return false;
    const pubBytes=own(coseKey.header(label(-2)))?.as_bytes();
    if(pubBytes?.length!==32) return false;
    const pub=own(CSL.PublicKey.from_bytes(pubBytes));
    if(own(pub.hash()).to_hex()!==cardanoPaymentKey(address)) return false;
    const headers=own(sign.headers());
    const protectedMap=own(own(headers.protected()).deserialized_headers());
    const unprotected=own(headers.unprotected());
    if(labelNumber(protectedMap.algorithm_id())!==-8||
      own(unprotected.algorithm_id())||own(unprotected.header(textLabel('address')))||
      own(protectedMap.criticality())||own(unprotected.criticality())) return false;
    const signedAddress=own(protectedMap.header(textLabel('address')))?.as_bytes();
    const expected=own(CSL.Address.from_bech32(address)).to_bytes();
    const hashed=own(own(unprotected.header(textLabel('hashed')))?.as_special())?.as_bool();
    if(!signedAddress||!Buffer.from(signedAddress).equals(Buffer.from(expected))||
      hashed!==false||own(protectedMap.header(textLabel('hashed')))) return false;
    const payload=sign.payload();
    if(!payload||!Buffer.from(payload).equals(Buffer.from(message))) return false;
    return pub.verify(own(sign.signed_data()).to_bytes(),own(CSL.Ed25519Signature.from_bytes(sign.signature())));
  } finally { for(const handle of handles.reverse()) handle.free(); }
}
