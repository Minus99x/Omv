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
