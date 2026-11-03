import { StrKey } from '@stellar/stellar-sdk';
import { evidenceDigest } from '../../core/evidence.js';

const SHA256 = /^[0-9a-f]{64}$/i;
const MAX_STELLAR_INT64 = 0x7fffffffffffffffn;
const MAX_STELLAR_LEDGER = 0xffffffffn;

function exactKeys(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new TypeError(`${label} contains missing or unexpected fields.`);
}

function requiredText(value, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new TypeError(`${label} is required.`);
  return text;
}

function hashHex(value, label) {
  const text = requiredText(value, label).toLowerCase();
  if (!SHA256.test(text)) throw new TypeError(`${label} must be a 32-byte hexadecimal hash.`);
  return text;
}

function isoTime(value, label) {
  const text = requiredText(value, label);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(text);
  if (!parts) throw new TypeError(`${label} must be a valid UTC timestamp.`);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = ''] = parts;
  const [year, month, day, hour, minute, second] =
    [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  calendar.setUTCHours(hour, minute, second, Number(fraction.padEnd(3, '0')));
  const time = Date.parse(text);
  if (!Number.isFinite(time) ||
      calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
      calendar.getUTCDate() !== day || calendar.getUTCHours() !== hour ||
      calendar.getUTCMinutes() !== minute || calendar.getUTCSeconds() !== second ||
      calendar.getUTCMilliseconds() !== Number(fraction.padEnd(3, '0'))) {
    throw new TypeError(`${label} must be a valid UTC timestamp.`);
  }
  return Object.freeze({ text, time });
}

function integerString(value, label, { positive = false, maximum = MAX_STELLAR_INT64 } = {}) {
  if (!['string', 'number', 'bigint'].includes(typeof value) ||
      (typeof value === 'number' && !Number.isSafeInteger(value))) {
    throw new TypeError(`${label} must be an exact primitive integer.`);
  }
  const text = String(value);
  if (!/^(0|[1-9]\d*)$/.test(text)) throw new TypeError(`${label} must be a canonical non-negative integer string.`);
  const integer = BigInt(text);
  if (positive && integer === 0n) throw new TypeError(`${label} must be greater than zero.`);
  if (integer > maximum) throw new RangeError(`${label} exceeds the supported Stellar integer range.`);
  return text;
}

function ledgerString(value, label) {
  return integerString(value, label, { positive: true, maximum: MAX_STELLAR_LEDGER });
}

function observationSource(value) {
  if (value !== 'injected-driver' && value !== 'default-horizon-http') {
    throw new TypeError('observationSource must identify injected-driver or default-horizon-http evidence.');
  }
  return value;
}

function stellarAccount(value, label) {
  const account = requiredText(value, label);
  if (!StrKey.isValidEd25519PublicKey(account)) throw new TypeError(`${label} must be a valid Stellar G-address.`);
  return account;
}

function preAuthSigner(value, label) {
  const signer = requiredText(value, label);
  try {
    const decoded = StrKey.decodePreAuthTx(signer);
    if (StrKey.encodePreAuthTx(decoded) !== signer) throw new Error('non-canonical preAuthTx encoding');
  } catch {
    throw new TypeError(`${label} must be a canonical Stellar preAuthTx signer.`);
  }
  return signer;
}

function rejectionAttempt(input, label, recoveryHash) {
  exactKeys(input, ['transactionHashHex', 'observedAt', 'includedInLedger', 'successful', 'resultCode'], label);
  const observed = isoTime(input.observedAt, `${label}.observedAt`);
  const transactionHashHex = hashHex(input.transactionHashHex, `${label}.transactionHashHex`);
  if (transactionHashHex !== recoveryHash) throw new Error(`${label} is not bound to the recovery transaction hash.`);
  if (input.includedInLedger !== false || input.successful !== false) throw new Error(`${label} must prove rejection before ledger inclusion.`);
  const resultCode = requiredText(input.resultCode, `${label}.resultCode`);
  if (resultCode !== 'tx_bad_minseq_age_or_gap') throw new Error(`${label} must prove Stellar tx_bad_minseq_age_or_gap semantics.`);
  return Object.freeze({
    transactionHashHex,
    observedAt: observed.text,
    includedInLedger: false,
    successful: false,
    resultCode
  });
}

