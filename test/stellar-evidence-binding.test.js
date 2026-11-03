import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  createStellarFailedAppliedRecoveryEvidenceBundle,
  createStellarTestnetRecoveryEvidenceBundle,
  verifyStellarFailedAppliedRecoveryEvidenceBundle,
  verifyStellarTestnetRecoveryEvidenceBundle
} from '../src/chains/stellar/evidence-binding.js';

const G = n => Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(n)).publicKey();
const H = byte => byte.repeat(64);

function fixture(overrides = {}) {
  const recoveryTransactionHashHex = H('a');
  const outerTransactionHashHex = H('c');
  return {
    networkRef: 'stellar:testnet',
    observationSource: 'injected-driver',
    recoveryTransactionHashHex,
    preAuthTxSigner: StrKey.encodePreAuthTx(Uint8Array.from({ length: 32 }, () => 0xaa)),
    recoverySequence: '1000',
    initialTooEarly: {
      transactionHashHex: recoveryTransactionHashHex,
      observedAt: '2026-10-03T00:00:00Z',
      includedInLedger: false,
      successful: false,
      resultCode: 'tx_bad_minseq_age_or_gap'
    },
    heartbeat: {
      transactionHashHex: H('b'),
      observedAt: '2026-10-03T00:01:00Z',
      includedInLedger: true,
      successful: true,
      sequenceBefore: '100',
      sequenceAfter: '102',
      ledger: '500'
    },
    postHeartbeatTooEarly: {
      transactionHashHex: recoveryTransactionHashHex,
      observedAt: '2026-10-03T00:02:00Z',
      includedInLedger: false,
      successful: false,
      resultCode: 'tx_bad_minseq_age_or_gap'
    },
    eligibleSubmission: {
      innerTransactionHashHex: recoveryTransactionHashHex,
      outerTransactionHashHex,
      observedAt: '2026-10-03T00:03:00Z',
      includedInLedger: true,
      successful: true,
      resultCode: 'txSUCCESS',
      ledger: '501'
    },
    feeBump: {
      innerTransactionHashHex: recoveryTransactionHashHex,
      outerTransactionHashHex,
      feeAccount: G(7),
      feeStroops: '200'
    },
    accountState: {
      before: { sequence: '102', preAuthTxSignerPresent: true },
      after: { sequence: '1000', preAuthTxSignerPresent: false }
    },
    balanceMovements: [{
      assetKey: 'native',
      expectedTransferUnits: '100',
      vaultBeforeUnits: '1000',
      vaultAfterUnits: '900',
      rescueBeforeUnits: '50',
      rescueAfterUnits: '150'
    }],
    finality: {
      status: 'finalized',
      transactionHashHex: outerTransactionHashHex,
      ledger: '501',
      ledgerHash: H('d'),
      observedAt: '2026-10-03T00:04:00Z'
    },
    ...overrides
  };
}

test('Stellar Testnet evidence bundle binds liveness reset, fee bump, recovery, balances and finality', () => {
  const bundle = createStellarTestnetRecoveryEvidenceBundle(fixture());
  assert.equal(bundle.schema, 'omegavault.stellar.testnet-recovery-evidence.v2');
  assert.equal(bundle.chainId, 'stellar');
  assert.equal(bundle.networkRef, 'stellar:testnet');
  assert.equal(bundle.observationSource, 'injected-driver');
  assert.equal(bundle.publicTestnetEvidenceReady, false);
  assert.equal(bundle.promotionAuthority, false);
  assert.match(bundle.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(verifyStellarTestnetRecoveryEvidenceBundle(bundle), { ok: true, errors: [] });
});

test('Stellar evidence refuses unsupported source claims and digest-binds injected provenance', () => {
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle({
    ...fixture(),
    observationSource: 'made-up-public-source'
  }), /observationSource/);

  const bundle = structuredClone(createStellarTestnetRecoveryEvidenceBundle(fixture()));
  bundle.observationSource = 'default-horizon-http';
  bundle.publicTestnetEvidenceReady = true;
  const result = verifyStellarTestnetRecoveryEvidenceBundle(bundle);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(error => /digest mismatch/i.test(error)));
});

test('Stellar evidence records the default HTTP path without treating it as independent public attestation', () => {
  const bundle = createStellarTestnetRecoveryEvidenceBundle({
    ...fixture(),
    observationSource: 'default-horizon-http'
  });
  assert.equal(bundle.observationSource, 'default-horizon-http');
  assert.equal(bundle.publicTestnetEvidenceReady, false);
  assert.match(bundle.authorityBoundary, /not independent provider attestation/i);
  assert.deepEqual(verifyStellarTestnetRecoveryEvidenceBundle(bundle), { ok: true, errors: [] });
});

test('Stellar Testnet evidence rejects a fee bump bound to another inner recovery transaction', () => {
  const input = fixture();
  input.feeBump = { ...input.feeBump, innerTransactionHashHex: H('e') };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /different inner recovery transaction/i);
});

