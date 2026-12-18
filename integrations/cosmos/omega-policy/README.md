# OmegaVault Cosmos native recovery candidate

This is the original orchestration policy built against complete pinned
CosmWasm SDK packages: cosmwasm-std 2.3.7 (Apache-2.0),
cw-storage-plus 2.0.0 (Apache-2.0), serde 1.0.228 (MIT OR Apache-2.0).
Cargo.lock retains exact dependency checksums. The integration uses official
CosmJS cosmwasm-stargate 0.37.0 (Apache-2.0), pinned in the parent npm workspace.
Upstream license and notices remain in the original packages.

Owner-signed instantiation deposits a single native denomination and fixes
the destination and distinct guardian quorum. Native chain time enforces
inactivity. Heartbeat resets the eligibility time and approval round; each
approval is authenticated by the chain, distinct and round-bound. Guardian
recovery requires both conditions, pays the fixed recipient and closes the
vault. Owner cancellation returns the original deposit and closes. The local
runner instantiates without an admin. No external coordinator or custody.

A loopback-only, disposable Gaia v29.2.1 runner is included. From
integrations/cosmos, run npm ci --ignore-scripts, then from omega-policy:

    rustup component add rust-src --toolchain 1.88.0
    RUSTC_BOOTSTRAP=1 RUSTFLAGS="-C target-cpu=mvp -C target-feature=-bulk-memory,-reference-types,-multivalue" cargo +1.88.0 -Z build-std=std,panic_abort build --locked --release --target wasm32-unknown-unknown
    bash ../run-policy-disposable.sh /path/to/official/gaiad target/wasm32-unknown-unknown/release/omega_policy.wasm

The runner verifies the official Gaia binary SHA256, creates fresh disposable
keys, and requires exact chain identity. It checks indexed positive and negative
transactions, actual balance, native signed-byte replay rejection, canceled and
closed vaults, and no contract admin. No public node or real asset is used.

**Verification status (2026-12-18):** real disposable Gaia v29.2.1
ledger executed the entire workflow. The default Rust 1.88.0 Wasm build
failed VM validation (bulk memory); target-cpu=mvp alone still failed
(zero byte expected). Cargo 1.81 could not parse a pinned edition-2024
dependency. Rebuilding the official Rust 1.88.0 standard library for MVP
using the explicit flags above resolved both issues. The Wasm SHA256 was
10836104e1ac5ad64eac77f15651a797fa93341cc198e32448b560c4ac9e9025.

The evidence JSON records independently queried chain-indexed receipts
for 12 successful and 9 denied transactions, with nonzero heights and
actual exact 1,000,000 stake payment. It includes approval before heartbeat,
heartbeat reset and stale round denial, inactivity and insufficient quorum
denials, quorum, fixed payout, signed-byte replay rejection, terminal recovery,
owner cancellation and rejected unauthorized cancellation. Code uploaded at
height 7, recovery at height 44, cancel at height 50. No admin was set.
This is a local native proof, not permission to deploy or an independent audit.

Unsolicited external bank transfers to the contract are not included in the
recorded deposit payout; only enrollment funds are in scope. Multi-denom
enrollment, installed wallet UI and security qualification remain unimplemented.