function successAttempt(input, recoveryHash) {
  const label = 'eligibleSubmission';
  exactKeys(input, ['innerTransactionHashHex', 'outerTransactionHashHex', 'observedAt', 'includedInLedger', 'successful', 'resultCode', 'ledger'], label);
  const innerTransactionHashHex = hashHex(input.innerTransactionHashHex, `${label}.innerTransactionHashHex`);
  if (innerTransactionHashHex !== recoveryHash) throw new Error('Eligible submission is not bound to the recovery transaction hash.');
  if (input.includedInLedger !== true || input.successful !== true) throw new Error('Eligible recovery submission must be successfully included in a ledger.');
  const resultCode = requiredText(input.resultCode, `${label}.resultCode`);
  if (resultCode !== 'txSUCCESS') throw new Error('Eligible recovery submission must prove Stellar txSUCCESS semantics.');
  return Object.freeze({
    innerTransactionHashHex,
    outerTransactionHashHex: hashHex(input.outerTransactionHashHex, `${label}.outerTransactionHashHex`),
    observedAt: isoTime(input.observedAt, `${label}.observedAt`).text,
    includedInLedger: true,
    successful: true,
    resultCode,
    ledger: ledgerString(input.ledger, `${label}.ledger`)
  });
}

function heartbeatEvidence(input) {
  const label = 'heartbeat';
  exactKeys(input, ['transactionHashHex', 'observedAt', 'includedInLedger', 'successful', 'sequenceBefore', 'sequenceAfter', 'ledger'], label);
  if (input.includedInLedger !== true || input.successful !== true) throw new Error('Heartbeat must be successfully included in a ledger.');
  const sequenceBefore = integerString(input.sequenceBefore, `${label}.sequenceBefore`);
  const sequenceAfter = integerString(input.sequenceAfter, `${label}.sequenceAfter`);
  if (BigInt(sequenceAfter) <= BigInt(sequenceBefore)) throw new Error('Heartbeat must advance the vault sequence.');
  return Object.freeze({
    transactionHashHex: hashHex(input.transactionHashHex, `${label}.transactionHashHex`),
    observedAt: isoTime(input.observedAt, `${label}.observedAt`).text,
    includedInLedger: true,
    successful: true,
    sequenceBefore,
    sequenceAfter,
    ledger: ledgerString(input.ledger, `${label}.ledger`)
  });
}

function feeBumpEvidence(input, recoveryHash, eligibleOuterHash) {
  const label = 'feeBump';
  exactKeys(input, ['innerTransactionHashHex', 'outerTransactionHashHex', 'feeAccount', 'feeStroops'], label);
  const innerTransactionHashHex = hashHex(input.innerTransactionHashHex, `${label}.innerTransactionHashHex`);
  const outerTransactionHashHex = hashHex(input.outerTransactionHashHex, `${label}.outerTransactionHashHex`);
  if (innerTransactionHashHex !== recoveryHash) throw new Error('Fee-bump evidence is bound to a different inner recovery transaction.');
  if (outerTransactionHashHex !== eligibleOuterHash) throw new Error('Fee-bump outer hash does not match the successfully included submission.');
  return Object.freeze({
    innerTransactionHashHex,
    outerTransactionHashHex,
    feeAccount: stellarAccount(input.feeAccount, `${label}.feeAccount`),
    feeStroops: integerString(input.feeStroops, `${label}.feeStroops`, { positive: true })
  });
}

