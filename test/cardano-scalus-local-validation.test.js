import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cardano from '@emurgo/cardano-serialization-lib-nodejs';
import { createHash } from 'node:crypto';
import { blake2b } from '@noble/hashes/blake2.js';
import { hashCardanoEvidence } from '../src/chains/cardano/evidence-binding.js';
import { runCardanoScalusInitializeTrial } from '../src/chains/cardano/scalus-local-validation.js';

const ownerPrivateKey = Cardano.PrivateKey.from_normal_bytes(Uint8Array.from({ length: 32 }, () => 9));
const ownerKeyHash = ownerPrivateKey.to_public().hash();
const ownerAddress = Cardano.EnterpriseAddress.new(
  0, Cardano.Credential.from_keyhash(ownerKeyHash)
).to_address().to_bech32();
const ref = (id, index) => ({ transaction: { id: id.repeat(64) }, index });
const input = (id, amount) => ({ reference: ref(id, 0), address: ownerAddress, value: { ada: { lovelace: amount } }, datum: null, datumHash: null, script: null });
function serializedTransaction(outputLovelace='5000000', signingKey=ownerPrivateKey, networkId=0, {
  seedReference = ref('a', 0),
  collateralReference = ref('b', 0),
  lowerSlot = '100',
  upperSlot = '200'
} = {}) {
  const inputs=Cardano.TransactionInputs.new();
  inputs.add(Cardano.TransactionInput.new(
    Cardano.TransactionHash.from_hex(seedReference.transaction.id),seedReference.index
  ));
  const collateral=Cardano.TransactionInputs.new();
  collateral.add(Cardano.TransactionInput.new(
    Cardano.TransactionHash.from_hex(collateralReference.transaction.id),collateralReference.index
  ));
  const outputs=Cardano.TransactionOutputs.new();
  outputs.add(Cardano.TransactionOutput.new(
    Cardano.EnterpriseAddress.new(0,Cardano.Credential.from_keyhash(ownerKeyHash)).to_address(),
    Cardano.Value.new(Cardano.BigNum.from_str(outputLovelace))
  ));
  const body=Cardano.TransactionBody.new_tx_body(inputs,outputs,Cardano.BigNum.from_str('200000'));
  body.set_collateral(collateral);
  body.set_network_id(networkId === 0 ? Cardano.NetworkId.testnet() : Cardano.NetworkId.mainnet());
  body.set_validity_start_interval_bignum(Cardano.BigNum.from_str(lowerSlot));
  body.set_ttl(Cardano.BigNum.from_str(upperSlot));
  const requiredSigners=Cardano.Ed25519KeyHashes.new();
  requiredSigners.add(ownerKeyHash);
  body.set_required_signers(requiredSigners);
  const witnesses=Cardano.TransactionWitnessSet.new();
  const vkeys=Cardano.Vkeywitnesses.new();
  const bodyHash=Cardano.TransactionHash.from_bytes(blake2b(body.to_bytes(),{dkLen:32}));
  vkeys.add(Cardano.make_vkey_witness(bodyHash,signingKey));
  witnesses.set_vkeys(vkeys);
  return Object.freeze({
    signedTransactionCborHex:Cardano.Transaction.new(body,witnesses).to_hex(),
    unsignedTransactionBodyCborHex:body.to_hex()
  });
}
function fixture() {
  const transaction=serializedTransaction();
  const f = {
    signedTransactionCborHex: transaction.signedTransactionCborHex,
    preSubmitEvidence: {
      schema: 'omegavault.cardano.preprod-initialize-pre-submit-evidence.v3',
      network: 'preprod', action: 'initialize',
      checks: { preSubmitFreshnessGateComplete: true, walletWitnessEvidenceVerified: true, completePhaseOneValidated: false },
      liveActions: { transactionSubmissionAuthorized: false, transactionSubmissionPerformed: false },
      signedTransaction: {
        sha256: createHash('sha256').update(Buffer.from(transaction.signedTransactionCborHex,'hex')).digest('hex'),
        bytes: transaction.signedTransactionCborHex.length/2
      },
      unsignedTransactionBodyCborHex:transaction.unsignedTransactionBodyCborHex,
      validity: { lowerSlot: 100, upperSlot: 200 },
      currentTip: { hash: 'cd'.repeat(32), slot: 150 },
      ledgerInputSnapshot: {
        source: 'read-only-ogmios-queryLedgerState/utxo',
        tip: { hash: 'cd'.repeat(32), slot: 150 },
        utxos: { seed: input('a', '20000000'), collateral: input('b', '5000000') }
      }
    }
  };
  const e = f.preSubmitEvidence;
  e.ledgerInputSnapshotSha256 = hashCardanoEvidence(e.ledgerInputSnapshot);
  e.preSubmitSha256 = hashCardanoEvidence(Object.fromEntries(Object.entries(e).filter(([key]) => key !== 'preSubmitSha256')));
  return f;
}
function fakeScalus(result = { isSuccess: true, txHash: 'e'.repeat(64) }) {
  const calls = [];
  class Utxo { constructor(txHash, index, addr, value) { Object.assign(this, { txHash, index, addr, value }); } }
  class Value { constructor(coin) { this.coin = coin; } }
  return {
    calls,
    api: {
      Utxo, Value,
      CardanoInfo: { preprod: () => 'preprod-protocol-context' },
      Emulator: { create: (network, opts) => {
        calls.push({ network, opts });
        return { submitTx: bytes => { calls.push({ bytes: Buffer.from(bytes).toString('hex') }); return result; } };
      } }
    }
  };
}
function rebindSignedTransaction(inputs, transaction) {
  const signedTransactionCborHex=transaction.to_hex();
  const evidence=inputs.preSubmitEvidence;
  evidence.unsignedTransactionBodyCborHex=transaction.body().to_hex();
  evidence.signedTransaction.sha256=createHash('sha256')
    .update(Buffer.from(signedTransactionCborHex,'hex')).digest('hex');
  evidence.signedTransaction.bytes=signedTransactionCborHex.length/2;
  evidence.preSubmitSha256=hashCardanoEvidence(
    Object.fromEntries(Object.entries(evidence).filter(([key])=>key!=='preSubmitSha256'))
  );
  inputs.signedTransactionCborHex=signedTransactionCborHex;
}

