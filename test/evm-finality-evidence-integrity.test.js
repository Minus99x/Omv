import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getNetwork } from '../src/chains/network-registry.js';
import { createEvmBlockFinalityEvidence, evmFinalityMatchesProof } from '../src/chains/evm/finality-evidence.js';

const TX = '0x' + '11'.repeat(32);
const RECEIPT_HASH = '0x' + '22'.repeat(32);
const FINALIZED_HASH = '0x' + '33'.repeat(32);
const WRONG_HASH = '0x' + '44'.repeat(32);
function proofFor(networkId, kind = 'native-recovery') {
  const network = getNetwork(networkId);
  return {
    success: true, networkRef: network.id, chainId: network.chainId, transactionRef: TX,
    bindingSha256: 'a'.repeat(64),
    binding: { kind, sha256: 'a'.repeat(64),
      contextSha256: 'b'.repeat(64), deploymentVerificationSha256: 'c'.repeat(64) }
  };
}
function args(networkId = 'xdc:apothem') {
  const network = getNetwork(networkId);
  return {
    networkId, proof: proofFor(networkId), observedChainIdHex: network.chainIdHex,
    receipt: { status: '0x1', transactionHash: TX, blockNumber: '0x2a', blockHash: RECEIPT_HASH },
    receiptBlock: { number: '0x2a', hash: RECEIPT_HASH },
    finalizedBlock: { number: '0x2b', hash: FINALIZED_HASH },
    observedAt: '2026-10-14T18:00:00Z'
  };
}
const digest = value => {
  function stable(x) {
    if (Array.isArray(x)) return x.map(stable);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map(key => [key, stable(x[key])]));
    return x;
  }
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
};
function rehash(evidence, replacements) {
  const { sha256: _old, ...core } = evidence;
  const changed = { ...core, ...replacements };
  return { ...changed, sha256: digest(changed) };
}

test('XDC recovery evidence requires receipt-height canonical block and finalized-tag head', () => {
  const a = args();
  const evidence = createEvmBlockFinalityEvidence(a);
  assert.equal(evidence.schema, 'omegavault.evm-finality-evidence.v2');
  assert.equal(evidence.status, 'finalized');
  assert.equal(evidence.method, 'finalized-tag');
  assert.equal(evidence.receipt.canonicalBlockHash, RECEIPT_HASH);
  assert.equal(evidence.receipt.canonicalBlockNumber, '42');
  assert.equal(evmFinalityMatchesProof(evidence, a.proof, { networkId: a.networkId, kind: 'native-recovery' }), true);
});

test('an apparently successful XDC receipt cannot be finalized without canonical block observation', () => {
  const a = args();
  delete a.receiptBlock;
  assert.throws(() => createEvmBlockFinalityEvidence(a), /canonical receipt-block observation/);
});

test('XDC finality rejects receipt block hash and height substitution', () => {
  for (const receiptBlock of [
    { number: '0x2a', hash: WRONG_HASH },
    { number: '0x2b', hash: RECEIPT_HASH },
    { number: 'bad', hash: RECEIPT_HASH },
    { number: '0x2a', hash: '0xdead' }
  ]) {
    assert.throws(() => createEvmBlockFinalityEvidence({ ...args(), receiptBlock }),
      /canonical block|receiptBlock/);
  }
});

test('XDC same-height finalized head must be exactly the receipt block', () => {
  assert.throws(() => createEvmBlockFinalityEvidence({
    ...args(), finalizedBlock: { number: '0x2a', hash: WRONG_HASH }
  }), /Finalized head hash contradicts/);
  const a = args();
  const evidence = createEvmBlockFinalityEvidence({
    ...a, finalizedBlock: { number: '0x2a', hash: RECEIPT_HASH }
  });
  assert.equal(evmFinalityMatchesProof(evidence, a.proof, { networkId: a.networkId, kind: 'native-recovery' }), true);
});

test('rehashing forged receipt canonicality or method cannot bypass the XDC evidence matcher', () => {
  const a = args();
  const original = createEvmBlockFinalityEvidence(a);
  const forgedReceipt = rehash(original, { receipt: {
    ...original.receipt, canonicalBlockHash: WRONG_HASH
  } });
  const forgedMethod = rehash(original, { method: 'confirmations' });
  const forgedFinalizedHeight = rehash(original, { finality: {
    ...original.finality, finalizedBlockNumber: '41'
  } });
  const forgedVersion = rehash(original, { schema: 'omegavault.evm-finality-evidence.v1' });
  for (const forged of [forgedReceipt, forgedMethod, forgedFinalizedHeight, forgedVersion]) {
    assert.equal(evmFinalityMatchesProof(forged, a.proof, {
      networkId: a.networkId, kind: 'native-recovery'
    }), false);
  }
});