test('Stellar Testnet evidence rejects incorrect vault or rescue balance deltas', () => {
  const input = fixture();
  input.balanceMovements = [{ ...input.balanceMovements[0], rescueAfterUnits: '149' }];
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /rescue delta/i);

  const second = fixture();
  second.balanceMovements = [{ ...second.balanceMovements[0], vaultAfterUnits: '901' }];
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(second), /vault delta/i);
});

test('Stellar Testnet evidence requires preAuth signer consumption after applied recovery', () => {
  const input = fixture();
  input.accountState = {
    ...input.accountState,
    after: { ...input.accountState.after, preAuthTxSignerPresent: true }
  };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /must be absent/i);
});

test('Stellar Testnet evidence requires a post-heartbeat too-early rejection before eligibility', () => {
  const input = fixture();
  input.postHeartbeatTooEarly = {
    ...input.postHeartbeatTooEarly,
    includedInLedger: true,
    successful: true
  };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /must prove rejection/i);
});

test('Stellar Testnet evidence rejects non-monotonic proof timelines', () => {
  const input = fixture();
  input.postHeartbeatTooEarly = {
    ...input.postHeartbeatTooEarly,
    observedAt: '2026-10-02T23:59:00Z'
  };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /timeline is not monotonic/i);
});

test('Stellar recovery evidence rejects coerced, noncanonical and out-of-range ledger identities', () => {
  for (const ledger of [[501], { toString: () => '501' }, '0501', '4294967296']) {
    const input = fixture();
    input.eligibleSubmission.ledger = ledger;
    input.finality.ledger = ledger;
    assert.throws(
      () => createStellarTestnetRecoveryEvidenceBundle(input),
      /exact primitive|canonical|supported Stellar integer range/,
      String(ledger)
    );
  }

  const failedApplied = {
    networkRef: 'stellar:testnet',
    observationSource: 'injected-driver',
    recoveryTransactionHashHex: H('a'),
    preAuthTxSigner: StrKey.encodePreAuthTx(Uint8Array.from({ length: 32 }, () => 0xaa)),
    recoverySequence: '1000',
    submission: {
      innerTransactionHashHex: H('a'),
      outerTransactionHashHex: H('c'),
      observedAt: '2026-10-03T00:04:00Z',
      includedInLedger: true,
      successful: false,
      resultCode: 'txFAILED',
      ledger: [501]
    },
    accountState: {
      before: { sequence: '102', preAuthTxSignerPresent: true },
      after: { sequence: '1000', preAuthTxSignerPresent: false }
    }
  };
  assert.throws(
    () => createStellarFailedAppliedRecoveryEvidenceBundle(failedApplied),
    /exact primitive/
  );
});

test('Stellar recovery evidence accepts the exact Stellar ledger and sequence boundaries', () => {
  const input = fixture();
  input.heartbeat.ledger = '4294967295';
  input.eligibleSubmission.ledger = '4294967295';
  input.finality.ledger = '4294967295';
  input.recoverySequence = '9223372036854775807';
  input.accountState.before.sequence = '9223372036854775806';
  input.accountState.after.sequence = '9223372036854775807';
  const bundle = createStellarTestnetRecoveryEvidenceBundle(input);
  assert.equal(bundle.finality.ledger, '4294967295');
  assert.equal(bundle.recoverySequence, '9223372036854775807');
  assert.equal(verifyStellarTestnetRecoveryEvidenceBundle(bundle).ok, true);
});

test('Stellar evidence requires real UTC timestamps and accepts canonical milliseconds', () => {
  const valid = fixture();
  valid.initialTooEarly.observedAt = '2026-10-03T00:00:00.100Z';
  valid.heartbeat.observedAt = '2026-10-03T00:01:00.200Z';
  valid.postHeartbeatTooEarly.observedAt = '2026-10-03T00:02:00.300Z';
  valid.eligibleSubmission.observedAt = '2026-10-03T00:03:00.400Z';
  valid.finality.observedAt = '2026-10-03T00:04:00.500Z';
  assert.equal(verifyStellarTestnetRecoveryEvidenceBundle(
    createStellarTestnetRecoveryEvidenceBundle(valid)
  ).ok, true);

  for (const observedAt of [
    '2026-02-30T00:00:00Z',
    '2026-10-03T00:00:00',
    '2026-10-03T00:00:00+00:00',
    '2026-10-03T00:00:00.1234Z',
    '2026-10-03T00:00:60Z'
  ]) {
    const input = fixture();
    input.initialTooEarly.observedAt = observedAt;
    assert.throws(
      () => createStellarTestnetRecoveryEvidenceBundle(input),
      /valid UTC timestamp/i,
      observedAt
    );
  }
});

test('Stellar Testnet evidence rejects duplicate asset movements', () => {
  const input = fixture();
  input.balanceMovements = [input.balanceMovements[0], { ...input.balanceMovements[0] }];
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(input), /duplicate assets/i);
});

test('tampered Stellar Testnet evidence digest fails closed', () => {
  const bundle = structuredClone(createStellarTestnetRecoveryEvidenceBundle(fixture()));
  bundle.balanceMovements[0].rescueAfterUnits = '151';
  const result = verifyStellarTestnetRecoveryEvidenceBundle(bundle);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(error => /delta|digest/i.test(error)));
});


