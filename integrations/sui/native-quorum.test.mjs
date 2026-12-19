import test from 'node:test';
import assert from 'node:assert/strict';
import { Ed25519Keypair, MultiSigPublicKey, Transaction, executeSignedSuiTransaction } from './index.mjs';

test('SDK transaction signatures gate submission and bind the sender and payload', async () => {
  const keys = Array.from({length: 3}, () => new Ed25519Keypair());
  const publicKey = MultiSigPublicKey.fromPublicKeys({
    threshold: 2, publicKeys: keys.map(k => ({publicKey: k.getPublicKey(), weight: 1}))
  });
  async function build(sender, amount) {
    const tx = new Transaction();
    tx.setSender(sender);
    tx.setGasPrice(1000);
    tx.setGasBudget(10000000);
    tx.setGasPayment([{objectId: '0x123', version: '1', digest: '1'.repeat(32)}]);
    const [coin] = tx.splitCoins(tx.gas, [amount]);
    tx.transferObjects([coin], keys[2].toSuiAddress());
    return {bytes: await tx.build(), digest: await tx.getDigest()};
  }
  const sender = publicKey.toSuiAddress();
  const original = await build(sender, 1);
  const signatures = await Promise.all(keys.slice(0, 2).map(async key =>
    (await key.signTransaction(original.bytes)).signature));
  let submissions = 0;
  const result = {$kind: 'Transaction', Transaction: {
    digest: original.digest, status: {success: true}, effects: {}
  }};
  const client = {
    async executeTransaction(request) {
      submissions++;
      assert.deepEqual(request.transaction, original.bytes);
      assert.equal(await publicKey.verifyTransaction(request.transaction, request.signatures[0]), true);
      return result;
    },
    async waitForTransaction({digest}) {
      assert.equal(digest, original.digest);
      return result;
    }
  };
  const submit = overrides => executeSignedSuiTransaction({client, publicKey, ...original, signatures, ...overrides});
  await assert.rejects(submit({signatures: signatures.slice(0, 1)}), /invalid transaction quorum/);
  await assert.rejects(submit(await build(sender, 2)), /invalid transaction quorum/);
  await assert.rejects(submit(await build(keys[0].toSuiAddress(), 1)), /identity mismatch/);
  assert.equal(submissions, 0);
  assert.equal(await submit({}), result.Transaction);
  assert.equal(submissions, 1);
});