test('offline gate sends exact immutable signed bytes with two bound UTxOs to a local Scalus-compatible emulator', async () => {
  const fake = fakeScalus();
  const inputs=fixture();
  const output = await runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fake.api });
  assert.equal(output.acceptedByEmulator, true);
  assert.equal(output.localTransactionHash, 'e'.repeat(64));
  assert.equal(fake.calls[0].network, 'preprod-protocol-context');
  assert.equal(fake.calls[0].opts.slot, 150);
  assert.equal(fake.calls[0].opts.utxos.length, 2);
  assert.equal(fake.calls[0].opts.utxos[0].txHash, 'a'.repeat(64));
  assert.equal(fake.calls[0].opts.utxos[1].txHash, 'b'.repeat(64));
  assert.equal(fake.calls[0].opts.utxos[0].value.coin, 20_000_000n);
  assert.equal(fake.calls[1].bytes, inputs.signedTransactionCborHex);
  assert.equal(output.authority.publicPreprodTransactionSubmitted, false);
  assert.equal(output.authority.completeCurrentPreprodPhaseOneValidated, false);
  assert.equal(output.authority.supportClaimAuthorized, false);
});

test('rejects a signed seed input substituted for the observed UTxO before emulator invocation', async () => {
  const inputs = fixture();
  rebindSignedTransaction(inputs, Cardano.Transaction.from_hex(
    serializedTransaction('5000000', ownerPrivateKey, 0, { seedReference: ref('c', 0) }).signedTransactionCborHex
  ));
  const fake = fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fake.api }),
    /seed input differs from the observed UTxO/
  );
  assert.equal(fake.calls.length, 0);
});

test('rejects a signed collateral input substituted for the observed UTxO before emulator invocation', async () => {
  const inputs = fixture();
  rebindSignedTransaction(inputs, Cardano.Transaction.from_hex(
    serializedTransaction('5000000', ownerPrivateKey, 0, { collateralReference: ref('d', 1) }).signedTransactionCborHex
  ));
  const fake = fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fake.api }),
    /collateral differs from the observed UTxO/
  );
  assert.equal(fake.calls.length, 0);
});

