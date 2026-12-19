// Test-only fixture. Independent OWS encrypted wallets are created and
// destroyed in a private temporary directory; never import from the app.
import {importWalletPrivateKey,signTransaction,signMessage} from '@open-wallet-standard/core';
import {decodeSuiPrivateKey} from '@mysten/sui/cryptography';
import {fromBase64,toHex} from '@mysten/sui/utils';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {serializeOwsSuiSignature} from './ows-signature.mjs';

export function disposableOwsSigner(keys){
  const home=mkdtempSync(join(tmpdir(),'omega-ows-'));
  const cleanup=()=>rmSync(home,{recursive:true,force:true});
  process.once('exit',cleanup);
  const passphrase=randomBytes(32).toString('hex'),records=new Map();
  try{
    for(const [index,key] of keys.entries()){
      const address=key.toSuiAddress(),publicKeyHex=toHex(key.getPublicKey().toRawBytes()),secret=decodeSuiPrivateKey(key.getSecretKey());
      if(secret.scheme!=='ED25519')throw Error('Disposable Ed25519 keys required');
      const wallet=importWalletPrivateKey('omega-'+index,toHex(secret.secretKey),passphrase,home,'sui');
      secret.secretKey.fill(0);
      if(!wallet.accounts.some(a=>a.chainId==='sui:mainnet'&&a.address===address))throw Error('OWS derived different Sui account');
      records.set(address,{id:wallet.id,publicKeyHex});
    }
  }catch{cleanup();throw Error('Disposable OWS wallet import failed');}
  function record(address){
    const value=records.get(address);
    if(!value)throw Error('Unknown disposable OWS signer');
    return value;
  }
  return Object.freeze({
    sign(address,bytes){
      const {id,publicKeyHex}=record(address);
      const signature=signTransaction(id,'sui:localnet',toHex(fromBase64(bytes)),passphrase,0,home).signature;
      return JSON.stringify({format:'ows-1.4.5',suiAddress:address,rawTxData:bytes,publicKeyHex,rawSignatureHex:signature});
    },
    proofResponse(address,message){
      const {id,publicKeyHex}=record(address);
      const rawSignatureHex=signMessage(id,'sui:localnet',toHex(new TextEncoder().encode(message)),passphrase,'hex',0,home).signature;
      return JSON.stringify({format:'ows-1.4.5',account:address,message,publicKeyHex,rawSignatureHex});
    },
    proof(address,message){
      const {id,publicKeyHex}=record(address);
      const rawSignatureHex=signMessage(id,'sui:localnet',toHex(new TextEncoder().encode(message)),passphrase,'hex',0,home).signature;
      return serializeOwsSuiSignature({address,publicKeyHex,rawSignatureHex});
    },
    dispose(){records.clear();cleanup();process.removeListener('exit',cleanup);}
  });
}
