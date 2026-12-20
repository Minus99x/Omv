# Stellar native Soroban OmegaVault policy

Original recovery orchestration, using complete pinned official Soroban SDK
23.5.3 and its native host 23.0.1 (Apache-2.0), and ed25519-dalek 2.2.0
(BSD-3-Clause) for disposable test signatures. Rust 1.90.0 (MIT OR Apache-2.0).
Cargo.lock pins versions and published crate checksums. Upstream packages
retain their own notices; no upstream sources are vendored here.
Official upstream: https://github.com/stellar/rs-soroban-sdk and
https://github.com/stellar/rs-soroban-env.

One vault per contract, native XLM only. Enrollment requires owner authorization
including the native Stellar Asset Contract transfer; the owner must initialize
a fresh contract and verify its identity. Fixed destination, independent
guardian threshold, inactivity clock, resettable approvals/round, cancellation
and a persistent terminal marker are enforced in WASM. There is no arbitrary
transfer, upgrade or operator role. A fresh instance is needed for another
vault. Funds sent outside the enrollment flow are not managed. Production
deployment must handle Soroban persistent-entry archival/restoration and
contract TTL, and atomic deployment/enrollment to avoid initialization races.
No claim of full-account recovery, application UI, full validator confirmation,
production readiness or external audit.

## Reproduce

Use the locked Rust 1.90.0 compiler and wasm32v1-none target:

    cargo build --locked --release --target wasm32v1-none
    cargo test --locked --test native -- --nocapture

The integration test actually executes the release WASM and native Stellar
Asset Contract in the official Soroban host with local disposable classic
accounts. It constructs and signs XDR authorization preimages using actual
Ed25519 keys; no mocked authorization or mocked token is used. Ledger time is
controlled by the host test environment. Positive and negative invocations are
checked against actual contract state and native token balances.

December 18 result: 8 successful invocations, 12 labeled negative cases
(including forged/missing owner authorization), and two exact signed replay
attempts rejected. 1,000,000 stroops moved to fixed rescue address;
cancellation returned 1,000,000 stroops to the owner. See
evidence-20261218.log for actual outputs. Authorization hashes are XDR
authorization preimage hashes, NOT validator transaction hashes; full
stellar-core validator-level execution and transaction receipts remain pending.

The unsigned application client uses the shared pinned @stellar/stellar-sdk
17.5.0 (Apache-2.0) to generate exact Soroban invocations. Run
`node --test integrations/multichain/stellar-policy/client.test.mjs` from
the repository root (2/2 passed). These are operation serialization and input
validation tests, not another validator or VM proof. Wallet signing, RPC
simulation, submission and confirmation still require integration.

## Reviewed Stellar SDK authorization and transaction assembly (December 18)

`authorization.mjs` extends the native SDK operation builders to an explicit
disposable standalone-network signing path. The caller provides parsed native
RPC simulation data, reviewed policy/round and a separate user-controlled
classic fee payer. The SDK builds a one-operation, bounded-ledger transaction.
Before requesting a signature, the adapter requires the exact expected
classic-address authorization tree, including the enrollment native Stellar
Asset Contract transfer of the exact principal, and no extra calls. Guardian
approval, heartbeat, recovery and cancellation bind the actor, method and
round. The SDK generates the native authorization preimage and verifies the
disposable wallet's signature; the fee payer signs the assembled transaction
separately. The resource fee and total fee are capped; restore-required,
outdated, extra, source-account and unsupported credential entries fail closed.
No wallet secrets are accepted by the helper and it does not submit.

Run `node --test stellar-policy/authorization.test.mjs` from
integrations/multichain. All five tests passed with real Ed25519 authorization
and fee-payer signatures and native SDK XDR encoding. Tests deny changed
contract, token call/amount/destination, actor, round, ledger expiry, network,
fee and wrong signing key. The simulation input is an offline fixture, NOT a
response from a validator. See authorization-evidence-20261218.log. The
previous verified Soroban host contract/WASM and upstream dependencies are
unchanged; @stellar/stellar-sdk 17.5.0 remains pinned Apache-2.0.

This deliberately supports only legacy classic single-master-key credentials
matching the previously tested Soroban host authorization format; delegated,
multisignature and contract accounts are not proven. Network passphrase is
restricted to disposable standalone; the caller must independently establish
ledger/deployment identity and source account authorization. No installed
wallet, full validator execution, live RPC simulation/submission or native
confirmation of these newly assembled transactions has been verified.

### Official native Core offline signing (2026-12-18)

