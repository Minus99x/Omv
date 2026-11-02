// SPDX-License-Identifier: MIT
// Adapted from Safe Protocol Kit decodeMultiSendData (Safe Ecosystem Foundation).
// Pinned source and retained license: docs/SAFE_UPSTREAM_REUSE.md, licenses/safe-protocol-kit-MIT.txt.
// Offline decoding only: no account, signature, RPC, or transaction authority.
const SELECTOR = '8d80ff0a'; // multiSend(bytes)
const MAX_BYTES = 1024 * 1024;
const MAX_TRANSACTIONS = 1000;

export function decodeSafeMultiSend(calldata) {
  if (typeof calldata !== 'string' || calldata.length > 2 + MAX_BYTES * 2 ||
      !/^0x(?:[0-9a-fA-F]{2})*$/.test(calldata)) {
    throw new TypeError('Expected whole-byte 0x calldata, at most 1 MiB.');
  }
  const hex = calldata.slice(2).toLowerCase();
  if (hex.length < 136 || hex.slice(0, 8) !== SELECTOR) {
    throw new Error('Expected multiSend(bytes) calldata.');
  }
  const word = start => BigInt('0x' + hex.slice(start, start + 64));
  if (word(8) !== 32n) throw new Error('Noncanonical MultiSend ABI offset.');
  const length = word(72);
  const available = BigInt((hex.length - 136) / 2);
  const padded = ((length + 31n) / 32n) * 32n;
  if (padded !== available || length > available) {
    throw new Error('MultiSend ABI length or trailing data mismatch.');
  }
  // Conversion is safe only after bounding the untrusted uint256 above.
  const end = 136 + Number(length) * 2;
  if (!/^0*$/.test(hex.slice(end))) throw new Error('Nonzero MultiSend ABI padding.');
  const transactions = [];
  let index = 136;
  while (index < end) {
    if (transactions.length >= MAX_TRANSACTIONS) throw new Error('Too many MultiSend transactions.');
    // uint8 operation, address to, uint256 value, uint256 dataLength.
    if (end - index < 170) throw new Error('Truncated MultiSend transaction header.');
    const operation = Number.parseInt(hex.slice(index, index + 2), 16);
    index += 2;
    if (operation !== 0 && operation !== 1) throw new Error('Unknown MultiSend operation.');
    const to = '0x' + hex.slice(index, index += 40);
    const value = word(index).toString();
    index += 64;
    const dataLength = word(index);
    index += 64;
    if (dataLength > BigInt((end - index) / 2)) throw new Error('Truncated MultiSend transaction data.');
    const data = '0x' + hex.slice(index, index += Number(dataLength) * 2);
    transactions.push(Object.freeze({ operation, to, value, data }));
  }
  return Object.freeze(transactions);
}

export function inspectSafeMultiSend(calldata) {
  const transactions = decodeSafeMultiSend(calldata);
  return Object.freeze({
    schema: 'omegavault.safe-multisend-inspection.v1',
    transactions,
    delegateCallIndexes: Object.freeze(transactions.flatMap((tx, i) => tx.operation === 1 ? [i] : [])),
    transactionSubmissionAuthorized: false,
    recoveryEligibilityVerified: false,
    caveat: 'Syntax inspection only. Inner calldata is opaque; destinations, nested calls, contract identity, chain, signatures, quorum and recovery policy are not verified.'
  });
}
