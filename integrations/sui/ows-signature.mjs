// Public-only bridge for OWS 1.4.5's raw Ed25519 signatures.
// Sui SDK owns the native signature envelope; no secret or signer is accepted.
import {Ed25519PublicKey} from '@mysten/sui/keypairs/ed25519';
import {toSerializedSignature} from '@mysten/sui/cryptography';
import {fromHex} from '@mysten/sui/utils';

export function serializeOwsSuiSignature({address,publicKeyHex,rawSignatureHex}){
  if(typeof publicKeyHex!=='string'||!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)||
     typeof rawSignatureHex!=='string'||!/^[0-9a-fA-F]{128}$/.test(rawSignatureHex))
    throw Error('Expected public Ed25519 key and raw signature');
  const publicKey=new Ed25519PublicKey(fromHex(publicKeyHex));
  if(publicKey.toSuiAddress()!==address)throw Error('Public key does not control reviewed signer');
  return toSerializedSignature({signatureScheme:'ED25519',signature:fromHex(rawSignatureHex),publicKey});
}
