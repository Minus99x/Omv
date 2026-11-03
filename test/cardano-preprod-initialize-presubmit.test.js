import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cardano from '@emurgo/cardano-serialization-lib-nodejs';
import { blake2b } from '@noble/hashes/blake2.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CARDANO_PREPROD_NETWORK_ID } from '../src/chains/cardano/transaction-body.js';
import { hashCardanoEvidence } from '../src/chains/cardano/evidence-binding.js';
import { normalizeCardanoProtocolParameterSnapshot } from '../src/chains/cardano/protocol-parameters.js';
import { createCardanoPreprodAppliedValidatorIdentity } from '../src/chains/cardano/live-validator-identity.js';
import {
  createCardanoPreprodRealUtxoBindingEvidence,
  createCardanoPreprodRealUtxoBindingPlan
} from '../src/chains/cardano/preprod-real-utxo-binding.js';
import { buildCardanoPreprodRealInitializeCandidate } from '../src/chains/cardano/preprod-real-initialize.js';
import { createCardanoPreprodUnsignedInitializePreflight } from '../src/chains/cardano/preprod-unsigned-initialize-preflight.js';
import { createCardanoPreprodInitializeWalletWitnessEvidence } from '../src/chains/cardano/preprod-initialize-wallet-witness.js';
import {
  createCardanoPreprodInitializePreSubmitEvidence,
  verifyCardanoPreprodInitializePreSubmitEvidence
} from '../src/chains/cardano/preprod-initialize-presubmit.js';

const snapshot = JSON.parse(readFileSync(new URL('../docs/evidence/CARDANO_PREPROD_PROTOCOL_PARAMETERS_EPOCH_316.json', import.meta.url), 'utf8'));
snapshot.source.independentSourceCount = 2;
snapshot.promotion.independentlyConfirmed = true;
snapshot.parameters.maxValueSize = 5000;
const parameters = normalizeCardanoProtocolParameterSnapshot(snapshot);
const fixtureEvidence = JSON.parse(readFileSync(new URL('../docs/evidence/CARDANO_APPLIED_FIXTURE_0.6.12.json', import.meta.url), 'utf8'));
const beaconBlueprint = JSON.parse(readFileSync(new URL('../validators/cardano/fixtures/state-beacon.applied.json', import.meta.url), 'utf8'));
const vaultBlueprint = JSON.parse(readFileSync(new URL('../validators/cardano/fixtures/recovery-vault.applied.json', import.meta.url), 'utf8'));
const beaconCompiledCode = beaconBlueprint.validators.find(item => item.title === 'omegavault.state_beacon.mint').compiledCode;
const recoveryCompiledCode = vaultBlueprint.validators.find(item => item.title === 'omegavault.recovery_vault.spend').compiledCode;
const sourceBlueprintSha256 = createHash('sha256')
  .update(readFileSync(new URL('../validators/cardano/plutus.json', import.meta.url)))
  .digest('hex');

const ownerPrivateKey = Cardano.PrivateKey.from_normal_bytes(Uint8Array.from({ length: 32 }, () => 9));
const ownerPublicKey = ownerPrivateKey.to_public();
const ownerAddress = Cardano.EnterpriseAddress.new(
  CARDANO_PREPROD_NETWORK_ID,
  Cardano.Credential.from_keyhash(ownerPublicKey.hash())
).to_address().to_bech32();

const recoveryConfig = Object.freeze({
  rescueKeyHash: '66'.repeat(28),
  contactKeyHashes: ['22'.repeat(28), '33'.repeat(28)],
  threshold: 2,
  inactivityMs: 60000,
  stateLovelace: '10000000'
});

function currentProtocolSnapshotAt(tip, parameterOverrides = {}) {
  const value = structuredClone(snapshot);
  value.schemaVersion = 2;
  value.capturedAt = '2026-10-06T00:00:00.000Z';
  value.source = {
    provider: 'Ogmios + Blockfrost',
    independentSourceCount: 2,
    ogmios: 'queryLedgerState/protocolParameters',
    blockfrost: 'GET /epochs/latest/parameters'
  };
  value.tip = {
    epoch: value.parameters.epoch,
    blockHeight: value.tip.blockHeight ?? null,
    blockHash: tip.hash,
    slot: tip.slot
  };
  value.parameters = {
    ...value.parameters,
    sourceBlockHash: tip.hash,
    ...parameterOverrides
  };
  value.promotion = {
    ...value.promotion,
    currentAtCapture: true,
    independentlyConfirmed: true
  };
  return value;
}