Acquired the full Stellar Core 23.0.2 package
`23.0.2-2778.ae0667f05.noble` and Core utilities `0.2-10`
from the official SDF apt repository (Apache-2.0 per package copyright
files). Core's version command reports protocol 23 and source commit
`ae0667f051cca4ec9f8512a1e56c77ed462075e6`; it prints a non-release
version warning for this packaged build. The missing LLVM runtime was
resolved using the complete Debian trixie amd64 libc++1-19, libc++abi1-19,
libunwind-19 packages `1:19.1.7-3+b1` (Apache-2.0 with LLVM exceptions,
with additional BSD, MIT, Python and public-domain notices in the
Debian copyright files). All five package SHA-256 checksums match the
official indexes. The Debian package index digest was additionally checked
against its signed InRelease using the installed Debian archive keyring
and sqv; independent SDF archive signature verification remains open.
The precise package URLs and hashes are in `core-runtime.sh`. It extracts
the packages together with all original notices into a fresh directory,
without installing globally or starting a node.

From repository root, use:
```sh
bash integrations/multichain/stellar-policy/core-runtime.sh /path/to/packages --fetch
# Use the exact STELLAR_CORE_RUNTIME printed by the verified extraction.
OMEGA_STELLAR_CORE_RUNTIME=/path/to/extracted-runtime node --test integrations/multichain/stellar-policy/core-signing.test.mjs
```

The new `prepareStellarFeePayerReview` export accepts the
already-reviewed SDK 17.5.0 (Apache-2.0) Soroban transaction envelope
and separately verifies detached classic fee-payer signatures. It
requires exact XDR, one correct signature, ledger bounds, fee,
sequence and the caller's fresh trusted ledger identity; cancelling or
consuming the review prevents reuse. No keys, broadcast or automatic
submission are present in this application adapter. The native Core
`sign-transaction` command actually parsed and signed five separate
XDR envelopes (enroll, heartbeat, approve, recover, cancel), with all
SDK actor authorization entries unchanged. Tests also invoked Core
with wrong disposable key and wrong network and rejected those
signatures, altered XDR, stale sequence/expiry/genesis and cancellation.
Both tests passed. The package versions, integrity output, exact
transaction **hashes** and test output are retained in
`core-signing-evidence-20261218.log`.

The simulation and ledger state in this test are offline fixtures, not
responses from a validator. These are actual upstream Core signatures
on SDK-reviewed XDR, **not submitted transaction receipts**.
The earlier unchanged Soroban native-host proof remains separate.
Core and its dependencies now execute offline; protocol-compatible RPC
acquisition and isolated validator execution remain unverified.

### Actual native protocol-23 recovery execution (2026-12-20)

The prior validator upload failure was the standalone ledger's default
Soroban compute limit, not a policy compilation failure. Apply the exact
official Stellar Quickstart protocol-23 configuration (commit
`7d97eb9c6312bb276d2b61bc3aebb820ae664e72`, Apache-2.0, original
notice and unmodified settings in `upstream-quickstart/`). The
official `stellar-xdr` 23.0.0 Linux x86-64 CLI (Apache-2.0,
[release](https://github.com/stellar/rs-stellar-xdr/releases/tag/v23.0.0))
executable SHA256 is
`17361cbd00976655815c0e96cd0cbf895f2b66aa1f137e9faf309213124b6fdb`.
The settings hashes are checked before the native Core upgrade command;
both upgrades have four mined transactions, and all 2 + 15 ledger
settings are independently read from the live local RPC and compared
byte-for-byte. No artificial unlimited budget; no WASM/source change.

With exact Core/RPC 23.0.2 packages acquired by `core-runtime.sh`,
copy the two retained upstream JSON settings into the verified package
directory as `enable.json` and `p23-testnet.json`, and the verified
executable as `stellar-xdr`. Run only inside an environment with
loopback as its sole interface and no external routes:

    bash integrations/multichain/stellar-policy/run-validator-disposable.sh VERIFIED_PACKAGE_DIRECTORY COMPILED_WASM

The exact compiled WASM SHA256 is checked in the runner. The native
Core validator and independent captive Core RPC ingestion confirmed
13 successful transactions (including setup), 14 failed transactions
in actual ledgers, and rejected the exact signed recovery replay.
Guard failures are submitted with a real native state footprint and
the exact contract error verified in returned diagnostic events.
Unauthorized/duplicate enrollment and an extra destination argument
are submitted directly, bypassing local validation. Independent ledger
state, zeroed principal, owner and rescue balances confirm successful
heartbeat invalidation, distinct 2-of-2 quorum after inactivity, fixed
1 XLM recovery, and 1 XLM owner cancellation. The preflight errors are
retained separately and are not counted as execution. Actual native
receipts, failure XDR and local protocol-setting transactions are in
`evidence-validator-20261220.json`.

Scope: protocol-23 standalone native XLM held by this contract,
classic single-key actors, explicit heartbeat, fixed destination and
one terminal recovery or cancellation. Persistent entries are subject
to Stellar archival/restoration and fee requirements. The test does
not establish public network consensus, arbitrary Soroban assets,
contract-account/multisig authorization, long-term archival recovery,
public deployments or production readiness. Historical public-testnet
evidence is unchanged.
