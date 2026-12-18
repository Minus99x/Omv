// Test-only private keys. Do not import this helper from application code.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodeSuiPrivateKey} from '@mysten/sui/cryptography';
import {toBase64} from '@mysten/sui/utils';

export function disposableCliSigner(keys){
  if(process.env.OMEGAVAULT_ISOLATED_LEDGER!=='1')throw Error('Isolated ledger required');
  const home=mkdtempSync(join(tmpdir(),'omega-cli-'));
  const cleanup=()=>rmSync(home,{recursive:true,force:true});
  process.once('exit',cleanup);
  const path=join(home,'fixture.keystore');
  const env={...process.env,HOME:home};
  function run(args){
    // Never log CLI output on failure: setup may print a generated phrase.
    const result=spawnSync('sui',args,{env,encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
    if(result.status!==0)throw Error('Disposable Sui CLI operation failed: '+args[0]+' ('+(result.error?.code??result.status??'signal')+')');
    return result.stdout;
  }
  try{
    run(['client','--yes','--client.env','localnet','addresses']);
    writeFileSync(path,JSON.stringify(keys.map(key=>{
      const decoded=decodeSuiPrivateKey(key.getSecretKey());
      if(decoded.scheme!=='ED25519')throw Error('Expected disposable Ed25519 key');
      return toBase64(Uint8Array.of(0,...decoded.secretKey));
    })),{mode:0o600,flag:'wx'});
  }catch(error){cleanup();throw error;}
  return Object.freeze({
    sign(account,bytes){return run(['keytool','--keystore-path',path,'--json','sign','--address',account,'--data',bytes]);},
    dispose(){cleanup();process.removeListener('exit',cleanup);}
  });
}
