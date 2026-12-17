// Transport-independent coordination; cryptography is delegated to the Sui SDK.
export async function executeQuorum({client, publicKey, bytes, signatures, digest, inspect}) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new TypeError('transaction bytes required');
  if (!Array.isArray(signatures) || !signatures.length) throw new TypeError('partial signatures required');
  if (typeof digest !== 'string' || !digest) throw new TypeError('expected digest required');
  const payload = Uint8Array.from(bytes);
  const decoded = await inspect(Uint8Array.from(payload));
  if (decoded.digest !== digest || decoded.sender !== publicKey.toSuiAddress()) throw new Error('transaction identity mismatch');
  const signature = publicKey.combinePartialSignatures([...signatures]);
  if (!await publicKey.verifyTransaction(payload, signature)) throw new Error('invalid transaction quorum');
  const result = await client.executeTransaction({transaction: payload, signatures: [signature], include: {effects: true}});
  requireSuccess(result, digest);
  const confirmed = await client.waitForTransaction({digest, include: {effects: true}});
  return requireSuccess(confirmed, digest);
}
function requireSuccess(result, digest) {
  const tx = result?.Transaction;
  if (result?.$kind !== 'Transaction' || tx?.status?.success !== true || tx.digest !== digest || !tx.effects) {
    throw new Error('transaction failed or confirmation mismatch');
  }
  return tx;
}