function fixture({ collateralIndex = 0 } = {}) {
  const appliedValidatorIdentity = createCardanoPreprodAppliedValidatorIdentity({
    seedReference: {
      transaction: { id: fixtureEvidence.parameters.seedTxId },
      index: fixtureEvidence.parameters.seedOutputIndex
    },
    assetNameHex: fixtureEvidence.parameters.assetNameHex,
    sourceBlueprintSha256,
    beaconCompiledCode,
    recoveryCompiledCode,
    aikenPolicyId: fixtureEvidence.stateBeacon.policyId,
    aikenRecoveryHash: fixtureEvidence.recoveryVault.scriptHash,
    aikenRecoveryAddress: fixtureEvidence.recoveryVault.preprodAddress
  });

  const roles = {
    seed: {
      transaction: { id: fixtureEvidence.parameters.seedTxId },
      index: fixtureEvidence.parameters.seedOutputIndex
    },
    collateral: { transaction: { id: '12'.repeat(32) }, index: collateralIndex }
  };
  const plan = createCardanoPreprodRealUtxoBindingPlan({
    action: 'initialize',
    roles,
    appliedValidatorIdentity
  });
  const boundTip = { hash: 'aa'.repeat(32), slot: 135700000 };
  const queriedUtxo = [
    { ...roles.seed, address: ownerAddress, value: { ada: { lovelace: '20000000' } } },
    { ...roles.collateral, address: ownerAddress, value: { ada: { lovelace: '5000000' } } }
  ];
  const utxoBindingEvidence = createCardanoPreprodRealUtxoBindingEvidence({
    plan,
    tipBefore: boundTip,
    tipAfter: boundTip,
    queriedUtxo
  });
  const unsignedCandidate = buildCardanoPreprodRealInitializeCandidate({
    appliedValidatorIdentity,
    utxoBindingEvidence,
    parameters,
    recoveryConfig,
    evaluationMode: false,
    mintBudget: { memory: '101167', steps: '30755345' }
  });
  const unsignedPreflight = createCardanoPreprodUnsignedInitializePreflight({
    candidate: unsignedCandidate,
    appliedValidatorIdentity,
    utxoBindingEvidence,
    parameters,
    recoveryConfig
  });

  const unsignedTx = Cardano.Transaction.from_hex(unsignedCandidate.transaction.cborHex);
  const bodyHash = Cardano.TransactionHash.from_bytes(blake2b(unsignedTx.body().to_bytes(), { dkLen: 32 }));
  const witnessSet = Cardano.TransactionWitnessSet.from_bytes(unsignedTx.witness_set().to_bytes());
  const vkeys = Cardano.Vkeywitnesses.new();
  vkeys.add(Cardano.make_vkey_witness(bodyHash, ownerPrivateKey));
  witnessSet.set_vkeys(vkeys);
  const signedTransactionCborHex = Cardano.Transaction.new(
    unsignedTx.body(),
    witnessSet,
    unsignedTx.auxiliary_data()
  ).to_hex();

  const witnessEvidence = createCardanoPreprodInitializeWalletWitnessEvidence({
    signedTransactionCborHex,
    unsignedCandidate,
    unsignedPreflight,
    appliedValidatorIdentity,
    utxoBindingEvidence,
    parameters,
    recoveryConfig
  });

  const currentTip = {
    hash: 'bb'.repeat(32),
    slot: unsignedCandidate.validity.lowerSlot + 60
  };
  const currentProtocolSnapshot = currentProtocolSnapshotAt(currentTip);
  const currentParameters = normalizeCardanoProtocolParameterSnapshot(currentProtocolSnapshot);

  return {
    appliedValidatorIdentity,
    utxoBindingEvidence,
    unsignedCandidate,
    unsignedPreflight,
    signedTransactionCborHex,
    witnessEvidence,
    currentProtocolSnapshot,
    currentParameters,
    currentTip,
    currentQueriedUtxo: queriedUtxo
  };
}