test('rejects signed validity bounds that differ from frozen freshness evidence', async () => {
  const inputs = fixture();
  rebindSignedTransaction(inputs, Cardano.Transaction.from_hex(
    serializedTransaction('5000000', ownerPrivateKey, 0, { lowerSlot: '120', upperSlot: '200' }).signedTransactionCborHex
  ));
  const fake = fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fake.api }),
    /validity interval differs from the evidence-bound interval/
  );
  assert.equal(fake.calls.length, 0);
});

test('does not project a fresh UTxO snapshot into a future transaction validity window', async () => {
  const inputs = fixture();
  inputs.preSubmitEvidence.validity.lowerSlot = 160;
  const transaction = Cardano.Transaction.from_hex(
    serializedTransaction('5000000', ownerPrivateKey, 0, { lowerSlot: '160', upperSlot: '200' }).signedTransactionCborHex
  );
  rebindSignedTransaction(inputs, transaction);
  const fake = fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({ ...inputs, simulatedSlot: 170, scalusApi: fake.api }),
    /ledger tip is outside the signed transaction validity interval/
  );
  assert.equal(fake.calls.length, 0);
});

test('emulator rejection is surfaced without claiming ledger validation or network activity', async () => {
  const fake = fakeScalus({ isSuccess: false, errorRule: 'FeeTooSmall', error: 'rejected' });
  const output = await runCardanoScalusInitializeTrial({ ...fixture(), scalusApi: fake.api });
  assert.equal(output.acceptedByEmulator, false);
  assert.equal(output.rejectedByRule, 'FeeTooSmall');
  assert.equal(output.localTransactionHash, null);
  assert.equal(output.authority.transactionSubmissionAuthorized, false);
});

test('rejects forged or altered signed transaction before invoking emulator', async () => {
  const fake = fakeScalus();
  await assert.rejects(() => runCardanoScalusInitializeTrial({ ...fixture(), signedTransactionCborHex: '84a0a0f4', scalusApi: fake.api }), /digest/);
  assert.equal(fake.calls.length, 0);
});

test('captured Scalus trial rejects a false transaction validity flag before emulator invocation', async () => {
  const inputs=fixture();
  const transaction=Cardano.Transaction.from_hex(inputs.signedTransactionCborHex);
  transaction.set_is_valid(false);
  rebindSignedTransaction(inputs,transaction);
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /validity flag must be true/
  );
  assert.equal(fake.calls.length,0);
});

test('captured Scalus trial rejects a VKey that does not match the required owner signer', async () => {
  const inputs=fixture();
  const wrongKey=Cardano.PrivateKey.from_normal_bytes(Uint8Array.from({length:32},()=>10));
  const alternate=Cardano.Transaction.from_hex(serializedTransaction('5000000',wrongKey).signedTransactionCborHex);
  rebindSignedTransaction(inputs,alternate);
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /does not match its required owner signer/
  );
  assert.equal(fake.calls.length,0);
});

test('captured Scalus trial rejects an owner signature for a changed transaction body', async () => {
  const inputs=fixture();
  const transaction=Cardano.Transaction.from_hex(inputs.signedTransactionCborHex);
  const changedBody=Cardano.Transaction.from_hex(
    serializedTransaction('6000000').signedTransactionCborHex
  ).body();
  const changed=Cardano.Transaction.new(
    changedBody,
    transaction.witness_set(),
    transaction.auxiliary_data()
  );
  rebindSignedTransaction(inputs,changed);
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /owner VKey signature is invalid/
  );
  assert.equal(fake.calls.length,0);
});

test('captured Scalus trial rejects a non-Preprod transaction body before emulator invocation', async () => {
  const inputs=fixture();
  const alternate=Cardano.Transaction.from_hex(serializedTransaction('5000000',ownerPrivateKey,1).signedTransactionCborHex);
  rebindSignedTransaction(inputs,alternate);
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /must target Preprod\/testnet network id 0/
  );
  assert.equal(fake.calls.length,0);
});

test('captured Scalus trial rejects a missing owner VKey witness before emulator invocation', async () => {
  const inputs=fixture();
  const transaction=Cardano.Transaction.from_hex(inputs.signedTransactionCborHex);
  const unsigned=Cardano.Transaction.new(
    transaction.body(),
    Cardano.TransactionWitnessSet.new(),
    transaction.auxiliary_data()
  );
  rebindSignedTransaction(inputs,unsigned);
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /exactly one required owner signer and one VKey witness/
  );
  assert.equal(fake.calls.length,0);
});

