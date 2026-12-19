# Cosmos SDK family — native infrastructure candidate

Official CosmJS 0.37.0; exact upstream tag https://github.com/cosmos/cosmjs/tree/v0.37.0 ; Apache-2.0 https://github.com/cosmos/cosmjs/blob/v0.37.0/LICENSE . Both package manifests declare Apache-2.0. No upstream source copied; use the packages as dependencies. This is a candidate pin, not a production security recommendation. Verify registry integrity, advisories and transitive lock before release.

The smoke runner uses a disposable local genesis wallet, generates a recipient wallet, checks the chain ID, constructs a native bank MsgSend, delegates signing and broadcast to CosmJS, retrieves the indexed receipt and checks the recipient balance delta. Loopback is a local test guard, not proof that an endpoint is a local chain; never proxy this runner to a live network. Do not supply customer or production mnemonics.

Observed local execution: Node v22.16.0, npm 10.9.2; npm test (7 passed, 0 failed, mocked client); node --check local-smoke.mjs passed. npm view @cosmjs/stargate@0.37.0 dist.integrity --fetch-retries=0 --fetch-timeout=5000 failed EAI_AGAIN for registry.npmjs.org; no matching npm cache or gaiad, simd, wasmd, docker or podman executable found. No native dependency install, actual ledger or guardian/recovery execution occurred.

Acceptance: install verified pinned dependencies in an isolated directory, start a disposable local Cosmos SDK node with transaction indexing, fund a disposable genesis account, and run node local-smoke.mjs http://127.0.0.1:26657 CHAIN_ID PREFIX DENOM AMOUNT FEE GAS with its local-only mnemonic on stdin. Retain real receipt and balance delta; independently query the node. Add native rejection tests (including invalid signature, insufficient funds and replay). Verify each distinct target chain and supported message semantics separately. Complete on-chain recovery policy, cancellation, replay guards and UI before release. Never equate a mock test or a native bank transfer with completed recovery.

## December 17 native signing execution

Installed registered @cosmjs/proto-signing 0.37.0 and @cosmjs/stargate
0.37.0, both Apache-2.0, using `npm install --ignore-scripts --no-audit --no-fund`.
The new lockfile preserves exact versions and integrity. The integration test
adds the already resolved @cosmjs/crypto 0.37.1 and cosmjs-types 0.10.1
as explicit dev dependencies (both Apache-2.0). Retain upstream licenses
with distributed packages. npm audit --json returned zero known findings
on the lock at the time of this test; this is not an independent audit.

`node --test transfer.test.mjs signing.test.mjs` ran 8 tests, 8 passed,
0 failed; one uses a disposable HD wallet and actual CosmJS protobuf
transaction signing rather than a mocked signer. It decodes signed MsgSend
and AuthInfo, checks the intended recipient, amount, fee and sequence,
and rejects changed chain ID, key, sequence and recipient using the upstream
signature verifier. The other seven are existing mocked transport checks.
No Cosmos node is installed in this runtime; the native transaction was not
broadcast and no on-chain liquidity or recovery is demonstrated. Guardian
quorum, inactivity, veto and actual ownership transition remain unresolved.

## December 17: native fixed-destination delegated send