test('Cardano initialize pre-submit gate proves freshness without authorizing submission', () => {
  const input = fixture();
  const evidence = createCardanoPreprodInitializePreSubmitEvidence({
    ...input,
    recoveryConfig
  });
  assert.equal(evidence.checks.seedStillUnspent, true);
  assert.equal(evidence.checks.collateralStillUnspent, true);
  assert.equal(evidence.checks.validityIntervalCurrent, true);
  assert.equal(evidence.checks.walletWitnessEvidenceVerified, true);
  assert.equal(evidence.checks.currentProtocolSnapshotBoundAndReproducible, true);
  assert.equal(evidence.checks.currentProtocolSnapshotStableTipBound, true);
  assert.equal(evidence.checks.currentProtocolParametersBoundByDigest, true);
  assert.match(evidence.currentProtocolSnapshotSha256, /^[0-9a-f]{64}$/);
  assert.equal(evidence.currentProtocolSnapshot.parameters.maxValueSize, 5000);
  assert.equal(evidence.checks.signedTransactionSizeWithinCurrentMaximum, true);
  assert.equal(evidence.checks.signedExecutionUnitsWithinCurrentMaximum, true);
  assert.equal(evidence.checks.signedFeeCoversCurrentMinimum, true);
  assert.equal(evidence.checks.outputValueSizesWithinCurrentMaximum, true);
  assert.equal(evidence.checks.boundInputOutputShapeUnchanged, true);
  assert.equal(evidence.checks.completeCurrentInputValuesPreserved, true);
  assert.equal(evidence.ledgerInputSnapshot.source, 'read-only-ogmios-queryLedgerState/utxo');
  assert.deepEqual(evidence.ledgerInputSnapshot.tip, input.currentTip);
  assert.deepEqual(evidence.ledgerInputSnapshot.utxos.seed.value, { ada: { lovelace: '20000000' } });
  assert.deepEqual(evidence.ledgerInputSnapshot.utxos.collateral.value, { ada: { lovelace: '5000000' } });
  assert.equal(evidence.ledgerInputSnapshotSha256, hashCardanoEvidence(evidence.ledgerInputSnapshot));
  assert.match(evidence.currentProtocolParametersSha256, /^[0-9a-f]{64}$/);
  assert.equal(evidence.signedTransaction.bytes, Cardano.Transaction.from_hex(input.signedTransactionCborHex).to_bytes().length);
  assert.equal(evidence.signedTransaction.feeLovelace, input.unsignedCandidate.transaction.feeLovelace);
  assert.equal(evidence.signedTransaction.currentMinimumFeeLovelace, input.unsignedCandidate.transaction.feeLovelace);
  assert.equal(evidence.checks.preSubmitFreshnessGateComplete, true);
  assert.equal(evidence.checks.completePhaseOneValidated, false);
  assert.equal(evidence.liveActions.transactionSubmissionPerformed, false);
  assert.equal(evidence.liveActions.transactionSubmissionAuthorized, false);
  assert.match(evidence.preSubmitSha256, /^[0-9a-f]{64}$/);

  const verified = verifyCardanoPreprodInitializePreSubmitEvidence({
    evidence,
    ...input,
    recoveryConfig
  });
  assert.equal(verified.valid, true, verified.errors.join('; '));
});

test('Cardano initialize pre-submit evidence binds the exact current protocol-parameter set even when the transaction remains valid', () => {
  const input = fixture();
  const baseline = createCardanoPreprodInitializePreSubmitEvidence({
    ...input,
    recoveryConfig
  });
  const changedButCompatibleSnapshot = currentProtocolSnapshotAt(input.currentTip, {
    maxTxSize: snapshot.parameters.maxTxSize + 1
  });
  const changedButCompatibleParameters = normalizeCardanoProtocolParameterSnapshot(changedButCompatibleSnapshot);
  const rebound = createCardanoPreprodInitializePreSubmitEvidence({
    ...input,
    currentProtocolSnapshot: changedButCompatibleSnapshot,
    currentParameters: changedButCompatibleParameters,
    recoveryConfig
  });
  assert.notEqual(rebound.currentProtocolParametersSha256, baseline.currentProtocolParametersSha256);
  assert.notEqual(rebound.preSubmitSha256, baseline.preSubmitSha256);
  assert.equal(rebound.checks.signedFeeCoversCurrentMinimum, true);
  assert.equal(rebound.checks.completePhaseOneValidated, false);
});

