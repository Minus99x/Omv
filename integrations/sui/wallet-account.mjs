import {SUI_LOCALNET_CHAIN as chain} from '@mysten/wallet-standard';
import {toBase64} from '@mysten/sui/utils';

// Wallet Standard accounts are data records, not guaranteed persistent object
// references. Capture immutable public identity, then resolve the current
// provider record at each permission boundary, without equating providers.
export function accountIdentity(account){
 const key=account?.publicKey;
 if(typeof account?.address!=='string'||!/^0x[a-f0-9]{64}$/.test(account.address)||
    !(key instanceof Uint8Array)||!key.length||key.length>4096)return undefined;
 return Object.freeze({address:account.address,publicKey:toBase64(key)});
}
export function snapshotSelection(selection){
 const identity=selection.identity??accountIdentity(selection.account);
 if(!identity)throw Error('Expected Wallet Standard public account identity');
 return Object.freeze({wallet:selection.wallet,account:selection.account,identity});
}
export function currentWalletAccount(selection,feature,method){
 const {wallet,identity}=selection;
 if(!identity||!wallet?.chains?.includes(chain)||typeof wallet.features?.[feature]?.[method]!=='function')return undefined;
 const matches=wallet.accounts.filter(candidate=>candidate.address===identity.address);
 if(matches.length!==1)return undefined;
 const candidate=matches[0],id=accountIdentity(candidate);
 return id?.publicKey===identity.publicKey&&candidate.chains?.includes(chain)&&candidate.features?.includes(feature)?candidate:undefined;
}
