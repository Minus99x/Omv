import test from 'node:test';
import assert from 'node:assert/strict';
import { Account, localClient, buildNativeTransfer } from './index.mjs';

test('native local Aptos funding, signing, submission, confirmation and wrong-signer rejection', { timeout: 120000 }, async () => {
  const client = localClient();
  const alice = Account.generate();
  const bob = Account.generate();
  const stranger = Account.generate();
  for (const account of [alice, bob]) {
    await client.fundAccount({ accountAddress: account.accountAddress, amount: 100000000 });
  }
  const balance = async account => {
    const [value] = await client.view({ payload: {
      function: '0x1::coin::balance',
      typeArguments: ['0x1::aptos_coin::AptosCoin'],
      functionArguments: [account.accountAddress],
    } });
    return BigInt(value);
  };
  const before = await balance(bob);
  const amount = 1000000n;
  await assert.rejects(buildNativeTransfer(client, alice.accountAddress, bob.accountAddress, 0n), RangeError);
  const tx = await buildNativeTransfer(client, alice.accountAddress, bob.accountAddress, amount);
  await assert.rejects(async () => {
    const senderAuthenticator = client.transaction.sign({ signer: stranger, transaction: tx });
    const pending = await client.transaction.submit.simple({ transaction: tx, senderAuthenticator });
    await client.waitForTransaction({ transactionHash: pending.hash, options: { checkSuccess: true } });
  });
  assert.equal(await balance(bob), before);
  const senderAuthenticator = client.transaction.sign({ signer: alice, transaction: tx });
  const pending = await client.transaction.submit.simple({ transaction: tx, senderAuthenticator });
  const receipt = await client.waitForTransaction({ transactionHash: pending.hash, options: { checkSuccess: true } });
  assert.equal(receipt.success, true);
  assert.equal(await balance(bob), before + amount);
  console.log(JSON.stringify({ hash: pending.hash, version: receipt.version, recipientDelta: amount.toString() }));
});
