// Adapt the official OWS native payment-key witness list to the existing
// CML witness-set API. Neither private keys nor signing services enter here.
import {CML,getAddressDetails} from '@lucid-evolution/lucid';
export function cardanoOwsRequest(cbor){
 const tx=CML.Transaction.from_cbor_hex(cbor);
 if(tx.witness_set().vkeywitnesses()?.len())throw Error('Expected unsigned Cardano body');
 return Object.freeze({chainId:'cip34:0-1',unsignedHex:cbor,bodyHash:CML.hash_transaction(tx.body()).to_hex()});
}
export function cardanoOwsWitness(request,address,signature){
 const canonical=cardanoOwsRequest(request.unsignedHex);
 if(request.chainId!==canonical.chainId||request.bodyHash!==canonical.bodyHash)throw Error('Cardano signing scope changed');
 const credential=getAddressDetails(address).paymentCredential;
 if(credential?.type!=='Key'||typeof signature!=='string'||!/^d9010281825820[0-9a-f]{64}5840[0-9a-f]{128}$/i.test(signature))
  throw Error('Expected exactly one OWS payment-key witness');
 // Native witness set map {0: upstream tagged verification-key witness list}.
 const set=CML.TransactionWitnessSet.from_cbor_hex('a100'+signature);
 const list=set.vkeywitnesses(),w=list.get(0),key=w.vkey();
 const digest=CML.hash_transaction(CML.Transaction.from_cbor_hex(request.unsignedHex).body());
 if(list.len()!==1||key.hash().to_hex()!==credential.hash||!key.verify(digest.to_raw_bytes(),w.ed25519_signature()))
  throw Error('Wrong Cardano signer or transaction body');
 return set.to_cbor_hex();
}
