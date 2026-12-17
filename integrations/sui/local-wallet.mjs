import {getWallets, SUI_LOCALNET_CHAIN as chain, SuiSignTransaction, signTransaction} from '@mysten/wallet-standard';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64} from '@mysten/sui/utils';

// Only accounts explicitly connected by the user. Never auto-connect a provider.
export function localAccounts(wallets=getWallets().get()) {
  return wallets.flatMap(wallet=>wallet.chains.includes(chain) && wallet.features[SuiSignTransaction]
    ? wallet.accounts.filter(a=>a.chains.includes(chain) && a.features.includes(SuiSignTransaction))
      .map(account=>({wallet,account})) : []);
}

// Invoke from a separate confirmation gesture after reviewing the panel details.
// Returns a checked payload to the host. Does not broadcast a transaction.
export async function approveLocalReview({wallet,account},request) {
  const connected=()=>localAccounts([wallet]).some(row=>row.account===account &&
    row.account.address===request.account);
  if(!connected()) throw Error('Connect the reviewed localnet account');
  await request.checkActive();
  const transaction=Transaction.from(fromBase64(request.bytes));
  const response=await signTransaction(wallet,{account,chain,transaction});
  if(!connected()) {request.cancel();throw Error('Wallet changed during signing');}
  return request.accept(response);
}