function accountStateEvidence(input, recoverySequence) {
  exactKeys(input, ['before', 'after'], 'accountState');
  for (const [name, snapshot] of Object.entries(input)) {
    exactKeys(snapshot, ['sequence', 'preAuthTxSignerPresent'], `accountState.${name}`);
    if (typeof snapshot.preAuthTxSignerPresent !== 'boolean') throw new TypeError(`accountState.${name}.preAuthTxSignerPresent must be boolean.`);
  }
  const beforeSequence = integerString(input.before.sequence, 'accountState.before.sequence');
  const afterSequence = integerString(input.after.sequence, 'accountState.after.sequence');
  if (input.before.preAuthTxSignerPresent !== true) throw new Error('Pre-authorized recovery signer must be present before eligible submission.');
  if (input.after.preAuthTxSignerPresent !== false) throw new Error('Pre-authorized recovery signer must be absent after applied recovery.');
  if (BigInt(afterSequence) !== BigInt(recoverySequence)) throw new Error('Post-recovery account sequence must equal the fixed recovery transaction sequence.');
  return Object.freeze({
    before: Object.freeze({ sequence: beforeSequence, preAuthTxSignerPresent: true }),
    after: Object.freeze({ sequence: afterSequence, preAuthTxSignerPresent: false })
  });
}

function balanceMovement(input, index) {
  const label = `balanceMovements[${index}]`;
  exactKeys(input, ['assetKey', 'expectedTransferUnits', 'vaultBeforeUnits', 'vaultAfterUnits', 'rescueBeforeUnits', 'rescueAfterUnits'], label);
  const expectedTransferUnits = integerString(input.expectedTransferUnits, `${label}.expectedTransferUnits`, { positive: true });
  const vaultBeforeUnits = integerString(input.vaultBeforeUnits, `${label}.vaultBeforeUnits`);
  const vaultAfterUnits = integerString(input.vaultAfterUnits, `${label}.vaultAfterUnits`);
  const rescueBeforeUnits = integerString(input.rescueBeforeUnits, `${label}.rescueBeforeUnits`);
  const rescueAfterUnits = integerString(input.rescueAfterUnits, `${label}.rescueAfterUnits`);
  const expected = BigInt(expectedTransferUnits);
  if (BigInt(vaultBeforeUnits) - BigInt(vaultAfterUnits) !== expected) throw new Error(`${label} vault delta does not equal the declared recovery amount.`);
  if (BigInt(rescueAfterUnits) - BigInt(rescueBeforeUnits) !== expected) throw new Error(`${label} rescue delta does not equal the declared recovery amount.`);
  return Object.freeze({
    assetKey: requiredText(input.assetKey, `${label}.assetKey`),
    expectedTransferUnits,
    vaultBeforeUnits,
    vaultAfterUnits,
    rescueBeforeUnits,
    rescueAfterUnits
  });
}

function finalityEvidence(input, eligible) {
  const label = 'finality';
  exactKeys(input, ['status', 'transactionHashHex', 'ledger', 'ledgerHash', 'observedAt'], label);
  if (input.status !== 'finalized') throw new Error('Stellar recovery evidence requires finalized ledger status.');
  const transactionHashHex = hashHex(input.transactionHashHex, `${label}.transactionHashHex`);
  if (transactionHashHex !== eligible.outerTransactionHashHex) throw new Error('Finality evidence is bound to a different submitted transaction.');
  const ledger = ledgerString(input.ledger, `${label}.ledger`);
  if (ledger !== eligible.ledger) throw new Error('Finality ledger does not match the successful recovery submission ledger.');
  return Object.freeze({
    status: 'finalized',
    transactionHashHex,
    ledger,
    ledgerHash: hashHex(input.ledgerHash, `${label}.ledgerHash`),
    observedAt: isoTime(input.observedAt, `${label}.observedAt`).text
  });
}