test('Cardano initialize pre-submit gate fails closed if normalized parameters do not reproduce from the persisted snapshot', () => {
  const input = fixture();
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      currentParameters: Object.freeze({ ...input.currentParameters, maxTxSize: input.currentParameters.maxTxSize + 1 }),
      recoveryConfig
    }),
    /do not reproduce from the bound live protocol snapshot/
  );
});

test('Cardano initialize pre-submit gate fails closed without current maxValueSize evidence', () => {
  const input = fixture();
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      currentParameters: Object.freeze({ ...input.currentParameters, maxValueSize: null }),
      recoveryConfig
    }),
    /requires the current Cardano maxValueSize/
  );
});

test('Cardano initialize pre-submit gate fails closed if the current protocol snapshot is not bound to the freshness tip', () => {
  const input = fixture();
  const mismatchedSnapshot = currentProtocolSnapshotAt({
    hash: 'ef'.repeat(32),
    slot: input.currentTip.slot
  });
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      currentProtocolSnapshot: mismatchedSnapshot,
      currentParameters: normalizeCardanoProtocolParameterSnapshot(mismatchedSnapshot),
      recoveryConfig
    }),
    /protocol snapshot tip does not match the current stable Preprod tip/
  );
});

test('Cardano initialize pre-submit gate rejects coerced provider and snapshot slot values', () => {
  for (const slot of [String(fixture().currentTip.slot), true, 0n, null]) {
    const input = fixture();
    input.currentTip.slot = slot;
    assert.throws(
      () => createCardanoPreprodInitializePreSubmitEvidence({
        ...input,
        recoveryConfig
      }),
      /current stable Cardano Preprod tip/
    );
  }

  const input = fixture();
  input.currentProtocolSnapshot.tip.slot = String(input.currentTip.slot);
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      recoveryConfig
    }),
    /protocol snapshot tip does not match the current stable Preprod tip/
  );
});

test('Cardano initialize pre-submit gate fails closed if seed is spent or validity has expired', () => {
  const input = fixture();
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      recoveryConfig,
      currentQueriedUtxo: [input.currentQueriedUtxo[1]]
    }),
    /exactly the bound seed and collateral|seed UTxO/
  );

  const expiredTip = {
    hash: 'cc'.repeat(32),
    slot: input.unsignedCandidate.validity.upperSlot + 1
  };
  const expiredSnapshot = currentProtocolSnapshotAt(expiredTip);
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      currentProtocolSnapshot: expiredSnapshot,
      currentParameters: normalizeCardanoProtocolParameterSnapshot(expiredSnapshot),
      recoveryConfig,
      currentTip: expiredTip
    }),
    /expired/
  );
});

test('Cardano initialize pre-submit gate fails closed on current input datum or reference-script shape drift', () => {
  const input = fixture();

  const datumDrift = structuredClone(input.currentQueriedUtxo);
  datumDrift[0].datumHash = 'ab'.repeat(32);
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      recoveryConfig,
      currentQueriedUtxo: datumDrift
    }),
    /datum presence differs/
  );

  const scriptDrift = structuredClone(input.currentQueriedUtxo);
  scriptDrift[1].script = { language: 'plutus:v3', cbor: '40' };
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      recoveryConfig,
      currentQueriedUtxo: scriptDrift
    }),
    /reference-script presence differs/
  );
});

test('Cardano initialize pre-submit gate fails closed on current input value drift', () => {
  const input = fixture();
  const drifted = structuredClone(input.currentQueriedUtxo);
  drifted[0].value.ada.lovelace = '19999999';
  assert.throws(
    () => createCardanoPreprodInitializePreSubmitEvidence({
      ...input,
      recoveryConfig,
      currentQueriedUtxo: drifted
    }),
    /value differs|lovelace differs/
  );
});


test('Cardano pre-submit CLI normalizes the configured Ogmios endpoint to WebSocket transport', () => {
  const source = readFileSync(new URL('../scripts/check-cardano-preprod-initialize-presubmit.js', import.meta.url), 'utf8');
  assert.match(source, /normalizeCardanoOgmiosWebSocketUrl/);
  assert.match(source, /url:\s*normalizeCardanoOgmiosWebSocketUrl\(ogmiosUrl\)/);
});

