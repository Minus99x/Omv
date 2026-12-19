// Reduced-semantics XRPL account authorization. The existing native signer
// list cannot enforce inactivity or a fixed recovery key. Do not label this
// canonical OmegaVault policy.
import {deriveAddress,encode,encodeForSigning,decode,isValidClassicAddress} from 'xrpl';
import {verify} from 'ripple-keypairs';
const allowed=new Set(['SignerListSet','SetRegularKey','AccountSet','Payment']);
const scope='xrpl:localnet';
export async function prepareXrplSingleReview({transaction,account,signer,publicKey,read}){
 if(!isValidClassicAddress(account)||!isValidClassicAddress(signer)||typeof publicKey!=='string'||!/^(02|03)[0-9A-F]{64}$/.test(publicKey)||
   deriveAddress(publicKey)!==signer)throw Error('Expected exact secp256k1 signer');
 const tx=structuredClone(transaction);
 if(tx.Account!==account||!allowed.has(tx.TransactionType)||tx.SigningPubKey!==undefined&&tx.SigningPubKey!==''||
   tx.TxnSignature!==undefined||tx.Signers!==undefined||!Number.isSafeInteger(tx.Sequence)||tx.Sequence<1||
   !Number.isSafeInteger(tx.LastLedgerSequence)||tx.LastLedgerSequence<1||typeof tx.Fee!=='string'||!/^\d+$/.test(tx.Fee))
  throw Error('Expected one unsigned reviewed account transaction');
 delete tx.SigningPubKey;
 const unsignedHex=encode(tx),signingHex=encodeForSigning({...tx,SigningPubKey:publicKey});
 const initial=await read();
 const checkState=state=>{
  if(state.account!==account||state.networkId!==0||state.peers!==0||typeof state.anchorHash!=='string'||
    !/^[A-F0-9]{64}$/i.test(state.anchorHash)||state.sequence!==tx.Sequence||typeof state.policyKey!=='string'||!Number.isSafeInteger(state.ledgerIndex)||state.ledgerIndex<1||typeof state.masterDisabled!=='boolean'||
    state.ledgerIndex>=tx.LastLedgerSequence||
    !(signer===account?!state.masterDisabled:state.regularKey===signer))
    throw Error('Native XRPL signer or transaction lifetime changed');
 };
 checkState(initial);
 const key=JSON.stringify([initial.anchorHash,initial.sequence,initial.regularKey,initial.masterDisabled,initial.policyKey]);
 const request=Object.freeze({chainId:scope,account,signer,publicKey,unsignedHex,signingHex,anchorHash:initial.anchorHash});
 let closed=false;
 return Object.freeze({request,cancel(){closed=true;},async accept(response,signature){
  if(closed)throw Error('Review closed');
  if(!response||Object.keys(request).some(k=>request[k]!==response[k]))throw Error('XRPL review changed');
  if(typeof signature!=='string'||!/^30[0-9a-f]{10,150}$/i.test(signature)||signature.length%2||
    !verify(signingHex,signature,publicKey))throw Error('Wrong native XRPL signature');
  const live=await read();checkState(live);
  if(JSON.stringify([live.anchorHash,live.sequence,live.regularKey,live.masterDisabled,live.policyKey])!==key)throw Error('Native XRPL state changed');
  if(closed)throw Error('Review closed');
  closed=true;
  const blob=encode({...tx,SigningPubKey:publicKey,TxnSignature:signature.toUpperCase()});
  const decoded=decode(blob);
  if(encodeForSigning(decoded)!==signingHex)throw Error('Native XRPL transaction changed');
  return blob;
 }});
}
