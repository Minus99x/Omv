import test from 'node:test';
import assert from 'node:assert/strict';
import { StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { createRecoveryEnvelopePlan, buildRecoveryEnvelopeArtifact,
  verifyRecoveryEnvelopeArtifact } from '../src/chains/stellar/native-recovery.js';

// Public-key-shaped synthetic bytes only: no private keys or signing.
const account = n => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));

test('updated Stellar SDK preserves unsigned recovery seconds, quorum and network binding', () => {
  const plan = createRecoveryEnvelopePlan({
    vaultAccount: account(1), rescueDestination: account(2),
    currentSequence: '1000', inactivitySeconds: 2592000,
    contacts: [account(3), account(4)], threshold: 2,
    assets: ['native'], amounts: { native: '10' }
  });
  const artifact = buildRecoveryEnvelopeArtifact(plan);
  const tx = TransactionBuilder.fromXdr(artifact.transactionXdr, plan.networkPassphrase);
  assert.equal(artifact.sdk.version, '17.4.0');
  assert.equal(tx.minAccountSequenceAge.toString(), '2592000');
  assert.equal(tx.signatures.length, 0);
  assert.equal(tx.extraSigners.length, 2);
  assert.equal(tx.timeBounds.maxTime, '0');
  assert.equal(tx.toXdr(), artifact.transactionXdr);
  assert.equal(verifyRecoveryEnvelopeArtifact({ plan, artifact }).valid, true);
  const wrongNetwork = TransactionBuilder.fromXdr(artifact.transactionXdr, 'Public Global Stellar Network ; September 2015');
  assert.notEqual(wrongNetwork.hash().toString('hex'), tx.hash().toString('hex'));
});