test('Cardano pre-submit treats invalidHereafter upper slot as already expired',()=>{
  const input=fixture();
  const tip={hash:'ee'.repeat(32),slot:input.unsignedCandidate.validity.upperSlot};
  const currentProtocolSnapshot=currentProtocolSnapshotAt(tip);
  const currentParameters=normalizeCardanoProtocolParameterSnapshot(currentProtocolSnapshot);
  assert.throws(
    ()=>createCardanoPreprodInitializePreSubmitEvidence({
      ...input,recoveryConfig,currentTip:tip,currentProtocolSnapshot,currentParameters
    }),
    /validity interval has expired/
  );
});

test('Cardano presubmit refuses coercible and zero current tip identities',()=>{
 const input=fixture();
 for(const hash of [Object(input.currentTip.hash),{toString:()=>input.currentTip.hash},'00'.repeat(32)]) {
  assert.throws(()=>createCardanoPreprodInitializePreSubmitEvidence({...input,recoveryConfig,currentTip:{...input.currentTip,hash}}),/current stable Cardano/);
 }
});

test('Cardano presubmit does not accept coerced output-reference identity',()=>{
 const input=fixture();
 for(const edit of [u=>{u.index=String(u.index);},u=>{u.index=[u.index];},u=>{u.transaction.id=Object(u.transaction.id);},u=>{u.transaction.id={toString:()=>input.currentQueriedUtxo[0].transaction.id};}]) {
  const utxos=structuredClone(input.currentQueriedUtxo);edit(utxos[0]);
  assert.throws(()=>createCardanoPreprodInitializePreSubmitEvidence({...input,recoveryConfig,currentQueriedUtxo:utxos}),/invalid output reference/);
 }
});

test('Cardano pre-submit accepts valid uint32 output indices and rejects indices outside the ledger range',()=>{
 for(const collateralIndex of [0x10000,0xffffffff]) {
  const input=fixture({collateralIndex});
  const evidence=createCardanoPreprodInitializePreSubmitEvidence({...input,recoveryConfig});
  assert.equal(evidence.currentInputs.collateral.reference.index,collateralIndex);
  assert.equal(verifyCardanoPreprodInitializePreSubmitEvidence({
   evidence,...input,recoveryConfig
  }).valid,true);
 }

 const input=fixture();
 const invalidUtxo=structuredClone(input.currentQueriedUtxo);
 invalidUtxo[0].index=0x100000000;
 assert.throws(
  ()=>createCardanoPreprodInitializePreSubmitEvidence({
   ...input,recoveryConfig,currentQueriedUtxo:invalidUtxo
  }),
  /invalid output reference/
 );
});

import { prepareCardanoPreprodInitializeValidationPackage, verifyCardanoPreprodInitializeValidationPackage } from '../src/chains/cardano/preprod-initialize-validation-package.js';

test('initialize preparation integrates owner witness, fresh ledger and independent validator input', () => {
  const inputs = {...fixture(), recoveryConfig};
  const pack = prepareCardanoPreprodInitializeValidationPackage(inputs);
  assert.equal(pack.phaseOneInput.signedTransaction.cborHex, inputs.signedTransactionCborHex);
  assert.equal(pack.phaseOneInput.sources.preSubmitEvidenceSha256,pack.preSubmitEvidence.preSubmitSha256);
  assert.equal(pack.phaseOneInput.sources.witnessEvidenceSha256,pack.witnessEvidence.witnessEvidenceSha256);
  assert.equal(pack.preSubmitEvidence.witnessEvidenceSha256,pack.witnessEvidence.witnessEvidenceSha256);
  assert.equal(pack.completePhaseOneValidated,false);
  assert.equal(pack.transactionSubmissionAuthorized,false);
  assert.equal(verifyCardanoPreprodInitializeValidationPackage({package:pack,inputs}).valid,true);
});