function normalize(input) {
  exactKeys(input, [
    'networkRef', 'observationSource', 'recoveryTransactionHashHex', 'preAuthTxSigner', 'recoverySequence',
    'initialTooEarly', 'heartbeat', 'postHeartbeatTooEarly', 'eligibleSubmission',
    'feeBump', 'accountState', 'balanceMovements', 'finality'
  ], 'Stellar recovery evidence input');
  if (input.networkRef !== 'stellar:testnet') throw new TypeError('Stellar recovery evidence must target stellar:testnet.');
  const source = observationSource(input.observationSource);
  const recoveryTransactionHashHex = hashHex(input.recoveryTransactionHashHex, 'recoveryTransactionHashHex');
  const preAuthTxSigner = preAuthSigner(input.preAuthTxSigner, 'preAuthTxSigner');
  const recoverySequence = integerString(input.recoverySequence, 'recoverySequence', { positive: true });
  const initialTooEarly = rejectionAttempt(input.initialTooEarly, 'initialTooEarly', recoveryTransactionHashHex);
  const heartbeat = heartbeatEvidence(input.heartbeat);
  const postHeartbeatTooEarly = rejectionAttempt(input.postHeartbeatTooEarly, 'postHeartbeatTooEarly', recoveryTransactionHashHex);
  const eligibleSubmission = successAttempt(input.eligibleSubmission, recoveryTransactionHashHex);
  const feeBump = feeBumpEvidence(input.feeBump, recoveryTransactionHashHex, eligibleSubmission.outerTransactionHashHex);
  const accountState = accountStateEvidence(input.accountState, recoverySequence);
  if (!Array.isArray(input.balanceMovements) || input.balanceMovements.length < 1) throw new TypeError('At least one rescue balance movement is required.');
  const balanceMovements = Object.freeze(input.balanceMovements.map(balanceMovement));
  if (new Set(balanceMovements.map(item => item.assetKey)).size !== balanceMovements.length) throw new TypeError('balanceMovements must not contain duplicate assets.');
  const finality = finalityEvidence(input.finality, eligibleSubmission);

  const initialTime = Date.parse(initialTooEarly.observedAt);
  const heartbeatTime = Date.parse(heartbeat.observedAt);
  const resetTime = Date.parse(postHeartbeatTooEarly.observedAt);
  const eligibleTime = Date.parse(eligibleSubmission.observedAt);
  const finalityTime = Date.parse(finality.observedAt);
  if (!(initialTime <= heartbeatTime && heartbeatTime <= resetTime && resetTime < eligibleTime && eligibleTime <= finalityTime)) {
    throw new Error('Stellar recovery evidence timeline is not monotonic.');
  }
  if (BigInt(accountState.before.sequence) < BigInt(heartbeat.sequenceAfter)) {
    throw new Error('Pre-recovery account snapshot cannot precede the applied heartbeat sequence.');
  }
  if (BigInt(accountState.before.sequence) >= BigInt(recoverySequence)) {
    throw new Error('Pre-recovery account sequence must remain below the fixed recovery transaction sequence.');
  }

  return Object.freeze({
    schema: 'omegavault.stellar.testnet-recovery-evidence.v2',
    chainId: 'stellar',
    networkRef: 'stellar:testnet',
    observationSource: source,
    recoveryTransactionHashHex,
    preAuthTxSigner,
    recoverySequence,
    initialTooEarly,
    heartbeat,
    postHeartbeatTooEarly,
    eligibleSubmission,
    feeBump,
    accountState,
    balanceMovements,
    finality,
    publicTestnetEvidenceReady: false,
    promotionAuthority: false,
    authorityBoundary: 'This bundle records the stated observation transport, not independent provider attestation. Injected inputs are not public Horizon observations; the default Horizon HTTP path does not by itself promote the connector, authorize deployment, authorize wallets, or grant production authority.'
  });
}

export function createStellarTestnetRecoveryEvidenceBundle(input) {
  const core = normalize(input);
  return Object.freeze({ ...core, sha256: evidenceDigest(core) });
}