test('EVM finality matcher rejects a digest-rewritten consensus model substitution', () => {
  for (const networkId of ['xdc:apothem', 'ethereum:sepolia']) {
    const a = args(networkId);
    const evidence = createEvmBlockFinalityEvidence(a);
    assert.equal(evmFinalityMatchesProof(evidence, a.proof, {
      networkId, kind: 'native-recovery'
    }), true);
    const substituted = rehash(evidence, { model: 'confirmations' });
    assert.equal(evmFinalityMatchesProof(substituted, a.proof, {
      networkId, kind: 'native-recovery'
    }), false, `${networkId} must enforce its configured finality model`);
  }
});

test('Sepolia requires finalized-tag evidence and rejects confirmation-only history', () => {
  const a = args('ethereum:sepolia');
  const options = { networkId: a.networkId, kind: 'native-recovery' };
  const evidence = createEvmBlockFinalityEvidence(a);
  assert.equal(evidence.method, 'finalized-tag');
  assert.equal(evmFinalityMatchesProof(evidence, a.proof, options), true);
  for (const number of ['0x2b', '0xffff']) {
    assert.throws(() => createEvmBlockFinalityEvidence({
      ...a, finalizedBlock: null, latestBlock: { number, hash: FINALIZED_HASH }
    }), /requires evidence from the finalized block tag/);
  }
  const legacy = rehash(evidence, { method: 'confirmations', finality: {
    finalizedBlockNumber: null, finalizedBlockHash: null,
    headBlockNumber: '43', confirmations: '2', requiredConfirmations: 2
  }});
  assert.equal(evmFinalityMatchesProof(legacy, a.proof, options), false);
  assert.throws(() => createEvmBlockFinalityEvidence({
    ...a, finalizedBlock: { number: '0x29', hash: FINALIZED_HASH }
  }), /newer than the finalized chain head/);
  assert.throws(() => createEvmBlockFinalityEvidence({
    ...a, receiptBlock: { number: '0x2a', hash: WRONG_HASH }
  }), /not bound to the observed canonical block/);
  assert.throws(() => createEvmBlockFinalityEvidence({
    ...a, finalizedBlock: { number: '0x2a', hash: WRONG_HASH }
  }), /Finalized head hash contradicts/);
});

test('finality verifier rejects evidence bound to another network, recovery proof, or recovery kind', () => {
  const a = args();
  const evidence = createEvmBlockFinalityEvidence(a);
  for (const proof of [
    { ...a.proof, transactionRef: WRONG_HASH },
    { ...a.proof, networkRef: 'ethereum:sepolia' },
    { ...a.proof, chainId: 'ethereum' }
  ]) {
    assert.equal(evmFinalityMatchesProof(evidence, proof, {
      networkId: a.networkId, kind: 'native-recovery'
    }), false);
  }
  assert.equal(evmFinalityMatchesProof(evidence, a.proof, {
    networkId: a.networkId, kind: 'erc20-recovery'
  }), false);
});

test('finality verifier rejects coercible proof transaction identities without invoking hooks', () => {
  const a = args();
  const evidence = createEvmBlockFinalityEvidence(a);
  let coercions = 0;
  const proof = {
    ...a.proof,
    transactionRef: {
      toString() { coercions += 1; return TX; },
      valueOf() { coercions += 1; return TX; }
    }
  };
  assert.equal(evmFinalityMatchesProof(evidence, proof, {
    networkId: a.networkId, kind: 'native-recovery'
  }), false);
  assert.equal(coercions, 0);
});

