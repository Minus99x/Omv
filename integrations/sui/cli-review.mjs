import {serializeOwsSuiSignature} from './ows-signature.mjs';
// Public input only. The native Sui CLI performs all private-key operations
// outside the application; an imported JSON response is not authorization
// until the exact reviewed BCS and sender signature have been verified.
export async function acceptSuiCliReview(request,output) {
  if(typeof output!=='string'||output.length>1024*1024)throw Error('Invalid Sui CLI response');
  let response;
  try{response=JSON.parse(output);}catch{throw Error('Invalid Sui CLI response');}
  if(!response||response.suiAddress!==request.account)throw Error('CLI signer differs from reviewed sender');
  if(response.rawTxData!==request.bytes)throw Error('CLI changed the reviewed transaction');
  let signature;
  if(response.format==='ows-1.4.5'){
    if(response.suiSignature!==undefined)throw Error('Ambiguous external signature');
    signature=serializeOwsSuiSignature({address:request.account,publicKeyHex:response.publicKeyHex,rawSignatureHex:response.rawSignatureHex});
  }else{
    if(response.format!==undefined||typeof response.suiSignature!=='string'||!response.suiSignature)throw Error('Missing CLI signature');
    signature=response.suiSignature;
  }
  // SDK verifies the transaction intent and signer; no CLI metadata is trusted.
  await request.checkActive();
  return request.accept({bytes:response.rawTxData,signature});
}