test('Stellar Testnet evidence requires exact too-early and success result codes', () => {
  const wrongEarly = fixture();
  wrongEarly.initialTooEarly = { ...wrongEarly.initialTooEarly, resultCode:'txFAILED' };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(wrongEarly), /tx_bad_minseq_age_or_gap/);
  const wrongAbsoluteTimebound = fixture();
  wrongAbsoluteTimebound.initialTooEarly = { ...wrongAbsoluteTimebound.initialTooEarly, resultCode:'txTOO_EARLY' };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(wrongAbsoluteTimebound), /tx_bad_minseq_age_or_gap/);

  const wrongSuccess = fixture();
  wrongSuccess.eligibleSubmission = { ...wrongSuccess.eligibleSubmission, resultCode:'txFAILED' };
  assert.throws(() => createStellarTestnetRecoveryEvidenceBundle(wrongSuccess), /txSUCCESS/);
});


test('Stellar failed-applied evidence proves one-time preAuth signer consumption and forbids replay', () => {
  const recoveryTransactionHashHex = H('a');
  const bundle = createStellarFailedAppliedRecoveryEvidenceBundle({
    networkRef:'stellar:testnet',
    observationSource:'injected-driver',
    recoveryTransactionHashHex,
    preAuthTxSigner:StrKey.encodePreAuthTx(Uint8Array.from({ length:32 }, () => 0xaa)),
    recoverySequence:'1000',
    submission:{
      innerTransactionHashHex:recoveryTransactionHashHex,
      outerTransactionHashHex:H('c'),
      observedAt:'2026-10-03T00:04:00Z',
      includedInLedger:true,
      successful:false,
      resultCode:'txFAILED',
      ledger:'501'
    },
    accountState:{
      before:{ sequence:'102', preAuthTxSignerPresent:true },
      after:{ sequence:'1000', preAuthTxSignerPresent:false }
    }
  });
  assert.equal(bundle.preAuthSignerConsumed, true);
  assert.equal(bundle.retrySameEnvelope, false);
  assert.match(bundle.requiredAction, /rebuild/i);
  assert.match(bundle.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(verifyStellarFailedAppliedRecoveryEvidenceBundle(bundle), { ok:true, errors:[] });
});

test('Stellar failed-applied evidence rejects non-applied failures and signer-survival drift', () => {
  const recoveryTransactionHashHex = H('a');
  const base = {
    networkRef:'stellar:testnet',
    observationSource:'injected-driver',
    recoveryTransactionHashHex,
    preAuthTxSigner:StrKey.encodePreAuthTx(Uint8Array.from({ length:32 }, () => 0xaa)),
    recoverySequence:'1000',
    submission:{
      innerTransactionHashHex:recoveryTransactionHashHex,
      outerTransactionHashHex:H('c'),
      observedAt:'2026-10-03T00:04:00Z',
      includedInLedger:true,
      successful:false,
      resultCode:'txFAILED',
      ledger:'501'
    },
    accountState:{
      before:{ sequence:'102', preAuthTxSignerPresent:true },
      after:{ sequence:'1000', preAuthTxSignerPresent:false }
    }
  };
  assert.throws(() => createStellarFailedAppliedRecoveryEvidenceBundle({
    ...base, submission:{ ...base.submission, includedInLedger:false }
  }), /included but unsuccessful/i);
  assert.throws(() => createStellarFailedAppliedRecoveryEvidenceBundle({
    ...base, accountState:{ ...base.accountState, after:{ ...base.accountState.after, preAuthTxSignerPresent:true } }
  }), /consumed after application/i);
  assert.throws(() => createStellarFailedAppliedRecoveryEvidenceBundle({
    ...base, submission:{ ...base.submission, observedAt:'2026-02-30T00:04:00Z' }
  }), /valid UTC timestamp/i);
});

test('tampered Stellar failed-applied evidence fails closed', () => {
  const recoveryTransactionHashHex = H('a');
  const bundle = structuredClone(createStellarFailedAppliedRecoveryEvidenceBundle({
    networkRef:'stellar:testnet',
    observationSource:'injected-driver',
    recoveryTransactionHashHex,
    preAuthTxSigner:StrKey.encodePreAuthTx(Uint8Array.from({ length:32 }, () => 0xaa)),
    recoverySequence:'1000',
    submission:{
      innerTransactionHashHex:recoveryTransactionHashHex,
      outerTransactionHashHex:H('c'),
      observedAt:'2026-10-03T00:04:00Z',
      includedInLedger:true,
      successful:false,
      resultCode:'txFAILED',
      ledger:'501'
    },
    accountState:{
      before:{ sequence:'102', preAuthTxSignerPresent:true },
      after:{ sequence:'1000', preAuthTxSignerPresent:false }
    }
  }));
  bundle.submission.resultCode = 'txBAD_AUTH';
  assert.equal(verifyStellarFailedAppliedRecoveryEvidenceBundle(bundle).ok, false);
});