test('rejects a newly signed transaction body that differs from the frozen pre-submit body', async () => {
  const inputs=fixture();
  const alternate=serializedTransaction('6000000');
  inputs.signedTransactionCborHex=alternate.signedTransactionCborHex;
  inputs.preSubmitEvidence.signedTransaction.sha256=createHash('sha256')
    .update(Buffer.from(alternate.signedTransactionCborHex,'hex')).digest('hex');
  inputs.preSubmitEvidence.signedTransaction.bytes=alternate.signedTransactionCborHex.length/2;
  inputs.preSubmitEvidence.preSubmitSha256=hashCardanoEvidence(
    Object.fromEntries(Object.entries(inputs.preSubmitEvidence).filter(([key])=>key!=='preSubmitSha256'))
  );
  const fake=fakeScalus();
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api}),
    /body differs from frozen pre-submit transaction body/
  );
  assert.equal(fake.calls.length,0);
});

test('retains the non-captured v2 Scalus regression harness without treating it as frozen production evidence', async () => {
  const inputs=fixture();
  const evidence=inputs.preSubmitEvidence;
  evidence.schema='omegavault.cardano.preprod-initialize-pre-submit-evidence.v2';
  delete evidence.unsignedTransactionBodyCborHex;
  evidence.preSubmitSha256=hashCardanoEvidence(
    Object.fromEntries(Object.entries(evidence).filter(([key])=>key!=='preSubmitSha256'))
  );
  const fake=fakeScalus();
  const output=await runCardanoScalusInitializeTrial({...inputs,scalusApi:fake.api});
  assert.equal(output.acceptedByEmulator,true);
  assert.equal(output.authority.completeCurrentPreprodPhaseOneValidated,false);
});

test('requires captured legacy pre-submit evidence to be regenerated with the frozen-body schema', async () => {
  const inputs=fixture();
  inputs.preSubmitEvidence.schema='omegavault.cardano.preprod-initialize-pre-submit-evidence.v2';
  inputs.preSubmitEvidence.currentProtocolSnapshot={schemaVersion:2};
  inputs.preSubmitEvidence.preSubmitSha256=hashCardanoEvidence(
    Object.fromEntries(Object.entries(inputs.preSubmitEvidence).filter(([key])=>key!=='preSubmitSha256'))
  );
  await assert.rejects(
    () => runCardanoScalusInitializeTrial({...inputs,scalusApi:fakeScalus().api}),
    /Preprod initialize evidence v3 required/
  );
});

test('rejects pre-submit evidence that asserts submission or phase-one authority', async () => {
  for (const mutation of [
    x => { x.preSubmitEvidence.checks.completePhaseOneValidated = true; },
    x => { x.preSubmitEvidence.liveActions.transactionSubmissionAuthorized = true; },
    x => { x.preSubmitEvidence.liveActions.transactionSubmissionPerformed = true; },
    x => { x.preSubmitEvidence.checks.walletWitnessEvidenceVerified = false; }
  ]) {
    const inputs = fixture(); mutation(inputs);
    const e = inputs.preSubmitEvidence;
    e.preSubmitSha256 = hashCardanoEvidence(Object.fromEntries(Object.entries(e).filter(([key]) => key !== 'preSubmitSha256')));
    await assert.rejects(() => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fakeScalus().api }), /pre-submit boundary/);
  }
});

test('rejects mismatched ledger snapshot and input drift', async () => {
  for (const mutation of [
    x => { x.preSubmitEvidence.ledgerInputSnapshot.tip.slot = 151; },
    x => { x.preSubmitEvidence.ledgerInputSnapshot.utxos.seed.script = { cbor: '00' }; },
    x => { x.preSubmitEvidence.ledgerInputSnapshot.utxos.seed.value.ada.lovelace = '2.5'; },
    x => { x.preSubmitEvidence.ledgerInputSnapshot.utxos.seed.value.foo = {}; },
    x => { x.preSubmitEvidence.ledgerInputSnapshot.utxos.collateral.reference = structuredClone(x.preSubmitEvidence.ledgerInputSnapshot.utxos.seed.reference); },
    x => { x.preSubmitEvidence.ledgerInputSnapshot.utxos.seed.address = 'addr1mainnet'; }
  ]) {
    const inputs = fixture(); mutation(inputs);
    await assert.rejects(() => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fakeScalus().api }));
  }
});

