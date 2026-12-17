export function assertTransfer({beforeSeqno, afterSeqno, beforeBalance, afterBalance, value, walletAccepted, recipientDelivered}) {
  if (!Number.isSafeInteger(beforeSeqno) || beforeSeqno < 0 || afterSeqno !== beforeSeqno + 1) throw new Error('wallet sequence mismatch');
  if (walletAccepted !== true || recipientDelivered !== true) throw new Error('transaction not delivered');
  if (typeof value !== 'bigint' || value <= 0n || typeof beforeBalance !== 'bigint' || typeof afterBalance !== 'bigint' || afterBalance <= beforeBalance || afterBalance - beforeBalance > value) throw new Error('recipient balance mismatch');
  return {seqno:afterSeqno, recipientDelta:(afterBalance-beforeBalance).toString()};
}
export function assertRejected({beforeSeqno, afterSeqno, beforeBalance, afterBalance, rejected}) {
  if (rejected !== true || beforeSeqno !== afterSeqno || beforeBalance !== afterBalance) throw new Error('invalid transfer not rejected');
}
