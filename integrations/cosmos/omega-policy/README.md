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

    cargo +1.88.0 build --locked --release --target wasm32-unknown-unknown
    bash ../run-policy-disposable.sh /path/to/official/gaiad target/wasm32-unknown-unknown/release/omega_policy.wasm

The runner verifies the official Gaia binary SHA256, creates fresh disposable
keys, and requires exact chain identity. It checks indexed positive and negative
transactions, actual balance, native signed-byte replay rejection, canceled and
closed vaults, and no contract admin. No public node or real asset is used.

**Verification status (2026-12-18):** Rust 1.88.0 release builds succeeded,
including target-cpu=mvp. The genuine Gaia validator confirmed funding for
three disposable accounts, but rejected code upload at static Wasm validation:
default build "bulk memory support is not enabled"; mvp build "zero byte
expected". Rust 1.81.0 was installed but its Cargo cannot parse the pinned
rmp-serde 1.3.1 edition-2024 manifest. Consequently this is a compiled
candidate, not a verified recovery on Cosmos. A compatible Wasm target/optimizer
remains necessary; do not weaken the policy or count the existing reduced authz
proof as this contract's proof. Unsolicited external bank transfers to the
contract are not included in the recorded deposit payout; only the enrollment
funds are in scope. Multi-denom enrollment, wallet UI and security qualification
remain unimplemented.
