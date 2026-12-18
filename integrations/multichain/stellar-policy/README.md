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
