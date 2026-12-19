import {Transaction} from '@mysten/sui/transactions';
import {verifyTransactionSignature} from '@mysten/sui/verify';
import {fromBase64,toBase64} from '@mysten/sui/utils';

// Called by the host at review time. Bind the wallet response to a snapshot
// before exposing a signing request. Never take custody of the private key.
export async function prepareLocalReview({client,transaction,account,chainIdentifier}) {
  if(client.network!=='localnet' || !chainIdentifier) throw Error('Expected disposable localnet');
  const snapshot=Transaction.from(transaction);
  if(snapshot.getData().sender!==account) throw Error('Unexpected sender');
  async function checkChain() {
    if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)
      throw Error('Unexpected ledger');
  }
  await checkChain();
  const bytes=Uint8Array.from(await snapshot.build({client}));
  const encoded=toBase64(bytes);
  const digest=await Transaction.from(bytes).getDigest();
  let used=false;
  return Object.freeze({digest,bytes:encoded,account,chainIdentifier,
    async checkActive(){
      if(used) throw Error('Review closed');
      await checkChain();
      if(used) throw Error('Review closed');
    },
    cancel(){used=true;},
    // Host must obtain explicit wallet consent before supplying a signed response.
    async accept(response) {
      if(used) throw Error('Review closed');
      const {bytes:returned,signature}=response;
      if(returned!==encoded) throw Error('Wallet changed the transaction');
      await checkChain();
      await verifyTransactionSignature(bytes,signature,{address:account,offline:true});
      if(used) throw Error('Review closed');
      used=true;
      return {transaction:fromBase64(encoded),signatures:[signature]};
    }
  });
}