Official Gaia v29.2.1 Linux amd64, Apache-2.0
([release](https://github.com/cosmos/gaia/releases/tag/v29.2.1),
[license](https://github.com/cosmos/gaia/blob/v29.2.1/LICENSE)).
Downloaded the official binary and verified SHA-256
`ba91427613508982fd1360b83f35192f68c9656669a5c1693ee5a540bba8a461`
against the GitHub release asset digest before execution. The complete
CosmJS 0.37.0 packages and cosmjs-types 0.10.1 (Apache-2.0) are locked;
all native protobuf/signing primitives come from upstream dependencies.

`authorization.mjs` constructs native Cosmos x/authz SendAuthorization
with a single recipient allow-list, capped amount, explicit expiry and
owner-issued revocation. The `local-authz.mjs` test ran on a disposable
Gaia validator (chain ov-cosmos-local-1, genesis stake denomination),
using loopback-only RPC/P2P, no configured peers and disposable keys.
`authz-evidence-20261217.json` records independently queried transaction
hashes/heights, 1,000,000 stake-unit recipient delta, five confirmed
negative transactions (wrong destination, excess amount, ungranted
signer, consumed grant, revoked grant) and exact signed-byte replay
rejection. Do not confuse expiry (upper time limit) with inactivity.
This single-delegate mechanism is immediately executable and is **not**
canonical OmegaVault recovery: guardian quorum, inactivity, heartbeat
reset, and enforced vault custody/ownership transition are not provided.
Reproduce locally with `npm ci --ignore-scripts` and
`bash run-disposable.sh /path/to/verified/gaiad` using only disposable keys.

### Native guardian-quorum composition

`local-quorum-authz.sh` additionally uses the unmodified Gaia CLI to create
a native 2-of-2 guardian multisig and assign the single-recipient, capped
SendAuthorization to that account. Native multisig signatures are created
and combined by Gaia, not reimplemented in OmegaVault. Both signatures
were required on the actual local chain; a deliberately incomplete
assembled transaction was rejected by the validator's signature check
(code 4). With both signatures the wrong destination still failed in
x/authz (code 4). The correct destination received exactly 1,000,000
local stake units at height 32, hash
`4483DDDFBBFC336A99F7C42990760AB6319C3055E3CFCE0719C82C7EFF7C8431`.
Owner re-grant followed by native revocation at height 34 prevented a new
fully signed transfer (code 2). Actual indexed receipts and the validator
CheckTx error are retained in `quorum-evidence-20261217.log`. A separate
single-delegate test above proves spent grant / signed-byte replay denial.
The CLI's skip-signature-verification flag is used solely for intentionally
assembling a one-signature NEGATIVE fixture on the disposable validator;
it does not bypass the chain's signature verification.

**Remaining canonical gap:** quorum and fixed-destination authority compose
natively, and the owner can veto by revocation, but the grant is immediately
active. Native authz expiration is not an inactivity threshold and cannot
reset approvals on heartbeat. The owner retains the balance in a normal
account. A chain-native constrained policy (e.g. CosmWasm on a supported
deployment) is still required for canonical recovery, and no Cosmos chain
is marked complete by this experiment.

A fresh-genesis reproduction of the complete `run-disposable.sh` command
succeeded (exit 0) after requiring committed block height >= 2 and a nonempty
app hash before connecting CosmJS. Fresh receipts are retained alongside
the original results; the second quorum transfer was confirmed at height
18 with hash
`1DF29ACE2D2A3AC91DCCE7DD02716CB3955F11D02A8118EA75D0EE06C962FE44`.
The integration regression suite passed 11/11, including three new
authorization encoding/validation tests. No hosted runner or external
chain was used.

### Detached native direct-sign review for the CosmWasm vault

The shared multichain `openVerifiedCosmosVault` entry now exposes
`review(kind, actor, {publicKey, fee, ttlBlocks})`. It prepares a single
native SIGN_MODE_DIRECT message for the previously verified immutable
contract. It returns a fresh SignDoc copy for an external Cosmos signer;
`accept(response)` verifies the exact chain/account number, sequence,
contract/round, fee, expiry height, public key and native secp256k1 signature.
Before accepting, the adapter rechecks the native first block, installed
code/migration authority, policy, account and state; it refuses changed
reviews and returns signed TxRaw bytes without broadcasting. A later
submission must still use the native validator, whose contract and sequence
checks remain authoritative. No recovery coordinator or user keys are held.

The existing disposable Gaia harness now uses this review/sign/accept path
for successful guardian approvals, owner heartbeat, recovery and cancellation;
the deliberate native negative cases still bypass the UI to exercise the
contract. The retained earlier native ledger receipts are unchanged evidence
for the existing policy, not evidence that this new client path ran on Gaia.
Three focused tests with a real CosmJS external signer and controlled read
fixtures verify protobuf body, fee, timeout and signature, changed authority,
round, sequence, genesis, expiry and cancellation. This run did not execute
a new validator because the available isolated local network cannot bring
loopback up. The new detached path is therefore SDK-tested, ledger-unverified.
CosmJS amino/crypto 0.37.1 are now explicit runtime dependencies already
present in the locked tree (Apache-2.0); exact package versions, integrity
and existing licenses are retained.

### Independent OWS signer on disposable Gaia

After installing the separate lock at ../multichain/ows-signer, run
`OMEGAVAULT_COSMOS_OWS=1 bash integrations/cosmos/run-policy-disposable.sh /path/to/gaiad /path/to/policy.wasm`
from the repository root. The test imports only freshly generated disposable
validator/guardian mnemonics into the encrypted OWS test fixture; the expected
native Cosmos accounts must match the independent derivation. Setup, funding
and enrollment use the existing CosmJS signer; all successful reviewed
approval, reset, recovery and cancellation actions use actual OWS direct
signatures, validated against the exact native SignDoc and current vault.

New isolated Gaia v29.2.1 native execution confirmed 12 successful and 9
denied indexed transactions, including actual 1,000,000 stake payout,
heartbeat reset, owner cancellation and signed-byte replay denial. Wrong
external signer, changed SignDoc and consumed review were rejected before
broadcast. Recovery was confirmed at height 57:
77EF2F1ABD8F30B382DFEEA81B5DD601388FF189664063800E4DECA88D730841.
Evidence: omega-policy/gaia-ows-evidence-20261218.json. The locally compiled
Wasm used for this result was
065023c3fef64afc2f0d73b6b1761cd13169c2e0a7f2916d8fabecd48e32a8e1,
different from the earlier verified binary, now accepted and executed by
Gaia. Byte-for-byte reproducibility of the older binary is not established.
OWS 1.4.5 is pinned MIT, license and registry integrity retained in the
shared signer workspace. No external wallet browser or production network
scope is claimed.