test('XDC finality creation and verification reject noncanonical UTC observation timestamps', () => {
  const source=args();
  const evidence=createEvmBlockFinalityEvidence(source);
  for(const observedAt of [
    '2026-02-30T18:00:00Z',
    '2026-10-14T18:00:00+00:00',
    '2026-10-14',
    '2026-10-14T18:00:00',
    '2026-10-14T18:00:00.1234Z',
    '2026-13-14T18:00:00Z'
  ]) {
    assert.throws(()=>createEvmBlockFinalityEvidence({...source,observedAt}),/canonical UTC timestamp/);
    const forged=rehash(evidence,{observedAt});
    assert.equal(evmFinalityMatchesProof(forged,source.proof,{
      networkId:source.networkId,kind:'native-recovery'
    }),false,observedAt);
  }
  assert.equal(evmFinalityMatchesProof(
    createEvmBlockFinalityEvidence({...source,observedAt:'2026-10-14T18:00:00.123Z'}),
    source.proof,{networkId:source.networkId,kind:'native-recovery'}
  ),true);
});

test('XDC matcher rejects internally inconsistent proof binding even with unchanged finality evidence', () => {
  const source=args();
  const evidence=createEvmBlockFinalityEvidence(source);
  for(const forgedProof of [
    {...source.proof,binding:{...source.proof.binding,sha256:'d'.repeat(64)}},
    {...source.proof,binding:{...source.proof.binding,contextSha256:'bad'}},
    {...source.proof,binding:{...source.proof.binding,deploymentVerificationSha256:null}},
    {...source.proof,bindingSha256:null}
  ]) {
    assert.equal(evmFinalityMatchesProof(evidence,forgedProof,{
      networkId:source.networkId,kind:'native-recovery'
    }),false);
  }
});

test('EVM finality preserves canonical extended-year ISO timestamps at supported clock extremes', () => {
  const extreme=new Date(8640000000000*1000).toISOString();
  const a=args();
  const evidence=createEvmBlockFinalityEvidence({...a,observedAt:extreme});
  assert.equal(evidence.observedAt,extreme);
  assert.equal(evmFinalityMatchesProof(evidence,a.proof,{
    networkId:a.networkId,kind:'native-recovery'
  }),true);
});

test('EVM finality matcher accepts canonical JSON transport while rejecting hidden proof metadata',()=>{
 const a=args();
 const original=createEvmBlockFinalityEvidence(a);
 const plain=JSON.parse(JSON.stringify(original));
 assert.equal(evmFinalityMatchesProof(plain,a.proof,{networkId:a.networkId,kind:'native-recovery'}),true);
 const extra={...plain,unverifiedRpcClaim:'trusted'};
 assert.equal(evmFinalityMatchesProof(extra,a.proof,{networkId:a.networkId,kind:'native-recovery'}),false);
 const hidden={...plain};
 Object.defineProperty(hidden,'invisible',{enumerable:false,value:'RPC-provider-override'});
 assert.equal(evmFinalityMatchesProof(hidden,a.proof,{networkId:a.networkId,kind:'native-recovery'}),false);
 const nested={...plain,receipt:{...plain.receipt}};
 Object.defineProperty(nested.receipt,Symbol('hidden'),{enumerable:false,value:true});
 assert.equal(evmFinalityMatchesProof(nested,a.proof,{networkId:a.networkId,kind:'native-recovery'}),false);
});

test('EVM finality matcher never runs accessor-backed values during integrity checks or checksum verification',()=>{
 const a=args(),original=createEvmBlockFinalityEvidence(a);
 let reads=0;
 const attacks=[
  ['top-level transaction identity',record=>record,'transactionRef'],
  ['receipt hash',record=>record.receipt,'blockHash'],
  ['finality head',record=>record.finality,'finalizedBlockHash'],
  ['top-level checksum',record=>record,'sha256']
 ];
 for(const [label,target,key] of attacks){
  const proof={...original,receipt:{...original.receipt},finality:{...original.finality}};
  const holder=target(proof), value=holder[key];
  Object.defineProperty(holder,key,{enumerable:true,get(){reads++;return value;}});
  assert.equal(evmFinalityMatchesProof(proof,a.proof,{
   networkId:a.networkId,kind:'native-recovery'
  }),false,label);
 }
 assert.equal(reads,0,'none of the untrusted accessors may be invoked');
});

test('EVM receipt finality requires the canonical JSON-RPC status quantity, not truthy synthetic claims',()=>{
 const a=args();
 assert.equal(createEvmBlockFinalityEvidence(a).receipt.status,'success');
 for(const status of [true,1,1n,'1','0x01','0X1','0x0','0x2',false,{},null]){
  assert.throws(()=>createEvmBlockFinalityEvidence({
   ...a,receipt:{...a.receipt,status}
  }),/does not report success/,String(status));
 }
});
