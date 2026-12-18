export function localEndpoint(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('explicit loopback RPC required');
  return url.origin;
}
const positive = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
// Native protobuf message shape consumed by CosmJS; no signing or broadcast.
export function bankSend({sender,recipient,amount,denom}) {
  if (typeof sender !== 'string' || !sender || typeof recipient !== 'string' || !recipient || sender === recipient || !positive(amount) || typeof denom !== 'string' || !denom) throw new Error('invalid transfer');
  return {typeUrl:'/cosmos.bank.v1beta1.MsgSend', value:{fromAddress:sender,toAddress:recipient,amount:[{denom,amount}]}};
}
export async function transferLocal({client, expectedChainId, sender, recipient, amount, denom, fee}) {
  if (typeof expectedChainId !== 'string' || !expectedChainId) throw new Error('invalid transfer');
  const message=bankSend({sender,recipient,amount,denom});
  if (await client.getChainId() !== expectedChainId) throw new Error('wrong chain');
  const before = await client.getBalance(recipient, denom);
  if (before.denom !== denom || !/^\d+$/.test(before.amount)) throw new Error('invalid starting balance');
  const result = await client.signAndBroadcast(sender, [message], fee);
  if (result.code !== 0 || !/^[A-Fa-f0-9]{64}$/.test(result.transactionHash) || !Number.isSafeInteger(result.height) || result.height <= 0) throw new Error('broadcast failed or unconfirmed');
  const receipt = await client.getTx(result.transactionHash);
  if (!receipt || receipt.code !== 0 || receipt.hash !== result.transactionHash || receipt.height !== result.height) throw new Error('receipt mismatch');
  const after = await client.getBalance(recipient, denom);
  if (after.denom !== denom || !/^\d+$/.test(after.amount) || BigInt(after.amount)-BigInt(before.amount) !== BigInt(amount)) throw new Error('recipient balance mismatch');
  return {transactionHash:result.transactionHash,height:result.height,recipientDelta:amount};
}
