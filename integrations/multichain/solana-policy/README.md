# Native Solana OmegaVault recovery review

This program escrows native lamports in a program-owned account. The initial
account and owner must both sign; guardian keys must be distinct. On-chain
Clock governs the inactivity threshold, heartbeat resets approval bitmap and
round; recovery requires a guardian signer, current round, elapsed time and
M-of-N distinct approvals. The immutable destination is checked against the
actual writable receiver. Owner cancellation returns principal to the owner.
Closed state is retained in a rent-exempt account, preventing fresh replay.
No arbitrary program call or external service is authorized.

## Upstream pins and reproduction

Agave CLI 2.3.13, Apache-2.0, official release archive:
https://github.com/anza-xyz/agave/releases/tag/v2.3.13
SHA-256 c43539ebdf6942472e8b87635d6ea55f428a51e3d0219f7b6f720fc6b19fade0.
Platform-tools v1.48 official archive observed SHA-256
a9d3157f937d5f6faf4321a35a8035e0f827114a663b0150db492e893ec27597.
The SDK crate solana-program 2.2.1 (Apache-2.0) and Borsh 1.5.7
(MIT OR Apache-2.0) are pinned in Cargo.toml and Cargo.lock, resolved
from Agave's v2.3.13 release lock, retaining registry checksums.
Use upstream release tooling, no vendored primitives. Shared npm workspace:
LiteSVM 1.6.4, @solana/kit 8.6.0, @solana-program/system 0.14.0.
Upstream packages retain their original licenses and notices.

Build with the official platform tools installed:
`cargo-build-sbf --skip-tools-install --no-rustup-override --arch v1 --manifest-path integrations/multichain/solana-policy/Cargo.toml --sbf-out-dir /tmp/omega-solana -- --locked`
Then (workspace dependencies installed from lock):
`node integrations/multichain/solana-policy/ledger-check.mjs /tmp/omega-solana/omega_solana_policy.so`.
No program signing key or compiled ELF is committed.
Actual build completed; optional post-processing downloaded Criterion but
failed TLS certificate verification; SDK warning about unresolved syscall
symbols was independently resolved by native LiteSVM executing the ELF.
The program ran with real SDK-signed transactions, signature and blockhash
checks on. Eight successful and twelve program-denied receipts, plus signed
replay rejection. Actual recovery delta 1,000,000 lamports; owner cancellation
returned the same principal. All hashes and denials in evidence-20261218.json.

The earlier LiteSVM result is executable SBF in the in-process Solana VM,
not a full validator or live deployment. The newer full-validator run is below. The LiteSVM test advances the emulator clock explicitly.
Only the enrolled principal is released; unsolicited surplus and rent reserve
remain in terminal state. Upgrade authority must be irrevocably removed in a
future deployment; that deployment and installed-wallet integration are not
verified. No SPL token or NFT recovery claim.

The reusable Node SDK client (`client.mjs`) builds the exact unsigned
enrollment and lifecycle instructions, separating ABI construction from signing
or submission. The native test now imports it and independently confirms
enrollment, heartbeat, recovery and cancellation again; see
evidence-client-20261218.json. LiteSVM and @solana/kit are MIT,
@solana-program/system is Apache-2.0. The browser wallet and production
submission/confirmation layer remain unimplemented.

## Full disposable-validator integration

The new runner uses the same pinned Agave CLI archive, verifies its SHA-256,
requires a loopback-only network namespace with no external routes, uses a
fresh temporary home and ledger, disables external metrics by supplying empty
SOLANA_METRICS_CONFIG (upstream metrics/src/metrics.rs), and loads compiled SBF
in genesis with upgrades disabled. There is no public-RPC fallback. Run:

    bash integrations/multichain/solana-policy/run-validator-disposable.sh AGAVE_ARCHIVE COMPILED_ELF

The client uses actual validator block time, signed SDK transactions, RPC
signature status, independently fetched transaction metadata, and native
account balance/state queries. This is stronger evidence than the earlier
LiteSVM proof, but still a disposable single-node local ledger, not mainnet,
wallet extension, or audit.

December 18 full-validator run: 8 confirmed and 12 program-denied transaction receipts, plus the exact signed replay submission rejected by simulation and a fresh replay denied by the program. The independent RPC balance delta was 1,000,000 lamports, with recovery signature 4BPSHDyKygrYVVfZmvFb2DkXwQxfFqDTH5PrSgBDYkDdqmhDyqX7K2a9XAiPw1XGiCxmY8DPi8Kkaw3TwJeNjgrq at slot 144. The owner cancellation returned the principal at slot 148. See evidence-validator-20261218.json and validator-20261218.log. The validator was stopped and the temporary ledger deleted.

### Verified application reader (LiteSVM)

The application-facing `verified-vault.mjs` builds unsigned actions only
after reading the native account and comparing all enrolled fields, owner,
destination, full guardian list, threshold, delay and principal against a
trusted enrollment record. It uses Solana Kit 8.6.0 (MIT) account codecs and
PDA derivation; minimal state glue matches the pinned Borsh program ABI
and the solana-loader-v3-interface 3.0.0 upgradeable-loader layout already
pinned in Cargo.lock. It checks the actual ProgramData address, executable
program and loader owners, absent upgrade authority and exact loaded ELF
hash. Time, quorum, approvals, terminal state and rent reserve come from
the native VM. No signing or submission occurs in the reader.

