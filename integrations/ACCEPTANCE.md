# Deferred integration acceptance gates

This checkpoint covers Sui, Aptos, Cosmos and TON work staged in GitHub review branches and GitLab backups. Earlier chain integrations are not declared complete or necessarily synchronized to GitHub. Maintain this ledger when advancing to another family.

| Family | Committed candidate | Verified tests | Required before completion |
|---|---|---|---|
| Sui | SDK exports, transaction coordination | 7 mock transport tests (reported in checkpoint) | Verify SDK artifact, exact release license/advisories, lock dependencies, run actual native local transaction and rejection tests, chain-enforced policy and UI |
| Aptos | Python SDK adapter, local runner | 4 endpoint/receipt tests (reported in checkpoint) | Verify package archive license/integrity/advisories, lock dependencies, actual local native transaction and rejection tests, chain-enforced policy and UI |
| Cosmos | CosmJS adapter and local runner | 7 mock transport tests (observed) | Verify artifact/advisories, lock dependencies, actual local transaction, invalid signature and replay rejection, per-chain compatibility, chain-enforced policy and UI |
| TON | Wallet V4 SDK and local Sandbox runner | 6 pure state/receipt checks, passed | Verify exact artifacts/licenses/advisories and lockfile; execute TVM signed transfer, replay and wrong-signature cases; native recovery policy and UI |

Shared release criteria: owner-authorized enrollment, liveness heartbeat and resettable inactivity, guardian quorum, constrained recovery transition, owner veto/cancellation, replay resistance and no service custody/bypass. Prove claimed protections on the native chain, not in a mock or off-chain coordinator. Preserve original Ethereum proof and historical repositories. Keep candidate work separate from protected main. Reconcile historical GitHub/GitLab trees without destructive writes or indiscriminate disclosure of private source.

An unresolved infrastructure item may be deferred to continue breadth, but no family may be labeled complete until its acceptance gates have evidence. These entries do not waive any earlier security or licensing requirements.
