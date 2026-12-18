// Standalone local-only application entry. Wallets register through the
// upstream Wallet Standard; this bundle contains no disposable or user keys.
import {SuiGrpcClient} from '@mysten/sui/grpc';
import {mountRecoveryApp} from './recovery-app.mjs';

void (async()=>{
const host=document.querySelector('main');
try{
  if(location.hostname!=='127.0.0.1'||location.protocol!=='http:')
    throw Error('Local application origin required');
  const response=await fetch('/config.json',{cache:'no-store',credentials:'omit'});
  if(!response.ok)throw Error('Local configuration unavailable');
  const {packageId,chainIdentifier,immutable,publishDigest,moduleSha256}=await response.json();
  if(immutable!==true||!publishDigest||!moduleSha256)throw Error('Immutable deployment required');
  const client=new SuiGrpcClient({network:'localnet',baseUrl:location.origin});
  const dispose=await mountRecoveryApp(host,{client,packageId,chainIdentifier});
  window.addEventListener('pagehide',dispose,{once:true});
}catch{
  host.textContent='Could not verify the isolated Sui ledger. No wallet connection or transaction is enabled.';
}
})();