The unchanged SBF artifact matches the previously confirmed validator
ELF SHA-256 35406adb96f0623b4909c01147027c2d42c4b0a7e7bdd2226bda14cb2e14d68d.
The changed reader was exercised with actual signed native LiteSVM
operations using `node solana-policy/ledger-check.mjs
solana-policy/target/sbpfv1-solana-solana/release/omega_solana_policy.so`
from integrations/multichain. Eight successful native receipts and 12
program denials, signed replay rejection, heartbeat reset, fixed 1,000,000
lamports payout and cancellation; independently reopened terminal accounts,
wrong program hash and wrong expected destination rejected by the client.
Evidence: `evidence-verified-client-20261218.json`. No new dependency.
This adapter is explicitly restricted to the native isolated VM; RPC
deployment verification, independent wallet and full-validator execution
of this changed client remain unverified. Prior validator evidence remains
intact.

### Detached actor and fee-payer signatures in the native sandbox

The verified immutable program reader exposes `review(kind, actor, payer)`
using public addresses only. Solana Kit compiles the exact v0 transaction
with the native VM's blockhash and account metas, including the fixed payout
account. Each detached signer receives an independent copy of the compiled
message. The adapter checks the exact signer set, unchanged message and
native Ed25519 signature with Kit, rechecks the native state and blockhash,
and requires all signatures before returning a single-use signed transaction.
It does not store a key or broadcast. The VM remains the native authorization
boundary. No external wallet or validator RPC compatibility is implied.

The ledger test uses independent native SDK actor and payer signatures for
six lifecycle transactions (first approval, heartbeat, both new-round
approvals, recovery and cancellation). It refuses under-signed completion,
a real wrong-key signature, modified bytes, duplicate signature, changed
eligibility and stale blockhash. Actual SBF execution with signature and
blockhash validation enabled confirmed 8 transactions and denied 12 program
negative cases, with a 1,000,000-lamport fixed-destination payout and no
second transfer. Fresh evidence is in `evidence-detached-20261218.json`.
Same ELF SHA-256 and unchanged MIT Solana Kit 8.6.0 / MIT LiteSVM
1.6.4; no new dependency. The changed detached adapter ran in LiteSVM,
not on the previous standalone Agave validator; that independent proof
remains unchanged and is not attributed to this modified client.

### Independent external OWS signer

Install the separate exact lock at ../ows-signer and append `--ows` to
the existing LiteSVM ledger-check command. The OWS path uses its native
wallet for every successful enrollment, actor and fee payer signature; the
same immutable vault reader checks the policy, review snapshot and native
signatures before composing the transaction. The native VM confirms eight
successful actions and denies twelve invalid actions. The retained
evidence-ows-20261218.json is the new isolated native SVM execution, not a
validator or production network result. The previous Agave validator evidence
remains unchanged. See ../ows-signer/README.md for the license and limits.

### Detached application authorization against the real Agave validator (Dec 19)

`rpc-vault.mjs` checks the separately pinned local genesis, executable
program/ProgramData account, absent upgrade authority and reviewed ELF digest,
then reads the actual vault and Clock sysvar together through the native RPC.
It validates all stored policy fields, native rent reserve, owner/guardian
role, round, inactivity and quorum before compiling exact unsigned v0
transactions. The enrollment review requires a separate owner, new vault
account and fee payer signature set; subsequent reviews require the actor
and payer. No key material or broadcast is accepted by the reader.
The native Kit signatures and blockhash validity/height checks are repeated
before accepting or assembling a single-use reviewed transaction. This is
only for the isolated loopback validator; the RPC and enrollment record are
trusted local inputs, not independent remote endpoint authentication.

Agave 2.3.13's test-validator initializes a ProgramData authority even when
`--bpf-program` is used. The launcher now assigns a disposable real authority
and invokes the official CLI `program set-upgrade-authority --final`; the
application refuses any remaining authority, including a default pubkey.
The same existing reviewed ELF is executed without rebuilding.

Executed from integrations/multichain:
```sh
bash solana-policy/run-validator-disposable.sh /tmp/agave-2.3.13.tar.bz2 \
  solana-policy/target/sbpfv1-solana-solana/release/omega_solana_policy.so --ows
```

Eight actual validator-confirmed detached OWS 1.4.5 transactions (including
both enrollments), twelve native program denials and unchanged principal
after replay. The real native RPC verified a 1,000,000-lamport recovery to
the fixed recipient, independent owner cancellation, heartbeat reset and
closed terminal accounts. Wrong genesis, program hash, expected policy,
wrong-key and modified signatures, duplicate acceptance and stale reviews
were refused by the application. Actual receipts and output:
`evidence-validator-ows-20261219.json`, `validator-ows-20261219.log`.
The exact recovery signature is
`2tNkDybc7g9ZESYEZmXD3koy8bdpgAjotJQaijheoxBj8VSenhHkA1RGsncnoFR3HvjpNu5XFP1D66bxGWEm3hwz`.
The official @solana/sysvars 8.6.0 (MIT, original Solana Labs notice preserved
in its package) was already locked transitively; now explicitly pinned for
the upstream Clock decoder. Its unchanged tarball integrity is
`sha512-oAIVThVcZr2qDwdvc3Fx+CKCbG1d4VwwRDXbu/tDKVDUIZXDWoTP//BX0u1FimkuirMHHW9Sl+AsSGFba0KPew==`.
No consensus, wallet crypto or serialization primitive reimplemented.
Still a single-node isolated test, not public deployment, production browser
wallet integration or security audit.
