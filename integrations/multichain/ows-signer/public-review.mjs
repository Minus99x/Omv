// Public-only conversion at the external signer boundary. Native SDK review
// modules independently verify all returned signatures and exact bytes.
import {getTransactionEncoder} from '@solana/kit';
import {makeSignBytes} from '@cosmjs/proto-signing';
import {encodeSecp256k1Pubkey} from '@cosmjs/amino';
import {Cell} from '@ton/core';
import {toBase64} from '@cosmjs/encoding';

const hex=bytes=>Buffer.from(bytes).toString('hex');
const parse=(value,length)=>{
  if(typeof value!=='string'||value.length!==length*2||!/^[0-9a-f]+$/i.test(value))throw Error('Malformed OWS signature');
  return Uint8Array.from(Buffer.from(value,'hex'));
};

// OWS expects the full unsigned Solana wire transaction (with empty signature
// slots), not raw message bytes. The native review accepts only the resulting
// Ed25519 signature over the message and the exact reviewed message snapshot.
export function solanaOwsRequest(review){
  const tx=review.transaction();
  if(Object.values(tx.signatures).some(value=>value!==null))throw Error('Expected unsigned transaction');
  return Object.freeze({chainId:'solana:localnet',unsignedHex:hex(getTransactionEncoder().encode(tx)),messageHex:hex(tx.messageBytes)});
}
export async function acceptSolanaOws(review,address,request,rawSignatureHex){
  const current=solanaOwsRequest(review);
  if(request?.chainId!==current.chainId||request.unsignedHex!==current.unsignedHex||request.messageHex!==current.messageHex)
    throw Error('OWS Solana review changed');
  return review.accept(address,{[address]:parse(rawSignatureHex,64)},Uint8Array.from(Buffer.from(current.messageHex,'hex')));
}

// OWS signs SHA256(SignDoc bytes) internally and returns r||s||recovery-id.
// Cosmos SIGN_MODE_DIRECT uses the first 64 bytes; recovery ID is not authority.
// The native review verifies the full SignDoc, signer key, live state and expiry.
export function cosmosOwsRequest(review){
  const doc=review.signDoc();
  if(review.chainId!=='ov-cosmos-policy-local-1'||doc.chainId!==review.chainId)throw Error('Unexpected local Cosmos chain');
  return Object.freeze({chainId:'cosmos:'+doc.chainId,unsignedHex:hex(makeSignBytes(doc))});
}
export async function acceptCosmosOws(review,publicKey,request,rawSignatureHex){
  const current=cosmosOwsRequest(review),doc=review.signDoc();
  if(request?.chainId!==current.chainId||request.unsignedHex!==current.unsignedHex)throw Error('OWS Cosmos review changed');
  const raw=parse(rawSignatureHex,65);
  if(raw[64]>3)throw Error('Malformed OWS recovery ID');
  return review.accept({signed:doc,signature:{pub_key:encodeSecp256k1Pubkey(publicKey),signature:toBase64(raw.slice(0,64))}});
}

// OWS derives canonical Wallet V5R1. TON signs the cell hash, not the BOC.
// The existing sandbox review verifies the wallet and exact signing cell.
export function tonOwsRequest(pending){
  const review=pending?.review;
  if(review?.walletVersion!=='v5r1'||typeof review.payloadBoc!=='string')throw Error('Expected reviewed TON V5R1 wallet');
  const cells=Cell.fromBoc(Buffer.from(review.payloadBoc,'base64'));
  if(cells.length!==1||cells[0].hash().toString('hex')!==review.payloadHash)throw Error('TON review payload mismatch');
  return Object.freeze({chainId:'ton:localnet',unsignedHex:review.payloadHash});
}
export async function acceptTonOws(pending,request,rawSignatureHex){
  const current=tonOwsRequest(pending);
  if(request?.chainId!==current.chainId||request.unsignedHex!==current.unsignedHex)throw Error('OWS TON review changed');
  return pending.accept(Buffer.from(parse(rawSignatureHex,64)));
}
