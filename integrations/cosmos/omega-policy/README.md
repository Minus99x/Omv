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

### Application-facing verified native client (2026-12-18)

The shared multichain workspace exports the unsigned Cosmos policy adapter in
`integrations/multichain/cosmos-policy.mjs`. It checks the exact isolated chain
and first-block hash, original creator, absent migration admin, code checksum
and downloaded Wasm bytes, complete enrolled policy, and confirmed native
state and balance. Actions are role-, round-, delay- and quorum-aware; signing
remains outside the adapter. The existing pinned CosmJS SDK performs Bech32
validation using an explicit 90-character maximum (the default Infinity
was rejected by the existing pinned @scure/base 2.5.1 on the first run).
The direct @cosmjs/encoding 0.37.1 dependency is Apache-2.0, already present
in the exact lock; @scure/base is MIT. Offline npm CI dry-run passed without
changing dependency resolutions.

Executed the changed client against isolated Gaia 29.2.1 with the exact
previously verified Wasm SHA-256
`10836104e1ac5ad64eac77f15651a797fa93341cc198e32448b560c4ac9e9025`.
A separate fresh Rust 1.88.0 build produced a different checksum and was
not executed; byte-for-byte build reproducibility is not established.
The existing contract was unchanged. The disposable runner requires
kernel-level loopback-only isolation, with proxy variables removed.
Retained evidence: `gaia-verified-client-evidence-20261218.json` (12 successful
native receipts, nine native denials, signed replay rejected, 1,000,000
stake received by the enrolled destination, separate cancellation, and
wrong ledger, code and policy rejection). This establishes the isolated
native stake/client path, not external wallet UI, public deployment,
or arbitrary Cosmos-chain portability.

### Phase B native permission and destination closure (December 20)

The existing policy source, lock and prior native OWS evidence matched the
current cumulative repository, and the locally retained Wasm matched the
prior native execution checksum
`065023c3fef64afc2f0d73b6b1761cd13169c2e0a7f2916d8fabecd48e32a8e1`.
No unchanged full lifecycle was rerun. The focused check used pinned Gaia
29.2.1 and the existing CosmJS packages, without changing the contract:

```sh
bash integrations/cosmos/run-policy-disposable.sh /path/to/gaiad integrations/cosmos/omega-policy/target/wasm32-unknown-unknown/release/omega_policy.wasm phase-b-gaps
```

Exit 0: eight native successful receipts (including funding and upload), three
mined denials (duplicate guardian enrollment, outsider approval and outsider
recovery after quorum). Each receipt was independently matched to the block's
transaction bytes. The attempted alternate destination field was **ignored**
by the native deserializer; the transaction still paid exactly 1,000,000 stake
to the immutable enrolled recipient, nothing to the alternate recipient.
Recovery receipt `DF5961B4ACD20541240E876D153ECF1F9313C20133532934761E18D77AC60E6A`
at height 29. Together with `gaia-ows-evidence-20261218.json`, this closes
the canonical guarantees for the tested native deposit scope. This is not
arbitrary Cosmos-chain portability or production/security qualification.