test('rejects malformed byte length and slot intervals, preserves deterministic simulated slot', async () => {
  for (const [label,mutation] of [
    ['byte length',x => { x.preSubmitEvidence.signedTransaction.bytes += 1; }],
    ['slot interval',x => { x.preSubmitEvidence.validity.upperSlot = 100; }],
    ['simulated slot',x => { x.simulatedSlot = 1.5; }]
  ]) {
    const inputs = fixture(); mutation(inputs);
    await assert.rejects(() => runCardanoScalusInitializeTrial({ ...inputs, scalusApi: fakeScalus().api }), undefined, label);
  }
  const fake = fakeScalus({ isSuccess: false, error: 'ExpiredValidityInterval' });
  const output = await runCardanoScalusInitializeTrial({ ...fixture(), simulatedSlot: 199, scalusApi: fake.api });
  assert.equal(fake.calls[0].opts.slot, 199);
  assert.equal(output.acceptedByEmulator, false);
});

test('refuses unrecognized emulator result rather than treating any truthy value as accepted', async () => {
  await assert.rejects(() => runCardanoScalusInitializeTrial({ ...fixture(), scalusApi: fakeScalus({ isSuccess: 'yes' }).api }), /recognized validation result/);
  await assert.rejects(() => runCardanoScalusInitializeTrial({ ...fixture(), scalusApi: fakeScalus({ isSuccess: true }).api }), /local transaction hash/);
});

test('Scalus gate rejects slots outside the evidence-bound validity interval before emulator invocation', async () => {
  for (const slot of [99, 200, 201]) {
    const fake = fakeScalus();
    await assert.rejects(
      () => runCardanoScalusInitializeTrial({ ...fixture(), simulatedSlot: slot, scalusApi: fake.api }),
      /outside the evidence-bound validity interval/
    );
    assert.equal(fake.calls.length, 0, `emulator invoked for out-of-range slot ${slot}`);
  }
  for (const slot of [100, 149]) {
    // These slots satisfy the transaction validity interval but predate the
    // immutable UTxO snapshot taken at ledger tip 150. No historical replay.
    const fake = fakeScalus();
    await assert.rejects(
      () => runCardanoScalusInitializeTrial({ ...fixture(), simulatedSlot: slot, scalusApi: fake.api }),
      /cannot precede the evidence-bound ledger tip/
    );
    assert.equal(fake.calls.length, 0, 'historically inconsistent slot reached Scalus');
  }
  for (const slot of [150, 199]) {
    const fake = fakeScalus();
    const output = await runCardanoScalusInitializeTrial({ ...fixture(), simulatedSlot: slot, scalusApi: fake.api });
    assert.equal(output.simulatedSlot, slot);
    assert.equal(output.acceptedByEmulator, true);
    assert.equal(fake.calls[0].opts.slot, slot);
  }
});

test('Scalus gate rejects malformed ledger tips before emulator invocation', async () => {
  for (const [label, tip] of [
    ['all-zero hash', { hash:'0'.repeat(64), slot:150 }],
    ['malformed hash', { hash:'bad', slot:150 }],
    ['negative slot', { hash:'cd'.repeat(32), slot:-1 }],
    ['fractional slot', { hash:'cd'.repeat(32), slot:150.5 }]
  ]) {
    const inputs = fixture();
    inputs.preSubmitEvidence.currentTip = tip;
    inputs.preSubmitEvidence.ledgerInputSnapshot.tip = structuredClone(tip);
    inputs.preSubmitEvidence.ledgerInputSnapshotSha256 = hashCardanoEvidence(inputs.preSubmitEvidence.ledgerInputSnapshot);
    inputs.preSubmitEvidence.preSubmitSha256 = hashCardanoEvidence(Object.fromEntries(Object.entries(inputs.preSubmitEvidence).filter(([key]) => key !== 'preSubmitSha256')));
    const fake = fakeScalus();
    await assert.rejects(() => runCardanoScalusInitializeTrial({ ...inputs, scalusApi:fake.api }), /ledger tip hash or slot invalid/, label);
    assert.equal(fake.calls.length, 0, `${label} reached emulator`);
  }
  const fake = fakeScalus();
  const result = await runCardanoScalusInitializeTrial({ ...fixture(), scalusApi:fake.api });
  assert.equal(result.acceptedByEmulator, true);
});
