// Offline SDK bridge. No policy logic or private key persistence.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
const helper=fileURLToPath(new URL('./wallet.py',import.meta.url));
export function tonWalletRequest(req){
  const result=spawnSync(process.env.OMEGA_TON_PYTHON||'python3',[helper],{
    input:JSON.stringify(req),encoding:'utf8',timeout:10000,maxBuffer:1024*1024,
  });
  if(result.error||result.status!==0)throw Error('Pinned TON SDK wallet helper failed; install wallet-requirements.lock and set OMEGA_TON_PYTHON', {cause:result.error});
  return JSON.parse(result.stdout);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  console.log(JSON.stringify(tonWalletRequest(JSON.parse(readFileSync(0,'utf8')))));
}
