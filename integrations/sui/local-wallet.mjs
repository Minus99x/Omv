import {getWallets, SUI_LOCALNET_CHAIN as chain, SuiSignTransaction, signTransaction} from '@mysten/wallet-standard';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64} from '@mysten/sui/utils';
import {accountIdentity,snapshotSelection,currentWalletAccount} from './wallet-account.mjs';

// Only accounts explicitly connected by the user. Never auto-connect a provider.
export function localAccounts(wallets=getWallets().get()) {
  return wallets.flatMap(wallet=>wallet.chains.includes(chain) && wallet.features[SuiSignTransaction]
    ? wallet.accounts.filter(a=>a.chains.includes(chain) && a.features.includes(SuiSignTransaction) && accountIdentity(a))
      .map(account=>snapshotSelection({wallet,account})).filter(row=>currentWalletAccount(row,SuiSignTransaction,'signTransaction')) : []);
}

// Invoke from a separate confirmation gesture after reviewing the panel details.
// Returns a checked payload to the host. Does not broadcast a transaction.
export async function approveLocalReview(selection,request) {
  const selected=snapshotSelection(selection);
  const current=()=>currentWalletAccount(selected,SuiSignTransaction,'signTransaction');
  if(!current()||selected.identity.address!==request.account) throw Error('Connect the reviewed localnet account');
  await request.checkActive();
  const account=current();
  if(!account){request.cancel();throw Error('Wallet changed during signing');}
  const transaction=Transaction.from(fromBase64(request.bytes));
  const response=await signTransaction(selected.wallet,{account,chain,transaction});
  if(!current()) {request.cancel();throw Error('Wallet changed during signing');}
  const payload=await request.accept(response);
  if(!current()){request.cancel();throw Error('Wallet changed during signing');}
  return payload;
}
