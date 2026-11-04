import { createHash } from 'node:crypto';
import { getNetwork } from '../network-registry.js';
import { DEFAULT_FINALITY_POLICIES } from '../finality.js';

const HASH_32 = /^0x[0-9a-f]{64}$/i;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function normalizeHash(value, label) {
  if (typeof value !== 'string' || !HASH_32.test(value)) throw new TypeError(`${label} must be a 32-byte 0x-prefixed hash.`);
  return value.toLowerCase();
}

const MAX_EVM_QUANTITY = (1n << 256n) - 1n;

function quantity(value, label) {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new TypeError(`${label} must be non-negative.`);
    if (value > MAX_EVM_QUANTITY) throw new TypeError(`${label} exceeds uint256.`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative safe integer.`);
    return BigInt(value);
  }
  if (typeof value === 'string' &&
      (/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/.test(value) || /^(0|[1-9]\d*)$/.test(value))) {
    const parsed = BigInt(value);
    if (parsed < 0n) throw new TypeError(`${label} must be non-negative.`);
    if (parsed > MAX_EVM_QUANTITY) throw new TypeError(`${label} exceeds uint256.`);
    return parsed;
  }
  if (typeof value === 'string' && (/^0x/i.test(value) || /^\d/.test(value))) {
    throw new TypeError(`${label} must be a canonical EVM quantity.`);
  }
  throw new TypeError(`${label} must be an integer-like EVM quantity.`);
}

function canonicalUtcObservation(value) {
  if (typeof value !== 'string' ||
      !/^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 19) === value.slice(0, 19);
}

function receiptSucceeded(status) {
  // eth_getTransactionReceipt encodes EIP-658 success as the JSON-RPC quantity
  // 0x1. A JS boolean, number or decimal string is not an RPC success proof.
  // Reject alternate representations before they can be silently promoted
  // into a finalized receipt.
  return status === '0x1';
}

function policyForNetwork(networkRef) {
  return Object.values(DEFAULT_FINALITY_POLICIES).find(policy => policy.networkRef === networkRef) ?? null;
}

function validateProofBinding(proof, network) {
  if (proof?.success !== true) throw new Error('Finality evidence requires a successful recovery proof.');
  if (proof.networkRef !== network.id || proof.chainId !== network.chainId) throw new Error('Recovery proof belongs to a different EVM network.');
  if (typeof proof.bindingSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(proof.bindingSha256)) throw new TypeError('Recovery proof requires a binding SHA-256 digest.');
  if (proof.binding?.sha256 !== proof.bindingSha256) throw new Error('Recovery proof binding digest is inconsistent.');
  if (typeof proof.binding?.contextSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(proof.binding.contextSha256)) throw new TypeError('Recovery proof requires a proof-context digest.');
  if (typeof proof.binding?.deploymentVerificationSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(proof.binding.deploymentVerificationSha256)) throw new TypeError('Recovery proof requires a deployment-verification digest.');
  return normalizeHash(proof.transactionRef, 'proof.transactionRef');
}

export function createEvmBlockFinalityEvidence({
  networkId,
  proof,
  observedChainIdHex,
  receipt,
  receiptBlock = null,
  finalizedBlock = null,
  latestBlock = null,
  observedAt
}) {
  const network = getNetwork(networkId);
  if (!network || network.rpcProtocol !== 'evm-json-rpc') throw new TypeError('EVM finality evidence requires a registered EVM JSON-RPC network.');
  const policy = policyForNetwork(network.id);
  if (!policy || policy.model !== 'evm-block') throw new Error('This finality evidence builder supports evm-block policies only.');
  if (typeof observedChainIdHex !== 'string' ||
      observedChainIdHex.toLowerCase() !== String(network.chainIdHex).toLowerCase())
    throw new Error('Observed EVM chain ID does not match the selected network.');
  if (!canonicalUtcObservation(observedAt)) throw new TypeError('observedAt must be a canonical UTC timestamp.');

  const transactionRef = validateProofBinding(proof, network);
  if (!receiptSucceeded(receipt?.status)) throw new Error('Transaction receipt does not report success.');
  const receiptTx = normalizeHash(receipt?.transactionHash, 'receipt.transactionHash');
  if (receiptTx !== transactionRef) throw new Error('Finality receipt belongs to a different recovery transaction.');
  const receiptBlockHash = normalizeHash(receipt?.blockHash, 'receipt.blockHash');
  const receiptBlockNumber = quantity(receipt?.blockNumber, 'receipt.blockNumber');
  // The receipt alone is not proof that its block is still canonical.
  // Caller must provide an independently requested eth_getBlockByNumber
  // observation at the receipt's height, not a second copy of the receipt.
  if (!receiptBlock) throw new Error('Finality evidence requires a canonical receipt-block observation.');
  const canonicalReceiptHeight = quantity(receiptBlock.number, 'receiptBlock.number');
  const canonicalReceiptHash = normalizeHash(receiptBlock.hash, 'receiptBlock.hash');
  if (canonicalReceiptHeight !== receiptBlockNumber || canonicalReceiptHash !== receiptBlockHash) {
    throw new Error('Recovery receipt is not bound to the observed canonical block.');
  }

  let method;
  let confirmationCount = null;
  let finalizedBlockNumber = null;
  let finalizedBlockHash = null;
  let headBlockNumber = null;

  const finalizedTagRequired = policy.target?.finalizedBlockTag === true || policy.target?.finalizedBlockTagPreferred === true;
  const confirmationsRequired = Number(policy.target?.confirmations ?? 0);

  if (finalizedTagRequired) {
    if (!finalizedBlock) throw new Error('This EVM finality policy requires evidence from the finalized block tag.');
    finalizedBlockNumber = quantity(finalizedBlock.number, 'finalizedBlock.number');
    finalizedBlockHash = normalizeHash(finalizedBlock.hash, 'finalizedBlock.hash');
    if (finalizedBlockNumber < receiptBlockNumber) throw new Error('Recovery transaction block is newer than the finalized chain head.');
    if (finalizedBlockNumber === receiptBlockNumber && finalizedBlockHash !== receiptBlockHash) {
      throw new Error('Finalized head hash contradicts recovery receipt block.');
    }
    if (finalizedBlockNumber !== receiptBlockNumber && finalizedBlockHash === receiptBlockHash) {
      throw new Error('Finalized head reuses receipt block hash at a different height.');
    }
    method = 'finalized-tag';
  } else if (confirmationsRequired > 0) {
    if (!latestBlock) throw new Error('This EVM finality policy requires a latest-block observation for confirmation counting.');
    headBlockNumber = quantity(latestBlock.number, 'latestBlock.number');
    if (headBlockNumber < receiptBlockNumber) throw new Error('Latest EVM block is older than the recovery receipt block.');
    confirmationCount = headBlockNumber - receiptBlockNumber + 1n;
    if (confirmationCount < BigInt(confirmationsRequired)) throw new Error(`Recovery transaction has fewer than ${confirmationsRequired} required confirmations.`);
    method = 'confirmations';
  } else {
    throw new Error('EVM finality policy has no implemented finality requirement.');
  }

  const core = Object.freeze({
    schema: 'omegavault.evm-finality-evidence.v2',
    chainId: network.chainId,
    networkRef: network.id,
    chainIdHex: String(network.chainIdHex).toLowerCase(),
    model: policy.model,
    method,
    transactionRef,
    proofBindingSha256: proof.bindingSha256.toLowerCase(),
    proofContextSha256: proof.binding.contextSha256.toLowerCase(),
    deploymentVerificationSha256: proof.binding.deploymentVerificationSha256.toLowerCase(),
    receipt: Object.freeze({
      blockNumber: receiptBlockNumber.toString(),
      blockHash: receiptBlockHash,
      canonicalBlockNumber: canonicalReceiptHeight.toString(),
      canonicalBlockHash: canonicalReceiptHash,
      status: 'success'
    }),
    finality: Object.freeze({
      finalizedBlockNumber: finalizedBlockNumber?.toString() ?? null,
      finalizedBlockHash,
      headBlockNumber: headBlockNumber?.toString() ?? null,
      confirmations: confirmationCount?.toString() ?? null,
      requiredConfirmations: confirmationsRequired || null
    }),
    observedAt,
    status: 'finalized'
  });
  return Object.freeze({ ...core, sha256: digest(core) });
}

// Evidence supplied to the matcher is untrusted, even when its SHA-256 is
// internally self-consistent. Data accessors can change values between the
// policy checks and JSON canonicalization, while hidden fields evade hashing.
function exactOwnDataFields(value, fields) {
  if(value===null || typeof value!=='object' || Array.isArray(value) ||
     (Object.getPrototypeOf(value)!==Object.prototype && Object.getPrototypeOf(value)!==null)) return false;
  const keys=Reflect.ownKeys(value);
  if(keys.length!==fields.length || keys.some(key=>typeof key!=='string' || !fields.includes(key))) return false;
  return fields.every(key=>{
    const descriptor=Object.getOwnPropertyDescriptor(value,key);
    return descriptor!==undefined && descriptor.enumerable===true &&
      Object.hasOwn(descriptor,'value');
  });
}

function exactFinalityEvidenceShape(evidence){
  return exactOwnDataFields(evidence,[
    'schema','chainId','networkRef','chainIdHex','model','method',
    'transactionRef','proofBindingSha256','proofContextSha256',
    'deploymentVerificationSha256','receipt','finality','observedAt',
    'status','sha256'
  ]) && exactOwnDataFields(evidence.receipt,[
    'blockNumber','blockHash','canonicalBlockNumber','canonicalBlockHash','status'
  ]) && exactOwnDataFields(evidence.finality,[
    'finalizedBlockNumber','finalizedBlockHash','headBlockNumber',
    'confirmations','requiredConfirmations'
  ]);
}

export function evmFinalityMatchesProof(evidence, proof, { networkId, kind }) {
  const network = getNetwork(networkId);
  if (!network || !evidence || !proof) return false;
  // Fail before reading any untrusted evidence field, and before the canonical
  // digest walks the record. Neither getters nor hidden metadata are proof.
  if (!exactFinalityEvidenceShape(evidence)) return false;
  if (proof?.success !== true) return false;
  if (proof.networkRef !== network.id || proof.chainId !== network.chainId) return false;
  if (typeof proof.transactionRef !== 'string' || !HASH_32.test(proof.transactionRef)) return false;
  if (proof?.binding?.kind !== kind) return false;
  if (typeof proof.bindingSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(proof.bindingSha256) ||
      proof.binding?.sha256 !== proof.bindingSha256 ||
      typeof proof.binding.contextSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(proof.binding.contextSha256) ||
      typeof proof.binding.deploymentVerificationSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(proof.binding.deploymentVerificationSha256)) return false;
  if (evidence.schema !== 'omegavault.evm-finality-evidence.v2' || evidence.status !== 'finalized') return false;
  if (evidence.networkRef !== network.id || evidence.chainId !== network.chainId) return false;
  if (evidence.chainIdHex !== String(network.chainIdHex).toLowerCase()) return false;
  // A checksum is not an independent ledger proof. Reject internally
  // inconsistent or policy-incompatible evidence even when re-hashed.
  const policy = policyForNetwork(network.id);
  if (!policy || policy.model !== 'evm-block' || evidence.model !== policy.model ||
      evidence.receipt?.status !== 'success') return false;
  try {
    const receiptHeight = quantity(evidence.receipt.blockNumber, 'receipt.blockNumber');
    if (quantity(evidence.receipt.canonicalBlockNumber, 'receipt.canonicalBlockNumber') !== receiptHeight) return false;
    if (normalizeHash(evidence.receipt.blockHash, 'receipt.blockHash') !==
        normalizeHash(evidence.receipt.canonicalBlockHash, 'receipt.canonicalBlockHash')) return false;
    const needsFinalized = policy.target?.finalizedBlockTag === true ||
      policy.target?.finalizedBlockTagPreferred === true;
    if (needsFinalized) {
      if (evidence.method !== 'finalized-tag') return false;
      const height = quantity(evidence.finality?.finalizedBlockNumber, 'finalizedBlockNumber');
      const hash = normalizeHash(evidence.finality?.finalizedBlockHash, 'finalizedBlockHash');
      const receiptHash = normalizeHash(evidence.receipt.blockHash, 'receipt.blockHash');
      if (height < receiptHeight || (height === receiptHeight && hash !== receiptHash) ||
          (height !== receiptHeight && hash === receiptHash)) return false;
    } else {
      const required = Number(policy.target?.confirmations ?? 0);
      if (!Number.isSafeInteger(required) || required < 1 || evidence.method !== 'confirmations') return false;
      const head = quantity(evidence.finality?.headBlockNumber, 'headBlockNumber');
      const count = quantity(evidence.finality?.confirmations, 'confirmations');
      if (head < receiptHeight || count !== head - receiptHeight + 1n || count < BigInt(required) ||
          evidence.finality?.requiredConfirmations !== required) return false;
    }
  } catch { return false; }
  if (evidence.transactionRef !== proof.transactionRef.toLowerCase()) return false;
  if (evidence.proofBindingSha256 !== proof.bindingSha256) return false;
  if (evidence.proofContextSha256 !== proof.binding?.contextSha256) return false;
  if (evidence.deploymentVerificationSha256 !== proof.binding?.deploymentVerificationSha256) return false;
  if (!canonicalUtcObservation(evidence.observedAt)) return false;
  if (typeof evidence.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(evidence.sha256)) return false;
  const { sha256, ...unsigned } = evidence;
  try { return digest(unsigned) === sha256; }
  catch { return false; }
}
