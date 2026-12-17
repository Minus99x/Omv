import {Transaction} from '@mysten/sui/transactions';
import {isValidSuiAddress, normalizeSuiAddress} from '@mysten/sui/utils';

function address(value) {
  if (typeof value !== 'string' || !isValidSuiAddress(value) || /^0x0+$/i.test(value))
    throw new TypeError('Full nonzero Sui address required');
  return normalizeSuiAddress(value);
}

function uint(value, min = 0n) {
  if (typeof value !== 'bigint' || value < min || value >= 2n ** 64n)
    throw new RangeError('Expected bigint in u64 range');
  return value;
}

// The wallet must select a trusted package on the intended network.
// No signer, RPC client or private key is needed to prepare the action.
export function vaultAction(packageId, sender, action) {
  const tx = new Transaction();
  const actor = address(sender);
  tx.setSender(actor);
  const {kind} = action;
  let args;
  if (kind === 'enroll') {
    const guardians = action.guardians.map(address);
    const destination = address(action.destination);
    if (destination === actor || guardians.includes(actor) ||
        new Set(guardians).size !== guardians.length ||
        uint(action.threshold, 1n) > BigInt(guardians.length)) throw new Error('Invalid policy');
    const [coin] = tx.splitCoins(tx.gas, [uint(action.amountMist, 1n)]);
    args = [coin, tx.pure.address(destination), tx.pure.vector('address', guardians),
      tx.pure.u64(action.threshold), tx.pure.u64(uint(action.delayMs, 1n)), tx.object.clock()];
  } else {
    if (!['heartbeat','approve','recover','cancel'].includes(kind) || 'destination' in action)
      throw new Error('Invalid vault action');
    args = [tx.object(address(action.vault))];
    if (kind === 'approve' || kind === 'recover') args.push(tx.pure.u64(uint(action.round)));
    if (kind !== 'cancel') args.push(tx.object.clock());
  }
  tx.moveCall({target:address(packageId)+'::omega_policy::'+kind, arguments:args});
  return tx;
}
