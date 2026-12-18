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