test('initialize package owns immutable ledger snapshots independent of caller mutation', () => {
  const inputs = {...fixture(), recoveryConfig};
  const pack = prepareCardanoPreprodInitializeValidationPackage(inputs);
  const original = JSON.stringify(pack);
  inputs.currentQueriedUtxo[0].value.ada.lovelace = '1';
  inputs.currentProtocolSnapshot.parameters.maxValueSize = 1;
  assert.equal(JSON.stringify(pack),original);
  assert.throws(() => { pack.phaseOneInput.ledgerContext.utxos.seed.value.ada.lovelace = '1'; },TypeError);
  assert.throws(() => { pack.preSubmitEvidence.currentProtocolSnapshot.parameters.maxValueSize = 1; },TypeError);
});

test('initialize package rejects changed signed bytes, spent inputs, expired validity and rewritten receipt', () => {
  const inputs = {...fixture(), recoveryConfig};
  const pack = prepareCardanoPreprodInitializeValidationPackage(inputs);
  const badBytes = {...inputs,signedTransactionCborHex:'00'};
  assert.throws(() => prepareCardanoPreprodInitializeValidationPackage(badBytes),/wallet witness/);
  assert.throws(() => prepareCardanoPreprodInitializeValidationPackage({...inputs,currentQueriedUtxo:[]}),/current ledger/);
  const expired = {...inputs,currentTip:{...inputs.currentTip,slot:inputs.unsignedCandidate.validity.upperSlot}};
  expired.currentProtocolSnapshot = currentProtocolSnapshotAt(expired.currentTip);
  expired.currentParameters = normalizeCardanoProtocolParameterSnapshot(expired.currentProtocolSnapshot);
  assert.throws(() => prepareCardanoPreprodInitializeValidationPackage(expired));
  assert.equal(verifyCardanoPreprodInitializeValidationPackage({package:{...pack,transactionSubmissionAuthorized:true},inputs}).valid,false);
});

test('initialize package refuses rollback and same-slot fork relative to bound UTxO', () => {
  const inputs = {...fixture(), recoveryConfig};
  for (const currentTip of [
    {...inputs.currentTip,slot:inputs.utxoBindingEvidence.stableTip.slot-1},
    {hash:'ef'.repeat(32),slot:inputs.utxoBindingEvidence.stableTip.slot}
  ]) assert.throws(() => prepareCardanoPreprodInitializeValidationPackage({...inputs,currentTip}),/precede or contradict/);
});

