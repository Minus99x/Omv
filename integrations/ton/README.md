# TON native infrastructure candidate

Pinned direct dependency candidates: @ton/core 0.63.1, @ton/crypto 3.3.0, @ton/ton 16.3.0, @ton/sandbox 0.45.0. Canonical sources https://github.com/ton-org/ton-core , https://github.com/ton-org/ton-crypto , https://github.com/ton-org/ton , https://github.com/ton-blockchain/sandbox . Upstream manifests for current TON, core and Sandbox source declare MIT; exact published artifact licenses, crypto pin license, integrity, transitive lock and advisories are not yet independently verified. No upstream source copied; no custom cryptography or wallet bytecode.

The local-only runner uses WalletContractV4 and the TON transaction emulator, generates disposable keys, funds a test wallet with a Sandbox treasury, constructs and signs an external message, checks wallet sequence and internal message delivery, and attempts stale sequence and wrong signature rejection. No RPC endpoint or production key accepted. This is a candidate, not an executed TVM proof or recovery contract. Verify exact API behavior and exit codes during execution; fix discrepancies without weakening assertions.

Observed: Node v22.16.0, npm 10.9.2; npm test: 6 pass, 0 fail, 0 skipped (pure receipt/state-check tests). node --check local-smoke.mjs: success. npm view @ton/sandbox@0.40.0 version --fetch-retries=0 --fetch-timeout=5000: EAI_AGAIN for registry.npmjs.org; TON packages absent from matching npm cache. Exact source tag requests did not resolve; current source APIs were inspected. Native emulator run, lockfile and actual transaction evidence pending.

Acceptance: verify pinned package artifacts and advisories, install in isolation with lifecycle scripts disabled where feasible, record lockfile, run npm test and npm run test:native, retain output and independently inspect native execution trace. The emulator is not a public ledger; validate live protocol assumptions separately on an explicitly approved test environment. Implement chain-enforced owner enrollment, inactivity, guardian quorum, constrained recovery, veto and replay protections and UI before release.

## December 17 executed emulator evidence

The exact four npm packages were installed with lifecycle scripts disabled
and their installed manifests declare MIT. The new package-lock.json pins
their transitive dependencies and integrity. Installed packages retain their
license files. No upstream source or wallet bytecode is copied.