export function verifyStellarTestnetRecoveryEvidenceBundle(bundle) {
  const errors = [];
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return Object.freeze({ ok: false, errors: Object.freeze(['Stellar evidence bundle is required.']) });
  const { sha256, schema, chainId, observationSource: source, publicTestnetEvidenceReady, promotionAuthority, authorityBoundary, ...input } = bundle;
  if (schema !== 'omegavault.stellar.testnet-recovery-evidence.v2') errors.push('Unexpected Stellar evidence schema.');
  if (chainId !== 'stellar') errors.push('Unexpected Stellar evidence chain.');
  if (source !== 'injected-driver' && source !== 'default-horizon-http') errors.push('Stellar observation source is invalid.');
  if (publicTestnetEvidenceReady !== false) errors.push('Stellar evidence cannot independently attest public Testnet observations.');
  if (promotionAuthority !== false) errors.push('Stellar evidence bundle must not grant promotion authority.');
  if (typeof authorityBoundary !== 'string' || !authorityBoundary) errors.push('Stellar evidence authority boundary is missing.');
  let expected;
  try {
    expected = createStellarTestnetRecoveryEvidenceBundle({ ...input, observationSource: source });
  } catch (error) {
    errors.push(String(error?.message || error));
    return Object.freeze({ ok: false, errors: Object.freeze(errors) });
  }
  if (sha256 !== expected.sha256) errors.push('Stellar evidence bundle digest mismatch.');
  if (authorityBoundary !== expected.authorityBoundary) errors.push('Stellar evidence authority boundary mismatch.');
  return Object.freeze({ ok: errors.length === 0, errors: Object.freeze(errors) });
}


export function createStellarFailedAppliedRecoveryEvidenceBundle(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Stellar failed-applied recovery evidence input is required.');
  const expected = [
    'networkRef','observationSource','recoveryTransactionHashHex','preAuthTxSigner','recoverySequence',
    'submission','accountState'
  ];
  exactKeys(input, expected, 'Stellar failed-applied recovery evidence input');
  if (input.networkRef !== 'stellar:testnet') throw new TypeError('Failed-applied Stellar evidence must target stellar:testnet.');
  const source = observationSource(input.observationSource);
  const recoveryTransactionHashHex = hashHex(input.recoveryTransactionHashHex, 'recoveryTransactionHashHex');
  const preAuthTxSigner = preAuthSigner(input.preAuthTxSigner, 'preAuthTxSigner');
  const recoverySequence = integerString(input.recoverySequence, 'recoverySequence', { positive: true });

  exactKeys(input.submission, [
    'innerTransactionHashHex','outerTransactionHashHex','observedAt','includedInLedger','successful','resultCode','ledger'
  ], 'submission');
  const innerTransactionHashHex = hashHex(input.submission.innerTransactionHashHex, 'submission.innerTransactionHashHex');
  const outerTransactionHashHex = hashHex(input.submission.outerTransactionHashHex, 'submission.outerTransactionHashHex');
  if (innerTransactionHashHex !== recoveryTransactionHashHex) throw new Error('Failed-applied submission is bound to another inner recovery transaction.');
  if (input.submission.includedInLedger !== true || input.submission.successful !== false) {
    throw new Error('Failed-applied evidence requires an included but unsuccessful recovery transaction.');
  }
  const resultCode = requiredText(input.submission.resultCode, 'submission.resultCode');
  if (resultCode === 'txSUCCESS' || resultCode === 'tx_bad_minseq_age_or_gap' || resultCode === 'txTOO_EARLY') {
    throw new Error('Failed-applied evidence requires an applied failure result code.');
  }
  const submission = Object.freeze({
    innerTransactionHashHex,
    outerTransactionHashHex,
    observedAt: isoTime(input.submission.observedAt, 'submission.observedAt').text,
    includedInLedger: true,
    successful: false,
    resultCode,
    ledger: ledgerString(input.submission.ledger, 'submission.ledger')
  });

  exactKeys(input.accountState, ['before','after'], 'accountState');
  for (const [name, snapshot] of Object.entries(input.accountState)) {
    exactKeys(snapshot, ['sequence','preAuthTxSignerPresent'], `accountState.${name}`);
    if (typeof snapshot.preAuthTxSignerPresent !== 'boolean') {
      throw new TypeError(`accountState.${name}.preAuthTxSignerPresent must be boolean.`);
    }
  }
  const beforeSequence = integerString(input.accountState.before.sequence, 'accountState.before.sequence');
  const afterSequence = integerString(input.accountState.after.sequence, 'accountState.after.sequence');
  if (input.accountState.before.preAuthTxSignerPresent !== true) {
    throw new Error('Failed-applied proof requires the matching preAuthTx signer before submission.');
  }
  if (input.accountState.after.preAuthTxSignerPresent !== false) {
    throw new Error('Failed-applied proof requires the matching preAuthTx signer to be consumed after application.');
  }
  if (BigInt(afterSequence) !== BigInt(recoverySequence)) {
    throw new Error('Failed-applied post-submission sequence must equal the fixed recovery transaction sequence.');
  }
  if (BigInt(beforeSequence) >= BigInt(recoverySequence)) {
    throw new Error('Failed-applied pre-submission sequence must remain below the fixed recovery sequence.');
  }

  const core = Object.freeze({
    schema: 'omegavault.stellar.failed-applied-recovery-evidence.v2',
    chainId: 'stellar',
    networkRef: 'stellar:testnet',
    observationSource: source,
    recoveryTransactionHashHex,
    preAuthTxSigner,
    recoverySequence,
    submission,
    accountState: Object.freeze({
      before: Object.freeze({ sequence: beforeSequence, preAuthTxSignerPresent: true }),
      after: Object.freeze({ sequence: afterSequence, preAuthTxSignerPresent: false })
    }),
    preAuthSignerConsumed: true,
    retrySameEnvelope: false,
    requiredAction: 'Diagnose the failed operation, rebuild the immutable recovery envelope, and explicitly re-authorize a new preAuthTx signer before retrying.',
    promotionAuthority: false,
    authorityBoundary: 'This evidence records the stated observation transport for one failed applied Stellar Testnet recovery and one-time signer consumption. Injected inputs are not public Horizon observations; no chain promotion, deployment authority, wallet authority, or mainnet authority is granted.'
  });
  return Object.freeze({ ...core, sha256: evidenceDigest(core) });
}

