// Test-only, no user keys, no broadcast. Import a disposable key into an
// encrypted ephemeral upstream wallet; retain only the opaque wallet handle.
import {importWalletPrivateKey,importWalletMnemonic,signTransaction} from '@open-wallet-standard/core';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Address} from '@ton/core';
import {randomBytes} from 'node:crypto';

export function disposableOws(){
  const home=mkdtempSync(join(tmpdir(),'omega-ows-'));
  const password=randomBytes(32).toString('hex'),accounts=new Map();
  const cleanup=()=>rmSync(home,{recursive:true,force:true});
  process.once('exit',cleanup);
  let closed=false;
  return Object.freeze({
    add(chain,secret,address){
      if(closed||!['solana','cosmos','ton','tron','xrpl','cardano'].includes(chain)||!(secret instanceof Uint8Array)||secret.length!==(chain==='cardano'?96:32)||accounts.has(address))
        throw Error('Expected unique disposable native signer');
      const record=importWalletPrivateKey('omega-'+accounts.size,Buffer.from(secret).toString('hex'),password,home,chain);
      if(!record.accounts.some(a=>a.chainId.startsWith((chain==='cardano'?'cip34':chain)+':')&&(chain==='ton'?Address.parse(a.address).toRawString()===address:a.address===address)))throw Error('OWS native address mismatch');
      accounts.set(address,{id:record.id,chain});
    },
    addCosmosMnemonic(mnemonic,address){
      if(closed||typeof mnemonic!=='string'||accounts.has(address))throw Error('Expected unique disposable Cosmos mnemonic');
      const record=importWalletMnemonic('omega-'+accounts.size,mnemonic,password,0,home);
      if(!record.accounts.some(a=>a.chainId.startsWith('cosmos:')&&a.address===address))throw Error('OWS Cosmos derivation mismatch');
      accounts.set(address,{id:record.id,chain:'cosmos'});
    },
    sign(address,request){
      const account=accounts.get(address);
      if(closed||!account||!request?.chainId?.startsWith((account.chain==='cardano'?'cip34':account.chain)+':')||
        !['solana:localnet','cosmos:ov-cosmos-policy-local-1','ton:localnet','tron:localnet','xrpl:localnet','cip34:0-1'].includes(request.chainId))throw Error('Unexpected disposable signer scope');
      return signTransaction(account.id,request.chainId,request.unsignedHex,password,0,home).signature;
    },
    dispose(){closed=true;accounts.clear();cleanup();process.removeListener('exit',cleanup);}
  });
}
