# Aptos native OmegaVault policy

Original policy glue uses Aptos Framework signer, Coin<AptosCoin>, account
deposit and chain timestamp primitives; the CLI builds the package and the
official Aptos TypeScript SDK constructs, signs, submits and independently
reads transactions. Immutable package upgrade policy; one terminal vault
resource per owner per module. No operator or external service can spend
escrowed funds. Recovery is native APT only, not a claim about every asset.

## Upstream evidence and pin

* Aptos Labs CLI 7.8.1 and complete framework at tag aptos-cli-v7.8.1,
  commit c52d56d0562bcd03b1b48d68b71bb99a96c25dfe, Apache-2.0:
  https://github.com/aptos-labs/aptos-core/releases/tag/aptos-cli-v7.8.1
* Linux x86_64 CLI zip SHA-256
  0aeb90d54bb5df0d458c609323463bc1d5db6dae5e83ae64f6fe86dc14e1fda4
  (release asset checksum); complete source tag archive observed SHA-256
  42d94e3e40654a1bb43399f75ea5c9a5f99d4b920b5fae20a46d085b548c4916.
  Upstream archives are not redistributed here; keep their original notices.
* @aptos-labs/ts-sdk 4.0.0 Apache-2.0, pinned npm integrity in the lock.
  The original native test used this exact SDK in the existing shared
  multichain workspace. The standalone dependency lock installs successfully
  and its distinct transitive layout has now been exercised on-chain.

## Native execution on December 18

Compiled package and published to fresh Aptos localnet chain ID 4. Exactly
1,000,000 octas recovered to the fixed address (transaction 0x963a9420469e32dd65f65b835e9dd2a89cf6e9c130c18a94f9a1c209d6d181dc,
ledger version 139). Nine successful and ten abort receipts independently read
from the disposable node; exact signed replay rejected. See
aptos-evidence-20261218.json for all transaction hashes and versions. Invalid
duplicate enrollment, early approvals, unauthorized heartbeat, stale round,
duplicate approval, under-quorum recovery, post-heartbeat early approval,
closed replay, guardian cancellation and canceled recovery rejected.
Owner cancellation returned the second vault's funds. No wallet extension,
public chain, production deployment, broader assets or external audit proven.

## Reproduce

Install locked dependencies with `npm ci --ignore-scripts` in integrations/aptos.
Use a network-disabled disposable Linux container, loopback only, with the
verified upstream CLI zip, full tag source archive, Node, unzip, tar, curl and
sha256sum already available. Run:
`bash omega_policy/run-disposable.sh CLI_ZIP FRAMEWORK_TAR_GZ`.
The wrapper refuses a non-loopback interface or preexisting REST/faucet
endpoint, verifies both archives, materializes the entire framework locally,
and deletes disposable state. CLI telemetry is explicitly disabled using the
upstream APTOS_DISABLE_TELEMETRY environment switch (verified in
crates/aptos/src/common/utils.rs and crates/aptos-telemetry/src/service.rs).
The hardened wrapper ran successfully on a loopback-only kernel with no external routes, an empty inherited environment, a temporary HOME and telemetry disabled. See aptos-hardened-evidence-20261218.json. The reusable unsigned local client (client.mjs) was then exercised by the native integration harness using the standalone lock: nine successful and ten abort receipts, exact signed replay rejected, and 1,000,000 octas received at transaction 0x9a90c97b2a2cbd475a1d89e295220611da9990fa719c7c08bdfea0a3b91b0494 (version 145). See aptos-client-evidence-20261218.json. The client rejects non-local endpoints before RPC; signing/submission stay with the caller. No production wallet integration is claimed.