export function verifyStellarFailedAppliedRecoveryEvidenceBundle(bundle) {
  const errors = [];
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return Object.freeze({ ok:false, errors:Object.freeze(['Stellar failed-applied evidence bundle is required.']) });
  }
  const {
    sha256, schema, chainId, preAuthSignerConsumed, retrySameEnvelope,
    observationSource: source, requiredAction, promotionAuthority, authorityBoundary, ...input
  } = bundle;
  if (schema !== 'omegavault.stellar.failed-applied-recovery-evidence.v2') errors.push('Unexpected failed-applied Stellar evidence schema.');
  if (chainId !== 'stellar') errors.push('Unexpected failed-applied Stellar evidence chain.');
  if (source !== 'injected-driver' && source !== 'default-horizon-http') errors.push('Failed-applied Stellar observation source is invalid.');
  if (preAuthSignerConsumed !== true) errors.push('Failed-applied evidence must record preAuth signer consumption.');
  if (retrySameEnvelope !== false) errors.push('Failed-applied evidence must forbid retry of the same envelope.');
  if (typeof requiredAction !== 'string' || !/rebuild/i.test(requiredAction)) errors.push('Failed-applied evidence must require rebuilding the recovery envelope.');
  if (promotionAuthority !== false) errors.push('Failed-applied evidence must not grant promotion authority.');
  if (typeof authorityBoundary !== 'string' || !authorityBoundary) errors.push('Failed-applied evidence authority boundary is missing.');

  let expected;
  try {
    expected = createStellarFailedAppliedRecoveryEvidenceBundle({ ...input, observationSource: source });
  } catch (error) {
    errors.push(String(error?.message || error));
    return Object.freeze({ ok:false, errors:Object.freeze(errors) });
  }
  if (sha256 !== expected.sha256) errors.push('Failed-applied Stellar evidence digest mismatch.');
  if (requiredAction !== expected.requiredAction) errors.push('Failed-applied required action mismatch.');
  if (authorityBoundary !== expected.authorityBoundary) errors.push('Failed-applied authority boundary mismatch.');
  return Object.freeze({ ok:errors.length === 0, errors:Object.freeze(errors) });
}