test('offline initialize package CLI writes a reusable validator package and preserves existing receipts', async () => {
  const {mkdtemp,writeFile,readFile,rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {spawnSync} = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(),'ov-initialize-package-'));
  try {
    const input = join(dir,'inputs.json'), output = join(dir,'package.json');
    const raw = {...fixture(),recoveryConfig};
    delete raw.currentParameters;
    const inputs = JSON.parse(JSON.stringify(raw));
    await writeFile(input,JSON.stringify(inputs));
    const script = new URL('../scripts/prepare-cardano-preprod-initialize-validation-package.js',import.meta.url);
    const run = () => spawnSync(process.execPath,[script.pathname,'--input',input,'--output',output],{encoding:'utf8'});
    const success = run();
    assert.equal(success.status,0,success.stderr);
    const saved = await readFile(output,'utf8');
    const result = JSON.parse(saved);
    assert.equal(verifyCardanoPreprodInitializeValidationPackage({package:result,inputs}).valid,true);
    assert.equal(JSON.parse(success.stdout).packageSha256,result.packageSha256);
    assert.equal(run().status,1);
    assert.equal(await readFile(output,'utf8'),saved);
    await rm(output);
    if (process.env.OMEGAVAULT_TEST_REAL_SCALUS === '1') {
      const replay = spawnSync(process.execPath,[script.pathname,'--input',input,'--output',output,'--local-replay'],{encoding:'utf8'});
      assert.equal(replay.status,0,replay.stderr);
      const savedReplay = JSON.parse(await readFile(output,'utf8'));
      assert.equal(savedReplay.validatorSource,'installed-scalus');
      assert.equal(savedReplay.trial.acceptedByEmulator,true);
      assert.equal(savedReplay.transactionSubmissionPerformed,false);
      await rm(output);
    }
    await writeFile(input,JSON.stringify({...inputs,currentQueriedUtxo:[]}));
    assert.equal(run().status,1);
    await assert.rejects(readFile(output),{code:'ENOENT'});
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('initialize package derives protocol integers from JSON snapshot and rejects conflicting overrides', () => {
  const inputs = {...fixture(),recoveryConfig};
  const pack = prepareCardanoPreprodInitializeValidationPackage(inputs);
  const jsonInputs = {...inputs};
  delete jsonInputs.currentParameters;
  assert.deepEqual(prepareCardanoPreprodInitializeValidationPackage(JSON.parse(JSON.stringify(jsonInputs))),pack);
  assert.throws(() => prepareCardanoPreprodInitializeValidationPackage({...inputs,currentParameters:{...inputs.currentParameters,maxTxSize:1}}),/do not match/);
});

import { replayCardanoPreprodInitializeValidationPackage } from '../src/chains/cardano/preprod-initialize-validation-package.js';

function replayApi(result, captured) {
  return {
    Value: class { constructor(coin) { this.coin = coin; } },
    Utxo: class { constructor(txHash,index,address,value) { Object.assign(this,{txHash,index,address,value}); } },
    ProtocolParams: {fromBlockfrostJson: json => JSON.parse(json)},
    CardanoInfo: {preprod: () => ({protocolParams:{toBlockfrostJson: () => JSON.stringify({cost_models_raw:{}})},withProtocolParams: params => ({params})})},
    Emulator: {create: (_info, context) => {
      captured.context = context;
      return {submitTx: bytes => { captured.bytes = Buffer.from(bytes).toString('hex'); return result; }};
    }}
  };
}

test('package replay sends exact signed bytes and both captured UTxOs to a disposable local ledger', async () => {
  const inputs = {...fixture(), recoveryConfig};
  const captured = {};
  const result = await replayCardanoPreprodInitializeValidationPackage(inputs, {scalusApi:replayApi({isSuccess:true,txHash:inputs.unsignedCandidate.transaction.bodyHash},captured)});
  assert.equal(captured.bytes,inputs.signedTransactionCborHex);
  assert.equal(captured.context.slot,inputs.currentTip.slot);
  assert.equal(captured.context.utxos.length,2);
  assert.equal(result.validatorSource,'injected-test-api');
  assert.equal(result.completeCurrentPreprodPhaseOneValidated,false);
  assert.equal(result.transactionSubmissionPerformed,false);
  assert.equal(result.trial.acceptedByEmulator,true);
  assert.equal(result.packageSha256,result.validationPackage.packageSha256);
});

test('package replay preserves local rejection and rejects a mismatched accepted body hash', async () => {
  const inputs = {...fixture(), recoveryConfig};
  const result = await replayCardanoPreprodInitializeValidationPackage(inputs,{scalusApi:replayApi({isSuccess:false,errorRule:'FeeTooSmall',error:'fee rejected'}, {})});
  assert.equal(result.trial.acceptedByEmulator,false);
  assert.equal(result.trial.rejectedByRule,'FeeTooSmall');
  await assert.rejects(replayCardanoPreprodInitializeValidationPackage(inputs,{scalusApi:replayApi({isSuccess:true,txHash:'ff'.repeat(32)}, {})}),/differs from the exact prepared body/);
  const captured = {};
  await assert.rejects(replayCardanoPreprodInitializeValidationPackage({...inputs,currentQueriedUtxo:[]},{scalusApi:replayApi({isSuccess:true},captured)}));
  assert.equal(captured.context,undefined);
});

if (process.env.OMEGAVAULT_TEST_REAL_SCALUS === '1') {
  test('integrated package replay executes installed Scalus on the signed initialize fixture', async () => {
    const result = await replayCardanoPreprodInitializeValidationPackage({...fixture(),recoveryConfig});
    assert.equal(result.validatorSource,'installed-scalus');
    assert.equal(result.trial.acceptedByEmulator,true,JSON.stringify(result.trial));
    assert.equal(result.completeCurrentPreprodPhaseOneValidated,false);
    assert.equal(result.transactionSubmissionPerformed,false);
    if (result.trial.acceptedByEmulator) assert.equal(result.trial.localTransactionHash,result.validationPackage.phaseOneInput.signedTransaction.bodyHash);
    else assert.equal(typeof result.trial.rejectedByRule,'string');
    console.log('REAL_SCALUS_RESULT',JSON.stringify(result.trial));
  });
}
