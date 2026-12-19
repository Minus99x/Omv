// Use an offline, loopback-only namespace with a fresh "sui start --force-regenesis --with-faucet" (tested v1.86.1).
// Uses only disposable keys and loopback endpoints. This tests transport, not recovery policy.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { getFaucetHost, requestSuiFromFaucetV2 } from '@mysten/sui/faucet';
import { Ed25519Keypair, MultiSigPublicKey, Transaction, grpc, executeSignedSuiTransaction } from './index.mjs';

const client = new grpc.SuiGrpcClient({network:'localnet', baseUrl:'http://127.0.0.1:9000'});
const keys = Array.from({length:3}, () => new Ed25519Keypair());
const publicKey = MultiSigPublicKey.fromPublicKeys({
  threshold:2, publicKeys:keys.map(key => ({publicKey:key.getPublicKey(), weight:1}))
});
const sender = publicKey.toSuiAddress();
const recipient = new Ed25519Keypair().toSuiAddress();
const amount = 1000000n;
const balance = async owner => BigInt((await client.getBalance({owner})).balance.balance);
async function waitBalance(owner, matches) {
  for (let i = 0; i < 60; i++) {
    const value = await balance(owner);
    if (matches(value)) return value;
    await sleep(500);
  }
  throw new Error('Balance did not settle for ' + owner);
}
const {chainIdentifier} = await client.getChainIdentifier();
await requestSuiFromFaucetV2({host:getFaucetHost('localnet'), recipient:sender});
const funded = await waitBalance(sender, value => value > amount);
assert.equal(await balance(recipient), 0n);
const tx = new Transaction();
tx.setSender(sender);
const [coin] = tx.splitCoins(tx.gas, [amount]);
tx.transferObjects([coin], recipient);
const bytes = await tx.build({client});
const digest = await tx.getDigest();
const signatures = await Promise.all(keys.slice(0,2).map(async k => (await k.signTransaction(bytes)).signature));
// Exercise validator rejection directly, bypassing the adapter's own preflight.
const partial = publicKey.combinePartialSignatures(signatures.slice(0,1));
await assert.rejects(client.executeTransaction({transaction:bytes, signatures:[partial]}),
  /insufficient (?:weight|signature)|threshold|not enough (?:weight|signature)/i);
assert.equal(await balance(recipient), 0n);
assert.equal(await balance(sender), funded);
await executeSignedSuiTransaction({client, publicKey, bytes, signatures, digest});
const receipt = await client.getTransaction({digest, include:{effects:true}});
assert.equal(receipt.$kind, 'Transaction');
assert.equal(receipt.Transaction.digest, digest);
assert.equal(receipt.Transaction.effects.transactionDigest, digest);
assert.equal(receipt.Transaction.effects.status.success, true);
const received = await waitBalance(recipient, value => value === amount);
console.log(JSON.stringify({chainIdentifier, digest, sender, recipient, receivedMist:received.toString(),
  singleSignatureRejected:true, quorumConfirmed:true}));
