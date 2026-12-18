# OmegaVault multichain enrollment tools

Use Node 24. Run npm ci --ignore-scripts, npm test and npm audit in this directory.
The lockfile pins registry artifacts and integrity hashes. The ethers ws and tronweb semver overrides address audit findings. Recheck advisories before release.

checkDestinations accepts an array of {chain, address} and returns one canonical address or error per input. Bitcoin and Cardano use mainnet formats. XRPL uses classic addresses, Stellar uses G accounts and TRON uses base58. Network selection, destination tags, memos, account control and spendability require separate verification. Never transfer on a format check alone.

safeSignatureQuery prepares ERC-1271 eth_call data for an existing compatible Safe using sorted ECDSA signatures. The caller must verify network, contract, digest binding and actual on-chain response. No transaction is submitted. Recovery policy remains chain-specific.

## Direct upstream dependencies

- [@emurgo/cardano-serialization-lib-nodejs 17.0.0](https://www.npmjs.com/package/@emurgo/cardano-serialization-lib-nodejs/v/17.0.0) MIT
- [@mysten/sui 3.1.1](https://www.npmjs.com/package/@mysten/sui/v/3.1.1) Apache-2.0
- [@openzeppelin/contracts 5.6.1](https://www.npmjs.com/package/@openzeppelin/contracts/v/5.6.1) MIT
- [@safe-global/protocol-kit 8.0.13](https://www.npmjs.com/package/@safe-global/protocol-kit/v/8.0.13) MIT
- [@solana/kit 8.6.0](https://www.npmjs.com/package/@solana/kit/v/8.6.0) MIT
- [@stellar/stellar-sdk 17.5.0](https://www.npmjs.com/package/@stellar/stellar-sdk/v/17.5.0) Apache-2.0
- [bitcoinjs-lib 7.0.5](https://www.npmjs.com/package/bitcoinjs-lib/v/7.0.5) MIT
- [ethers 6.17.0](https://www.npmjs.com/package/ethers/v/6.17.0) MIT
- [tronweb 6.5.2](https://www.npmjs.com/package/tronweb/v/6.5.2) MIT
- [xrpl 6.0.0](https://www.npmjs.com/package/xrpl/v/6.0.0) ISC

## Wallet key proof

Call requestProof from enrollment.mjs with a trusted HTTPS origin, chain, network,
address and policyHash (64 lowercase hex digits). Retain the challenge object at
the relying party. The wallet signs the returned exact UTF-8 message. Ethereum
EOAs use personal_sign, Sui uses signPersonalMessage, Solana and Stellar use
Ed25519 message signatures. Pass hex for Ethereum, the SDK serialized string for
Sui and raw signature bytes for Solana or Stellar to consume. Only one successful
call per challenge is allowed, including concurrent requests. Expires in five minutes.
This is an in-memory proof of one signing key, not authorization for a multisig
account, Safe, ledger action or recovery. Multi-process deployments require an
atomic shared challenge store and server-side policy canonicalization.

prepareEnrollment in policy-session.mjs normalizes the participants, sorts the
guardian set and hashes the versioned policy. Use the returned canonical addresses
for message and submit. The status shows which nominated keys have been verified.
This does not change the recovery threshold or authorize transactions.

Additional offline key formats include TRON signed messages (TronWeb 6.5.2),
XDC EIP-191 EOA signatures, and XRPL classic account proofs via xrpl 6.0.0.
For XRPL pass an object with publicKey and signature hex over the UTF-8 challenge.
This checks key derivation only. Account flags, disabled master keys, signer
lists, regular keys and contract ownership require separate ledger checks.
Disposable fixtures use [ripple-keypairs 4.0.0](https://www.npmjs.com/package/ripple-keypairs/v/4.0.0)
under ISC. The pinned TypeScript 6.0.3 peer uses Apache-2.0.

## Bitcoin and Cardano enrollment

The local enrollment session also supports **Bitcoin mainnet P2WPKH** BIP-322
simple signatures and **Cardano mainnet payment-key** CIP-30 signData responses.
These are offline wallet ownership checks; no mainnet transaction is created
or broadcast. Bitcoin accepts canonical base64 witness signatures using
SIGHASH_ALL, not legacy BIP-137 signatures. Cardano accepts hex COSE_Sign1 and
COSE_Key in the `{signature,key}` shape; the signed protected address, raw
challenge, EdDSA algorithm and payment key hash must match. Multiple Cardano
base addresses sharing the same payment key cannot satisfy distinct guardian
positions. Script-controlled enrollment addresses, other Bitcoin script
types, and testnet formats are unsupported by this slice. Native recovery
policy, wallet-provider interoperability and ledger execution remain separate.

- [Bitcoin BIP-322](https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki);
  [bip322-js 4.0.1](https://www.npmjs.com/package/bip322-js/v/4.0.1), MIT,
  community implementation (not Bitcoin Core).
- [Cardano CIP-30](https://cips.cardano.org/cip/CIP-0030) and
  [CIP-8](https://cips.cardano.org/cip/CIP-0008);
  [EMURGO message signing 1.1.0](https://www.npmjs.com/package/@emurgo/cardano-message-signing-nodejs/v/1.1.0), MIT;
  reuse the already pinned serialization library 17.0.0, MIT.
- Disposable signing fixtures use [ecpair 3.0.2](https://www.npmjs.com/package/ecpair/v/3.0.2)
  and [@bitcoinerlab/secp256k1 1.2.0](https://www.npmjs.com/package/@bitcoinerlab/secp256k1/v/1.2.0), both MIT.
  All installed dependencies retain upstream notices and registry integrity in
  package-lock.json. No independent security audit of this integration is claimed.

Run `node --test utxo-proof.test.mjs enrollment.test.mjs policy-session.test.mjs`
from this directory. Uses fresh disposable keys, including alias, tamper,
wrong signer, network mismatch and single-consumption denial cases.

## Aptos and Polkadot native account integration

The shared enrollment session now verifies Aptos **legacy unrotated Ed25519**
accounts (full 32-byte addresses) and Polkadot **AccountId32, SS58 prefix 0**
accounts (typed sr25519 or Ed25519 signatures). Use raw UTF-8 challenge bytes,
Aptos `{publicKey,signature}` byte arrays, or Polkadot 65-byte typed signatures.
An address format or key derivation proof does not attest current on-chain
authority, a rotated authentication key, multisig or proxy rights.

- `aptos-native.mjs`: construct native `aptos_account::transfer` BCS transactions,
  expose exact SDK signing bytes, verify a supplied signature against the sender,
  and assemble signed transaction bytes. Chain ID, sequence, amount, recipient,
  gas and expiry are signed. Caller must obtain trusted current chain state.
- `substrate-native.mjs`: construct SCALE `balances.transferKeepAlive` v4
  extrinsics using caller-supplied v15 metadata, genesis hash, runtime versions
  and nonce; expose exact SDK signing bytes; validate and assemble typed
  signatures. Unsupported metadata versions/extensions fail closed. This slice
  uses immortal extrinsics and does not infer a current runtime or nonce.
- `native-account-transfer.test.mjs`: disposable-key enrollment, wrong signer,
  wrong policy/network, one-time consumption, SDK-decoded signed BCS/SCALE
  transfer fields, and rejection of altered recipient, amount, chain and nonce.
  The Polkadot v15 metadata fixture is from the pinned upstream types-support
  package; the genesis hash is intentionally synthetic. Tests are offline,
  not transaction broadcasts, consensus receipts or recovery confirmations.

Upstream pins (package tarball licenses verified, integrity in package-lock.json):

- [Aptos Labs TypeScript SDK 4.0.0](https://www.npmjs.com/package/@aptos-labs/ts-sdk/v/4.0.0)
  Apache-2.0. This version is deprecated by upstream, but its distributed
  LICENSE is Apache-2.0. Sampled newer 5.2.1, 6.0.0 and 7.1.2 tarballs
  contained the Innovation-Enabling Source Code License despite Apache-2.0
  package metadata; those releases are not used. The pinned version is an
  offline development dependency path, not a release security qualification.
- [Polkadot JS API 17.0.2](https://www.npmjs.com/package/@polkadot/api/v/17.0.2),
  types and types-support 17.0.2; keyring, util, util-crypto 14.0.3. All are
  Apache-2.0. Use the upstream codecs and crypto rather than implementing SCALE
  or signing primitives. Preserve package licenses and notices on distribution.

Run `node --test native-account-transfer.test.mjs` for the new paths.
Native validator execution, wallet-provider integration, submission/confirmation,
guardian enforcement, liveness, cancellation and actual recovery on either chain
remain unverified and are not supplied by these basic transfer adapters.

## TON Connect and Cosmos ADR-036 enrollment

`ton-cosmos-proof.mjs` integrates native proof formats with the shared
one-time policy session. TON Connect v2 uses the upstream TON Core
`StateInit` decoder, contract-address calculation and Ed25519 signature
verification. It supports **Wallet V4 R2, workchain 0, default wallet ID**
only, and matches the exact address, code hash, initial data and domain,
timestamp, network and policy challenge. Same-key alternate subwallet IDs
cannot qualify; other wallet versions and layers are unsupported. A proof of
the standard initial signing key is not a live account-state verification.
No actual extension has been tested. Protocol:
https://github.com/ton-blockchain/ton-connect/blob/main/spec/connect.md#address-proof-signature-ton_proof .

Cosmos supports canonical `cosmos` Bech32 account addresses with compressed
secp256k1 keys and the off-chain draft ADR-036 Amino `MsgSignData` envelope;
the SDK constructs and serializes the zero-fee, empty-chain sign document,
and verifies the signature against the exact challenge. The challenge itself
binds the selected network; ADR-036 is not a native recovery transaction.
Other prefixes, account types, wallet providers, current account authorization
and native Cosmos recovery enforcement remain unverified/unsupported.
https://github.com/cosmos/cosmos-sdk/blob/main/docs/architecture/adr-036-arbitrary-signature.md .

Pinned TON Core 0.63.1 and TON Crypto 3.3.0 (MIT; installed license files
verified), and CosmJS Amino, Encoding and Proto-signing 0.37.0 plus Crypto
0.37.1 (Apache-2.0; checked npm manifests and upstream tag LICENSE files).
TON 16.3.0 (MIT) is test-only to construct real Wallet V4 state init fixtures;
its known transitive zod advisory remains a release blocker for that SDK.
All registry integrity hashes are pinned. Both Sui and multichain package
workspaces must be installed before running shared tests, since the shared
session engine lives in Sui. Run `node --test ton-cosmos-proof.test.mjs`
from this directory. No on-chain submission or custody is supplied here.

The test-only TON SDK introduced an older zod resolution through its own
dependency range; the shared Safe/abitype optional peer accepts either major,
so pin the compatible patched zod 4.6.6 (MIT) at the workspace root to avoid
downgrading that peer. TON's incompatible zod 3 range remains isolated to
the test-only SDK, not a production approval.

## Solana SPL Token authorization — native SVM experiment

This is the next executable step after the preserved GitLab token-authority
candidate b2b4b285e7a8a597d235adc37df31aa6dabf31d1. It uses pinned Solana Kit
8.6.0 and upstream legacy SPL Token and System Program builders instead of
duplicating account codecs or signing primitives. The new development-only
dependencies are `@solana-program/token@0.16.0`,
`@solana-program/system@0.14.0` and `litesvm@1.6.4`, with integrity hashes
(including the native platform binary) in the lockfile. No existing dependency
resolution was replaced. The token and system npm provenance records identify
source commits 0bf90b7ca4891c99772015bb871eede29f978e0d and
8162fbe741d97a484ddb94f383e99ee3fd6636a5, respectively. LICENSE at each exact
source commit is Apache-2.0:
- https://github.com/solana-program/token/blob/0bf90b7ca4891c99772015bb871eede29f978e0d/LICENSE
- https://github.com/solana-program/system/blob/8162fbe741d97a484ddb94f383e99ee3fd6636a5/LICENSE
- LiteSVM npm package and platform binary declare MIT, while the exact
  source revision (npm gitHead a5b96c6d5ddee07e414b4588e5b91ed198e728a6,
  tag node-v1.6.4) root LICENSE and Rust workspace declare Apache-2.0:
  https://github.com/LiteSVM/litesvm/blob/a5b96c6d5ddee07e414b4588e5b91ed198e728a6/LICENSE .
  Preserve both declared notices; clarify the package/source metadata
  difference before distributing the native runtime. The runtime is
  development-only, not part of a distributed OmegaVault application.

`solana-quorum-experiment.mjs` binds the existing one-time scoped participant
proof to the explicit disposable token account, mint and multisig account.
It constructs native owner enrollment and quorum authority rotation
instructions with upstream codecs. It has no custody or network access.
The application helper restricts the intended recipient but **this is not a
native security boundary**.

Run `node --test solana-token-quorum.test.mjs` in this workspace after
installing both the Sui and multichain locks. The actual native SPL Token
program runs inside LiteSVM with signature and blockhash checks enabled;
all accounts are created by signed System/Token instructions (no state
injection). The receipt JSON retains 8 successful transactions and 8
denials, including incorrect owner, one signer, outsider, duplicate signer,
stale authority, immediate duplicate transaction and expired-blockhash replay. The separately read
token account owner becomes the selected rescue key; a subsequent signed
transfer takes the source from 100 to 0 and recipient from 0 to 100.

Critically, the same native quorum immediately rotates a separate token
account to an arbitrary third-party address. The native clock has not
advanced. Native SPL Token multisig therefore does **not** enforce
inactivity, resettable heartbeat, owner veto, or fixed destination.
This proves a native authorization building block and its limitation,
not a completed OmegaVault Solana recovery. A constrained native program,
its deployment and validator execution are still required. LiteSVM is a
native program emulator, not consensus evidence or a production receipt.
No live network, live assets or customer keys were used.
The changed-lock audit reports the existing two high TON/zod findings,
with no new findings attributed to the Solana packages. Do not treat this
as independent security qualification.