From this directory, `npm install --ignore-scripts --no-audit --no-fund`
installed 62 packages. `npm test` passed all six local receipt/state checks.
`npm run test:native` ran the actual upstream TVM emulator and exited 0.
The unchanged smoke runner's output is retained in native-evidence-20261217.json:
wallet sequence advanced to 1, recipient received a net 99,979,399 nanotons
(after the test wallet's transaction fees), and the emulator rejected the
replayed signed external message and a wrong-key signature without moving
recipient balance or advancing the sequence. The requested internal message
was 100,000,000 nanotons; the runner also checked that exact delivered message
value independently of net balance. Transaction hashes are emulator-local,
not public-chain receipts. Repeat with `npm ci --ignore-scripts` and
`npm run test:native` using fresh keys. This establishes wallet transaction
infrastructure only, not OmegaVault guardian/inactivity recovery.

Security gate: `npm audit --json` reports two high findings (direct
@ton/ton and its zod dependency; GHSA-mrhx-c7xc-m3w5 affecting zod <4.6.6).
The locked version is 3.25.76; @ton/ton 16.3.0 still declares ^3.21.4.
The registry reports no compatible fix. A forced incompatible major override
was not applied. This lock is for isolated disposable testing only; block
production until a compatible patched dependency is verified.

## Historical Tact recovery evidence (superseded local toolchain)

`contracts/omega_vault.tact` is original OmegaVault policy glue. It uses native
internal-message sender authentication, TVM time, a distinct address dictionary
(1–16 guardians), configurable M-of-N quorum, immutable receiver and principal,
owner-authorized funding, round-bound approvals, heartbeat reset, owner veto
and terminal recovery/cancellation. WalletContractV4 supplies upstream signing;
Tact generates the ABI, message codecs, contract cell and getter wrapper.

The historical parent commit 78ea5de1abe8b89b9d960f44abf4b06fffd9b824
used `npm ci --ignore-scripts --no-audit --no-fund` and
`npm run test:vault`. That revision compiles with pinned Tact 1.6.13 (MIT,
https://github.com/tact-lang/tact) and TypeScript 6.0.3 (Apache-2.0,
https://github.com/microsoft/TypeScript), then runs the upstream sandbox 0.45.0
(MIT) with fresh disposable Wallet V4 signing keys. All direct package pins
and registry integrity are in package-lock.json. Compiler and SDK package
license files remain intact. Generated build output is not committed;
`vault-ledger.test.mjs` compiles the actual program and consumes generated
codecs, not synthetic transaction objects.

The test transfers 1,000,000,000 nanotons in the native inbound message to
the immutable rescue account; the independently read recipient net balance
delta is 999,979,387 nanotons after recipient fees. Separate cancellation
returns the exact principal in an internal message to the owner. The receipt
file `vault-evidence-20261217.json` retains transaction hashes and the exact
contract abort codes for 16 distinct denials including pre-enrollment, wrong
signers, duplicate/stale approvals, premature recovery, threshold failure,
heartbeat-reset, closed-vault replay and unauthorized cancellation. These
are actual TVM emulator transactions, not public consensus receipts.

Limitations: the fixed principal only is recoverable; attached operating
gas and residual reserve are not swept on closure. Storage rent and eventual
account deletion/redeployment, gas exhaustion, alternate wallet versions,
queued-message ordering, wallet UI and live-validator execution require
separate qualification. Unique user-supplied salts distinguish vaults;
the test uses random salts. No mainnet use, existing wallet migration or
production security claim. Tact 1.6.13 is deprecated upstream; use this as
an isolated native policy proof pending supported compiler qualification.
The changed dependency audit (2026-12-17) reports one moderate and six high
findings (including the pre-existing zod issue, and compiler-only glob and
protobufjs paths via ipfs-unixfs). No forced incompatible overrides applied.
Block release until compatible tooling and runtime dependency remediation
and security review. The compiler is only used on local trusted source.


## Active native OmegaVault TON recovery — Tolk 1.5.0

The original policy has been migrated to the supported TON Tolk compiler
(`@ton/tolk-js@1.5.0`, MIT, https://github.com/ton-blockchain/tolk-js).
The package LICENSE was checked directly and integrity is pinned in the lock.
The deprecated Tact and TypeScript compiler dependencies are removed from the
active build; historical source and receipts remain intact. The wrapper uses
TON Core cell, address and dictionary primitives and Wallet V4 SDK signing.
Contract-specific message and state layouts are the only new serialization glue.

Reproduce: `npm ci --ignore-scripts --no-audit --no-fund`, then
`npm run test:vault`. Compiled code cell SHA-256 representation hash:
`ca1a2317a128a4ae3db20e4867a89e5ed45a1d3173bc4f8928a7e0c4b81a90cb`.
The TVM sandbox test confirms 11 successful signed lifecycle operations and
23 actual denied operations (including malformed enrollment configuration,
noncanonical initial state and unknown action), fixed 1 TON principal
delivery, 999979387 nanotons net recipient increase and exact principal
returned to owner on cancellation. See `tolk-vault-evidence-20261217.json`.
Only canonical StateInit generated from reviewed configuration is supported;
an arbitrary deployed contract/address is not evidence of valid enrollment.

The changed-lock audit reports two high findings (`@ton/ton` via `zod`);
the previous compiler-only paths are absent. No forced dependency overrides.
The existing SDK issue remains a production release blocker. The emulator
is not public validator consensus: wallet UI, asynchronous message ordering,
storage rent, gas reserve lifecycle, and independent security review remain
open. No live assets or external deployments were used.

### Wallet-facing native message review

`vault-intent.mjs` reconstructs the exact canonical Tolk deployment
address from the verified compiled code and initial storage. It validates
the immutable configuration and exposes reviewable owner, rescue address,
guardian set, threshold, inactivity and principal. Its enrollment and
active-state action builders use TON Core internal messages for the
selected role, exact round and fixed contract address. Recovery preflight
requires both inactivity and quorum; the contract remains the independent
authority, and a stale state read cannot bypass the native checks.
The helper does not sign or send. The UI/TON Connect transport still needs
installed-wallet verification, and trusted state reads must be obtained
from the intended local ledger.

All 11 successful signed Wallet V4 vault actions in `npm run test:vault`
now use these reviewed native message builders. Raw upstream messages still
exercise the 23 TVM denial cases (to avoid having the UI mask a contract
failure). The same suite rejects wrong deployment identity, unauthorized
wallet role, wrong reported destination and premature recovery at the
review layer. Exact new native receipts are retained in
`vault-intent-evidence-20261217.json`. Prior compiler migration evidence
remains intact. No new dependencies or production deployment.

### Verified native sandbox account reader (2026-12-18)

The shared `integrations/multichain/ton-policy.mjs` entry now exposes
`openVerifiedTonSandboxVault`. It requires an explicit native Sandbox
instance and canonical StateInit; for an active account it compares actual
code and complete immutable storage configuration, reads the real approval
dictionary and contract getter, checks transaction identity, native balance,
and sandbox time, rejects duplicate approvals, and prepares unsigned
role- and round-bound messages. It reopens both recovery and cancellation
terminal accounts without relying on the previous client session. The
original program and compiled code hash are unchanged.
No new dependencies: TON Core 0.63.1, Sandbox 0.45.0 and Tolk 1.5.0
retain their pinned MIT-licensed packages. The separate SDK audit blocker
described above remains; no production wallet release is claimed.

`npm run test:vault` passed two tests: 11 successful actual signed TVM
lifecycle operations, 23 native denials, exact 1,000,000,000 nanotons
delivered and 999,979,387 net recipient increase; separate read-only
client corruption fixtures reject noncanonical code and configuration,
not counted as chain transactions. The retained native receipts are
`vault-verified-client-evidence-20261218.json`. This remains isolated
emulator execution (not validator consensus), and the shared API deliberately
does not pretend to verify arbitrary public RPC, TON Connect wallet
transport, storage rent, or asynchronous network delivery.

### Detached Wallet V4 authorization (2026-12-18)

`prepareTonWalletReview`, exported by the multichain TON entry, uses the
pinned MIT-licensed TON SDK 16.3.0, Core 0.63.1 and Crypto 3.3.0. It binds
the native wallet address, public key, deployed V4 code and empty plugin
dictionary to the verified vault, current wallet seqno, exact round,
expiry, attached value, and fixed destination. The SDK supplies the actual
signing cell; the caller receives its BOC and returns a detached signature
without providing a secret key. The native SDK verifies the signature and
assembles the same transfer. The helper does not submit it. Fresh vault
state and wallet transaction identity are required again before releasing
the signed cell. Cancelled and consumed review sessions cannot be reused.

`node --test integrations/ton/vault-ledger.test.mjs` from repository root:
2 tests passed, including 11 wallet-signed positive TVM operations and 23
native policy denials; six additional wallet-review denials distinguish
wrong account key, wrong signer, cancellation, expiration, changed wallet
seqno and a heartbeat invalidating outstanding consent. All successful
operations reject reuse of the detached signing session. Fixed delivery was
1,000,000,000 nanotons (999,979,384 net after fees), and owner cancellation
returned the full principal. Exact native results are retained in
`vault-wallet-review-evidence-20261218.json`; the native program is unchanged.
This is V4 sandbox-only, not TON Connect integration, validator consensus
or a production release. The existing SDK audit blocker remains.

### Independent external Wallet V5R1 signing

The native review accepts either canonical Wallet V4 (existing default) or
explicit Wallet V5R1. V5R1 requires enabled public-key authentication,
the exact SDK-derived wallet ID and public key, empty extension dictionary,
and exact active code. Both versions bind the signed SDK cell, seqno,
expiry and verified vault state. Any extension is rejected because an
alternate authorization route is outside this review's assumptions.

The official Open Wallet Standard 1.4.5 native wallet derives Wallet V5R1
(not V4). Its default wallet ID matches the upstream SDK's default ID
in this sandbox only; no mainnet transactions or wallet services are
used. The public OWS adapter exports the exact cell hash, verifies the
signer through the TON SDK, and returns the signed cell. The application
does not receive secrets. Exact OWS upstream provenance and MIT notice
are retained at ../multichain/ows-signer.

`OMEGAVAULT_TON_OWS=1 node --test integrations/ton/vault-ledger.test.mjs`
passed both tests: 11 actual positive native TVM operations, 23 native
policy denials, stale and wrong signatures, and a live V5R1 wallet
extension install/removal proving that review denies the alternate
authorization while installed. Fixed principal 1,000,000,000 nanotons
was delivered (net recipient increase after fees recorded in
vault-ows-v5r1-evidence-20261218.json); owner cancel also returned the
principal. Default V4 regression also passed both tests. No new native
validator/TON Connect/production network verification is implied.

### Scoped SDK security dependency (2026-12-20)

The private JavaScript-only legacy sandbox keeps the full official `@ton/ton` 16.3.0 archive (MIT, npm gitHead `af9a10ceef90cc6c76d62a332fbf072509468aed`). Its declared Zod 3 range resolves to a release affected by [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). The lock now selects the exact patched `zod` 4.6.6 (MIT) only below `@ton/ton`. The installed release implements the one-argument record compatibility path in its original code; no SDK patch or modified novel logic is needed. `npm ci --ignore-scripts --no-audit`, `npm run test:sdk-validation` (loopback-only HTTP response fixture) and `npm run test:native` (ordinary TVM Wallet V4 boundary) are scoped dependency checks; the actual two-validator Phase A receipt remains in `../multichain/native-ton/native-helper-evidence-20261220.log`. Licenses from both exact installed packages are retained next to this README. This is not a general TypeScript compatibility statement: the historical package is private JavaScript, and the legacy SDK's v3-specific declaration files are not qualified against Zod 4. No novel tests were rerun. See `sdk-validation-evidence-20261220.log` for actual outputs.
