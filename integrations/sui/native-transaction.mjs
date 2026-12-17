import {Transaction} from '@mysten/sui/transactions';
import {executeQuorum} from './transaction.mjs';

// Low-level infrastructure only. Caller must use an authorized disposable local/test environment.
// This is not the OmegaVault inactivity or recovery-policy authorization boundary.
export function executeSignedSuiTransaction(args) {
  return executeQuorum({...args, inspect: async bytes => {
    const tx = Transaction.from(bytes);
    return {digest: await tx.getDigest(), sender: tx.getData().sender};
  }});
}
