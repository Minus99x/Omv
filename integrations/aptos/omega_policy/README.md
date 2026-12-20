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

### Deployment-bound application status and unsigned actions

The shared workspace's `integrations/multichain/aptos-policy.mjs` wraps
the existing pinned Aptos SDK client. The trusted deployment record includes
the local genesis transaction hash, exact package account, confirmed
publish transaction hash and SHA-256 of the reviewed compiled vault module.
The adapter checks the local endpoint/chain, exact genesis, native
PackageRegistry immutable upgrade policy, module bytes and original
successful write_module receipt. A similar address or chain ID alone
does not authorize building a transaction.

Status reads the native Move view at an explicit ledger version, compares
its time with that same ledger's timestamp, checks role, distinct approvals,
round, amount and terminal status. The SDK normalizes chain-returned
addresses, including abbreviated leading zeros. Preparation derives the
round from verified state and gates approval/recovery/cancellation on native
conditions, with actual chain checks remaining authoritative; it never signs
or submits. No third-party wallet or external network is enabled.

The hardened runner above was executed against the exact CLI/framework archive
checksums and standalone SDK lock with this shared adapter on all successful
vault actions. Nine successful and ten denied native transactions; actual
1,000,000 octas reached fixed rescue, owner cancellation returned the second
deposit, exact signed replay rejected, and a resumed session independently
read the closed vault. Wrong genesis, wrong module hash, wrong publication
receipt, guardian cancellation, and insufficient quorum were rejected before
unsigned preparation as applicable. See aptos-verified-client-evidence-20261218.json.
The first integration run exposed abbreviated ledger addresses; the SDK-based
normalization fix was included in the successful rerun. The pinned SDK 4.0.0
is deprecated upstream; retain the prior Apache-2.0 pin for evidence and
verify licensing and compatibility before any production upgrade.

### Detached native wallet authorization (2026-12-18)

The shared verified client now exposes `review(actor, {kind, owner, policy,
maxFeeOctas})`. It builds a single-sender transaction with the pinned
Apache-2.0 Aptos TypeScript SDK 4.0.0, exports the exact native BCS transaction
and SDK signing message, and accepts the independently returned Ed25519
account authenticator. The account authentication key is read at a
specific ledger version, not assumed equal to the sender's address after
a key rotation. Exact BCS, native chain ID, sender, sequence, expiry and
maximum gas fee are bound. The original verified package and vault state
remain required; changed authentication key, sequence, policy/round,
genesis or expired review fails closed. Review cancellation and consumption
prevent reuse; no wallet key is passed to the helper and no transaction is
automatically broadcast. Multi-agent, fee-payer, and non-Ed25519 schemes
are deliberately not supported by this review path.

`node --test integrations/aptos/omega_policy/detached-signing.test.mjs`
from repository root: 5 tests passed, using actual SDK-generated disposable
keys, serialized transactions and Ed25519 verification, including a
rotated key, wrong signer, changed payload, trailing bytes, changed
account sequence/round, excessive fee, wrong chain and expired/cancelled
consent. The application-facing integration test uses a **transport
fixture**, not a validator. The native ledger harness is updated to route
every successful vault operation through detached BCS authorization, while
still delivering native negative transactions directly to the validator.
That changed harness is **not executed on a local validator in this
invocation**: the authorized isolated runtime was unavailable. Prior
unchanged Move policy and local-ledger receipts remain separate evidence.
No dependency or contract changes. See
`aptos-detached-signing-evidence-20261218.log`.

### Detached authorization: native validator follow-up (2026-12-18)

The previously unexecuted harness now passed against an isolated Aptos
CLI 7.8.1 local validator (loopback-only kernel network namespace, no proxy
credentials). Exact command from repository root:

```sh
bash integrations/aptos/omega_policy/run-disposable.sh aptos-cli-7.8.1-Linux-x86_64.zip framework-v7.8.1.tar.gz
```

The first local attempt expired the test's 8-second inactivity window before
the early-denial transaction landed. The harness now uses 30 seconds and
checks each early-denial transaction's actual ledger timestamp against its
recorded native eligibility time. Nine successful and ten denied confirmed
transactions, including initial and post-heartbeat early denial at 20 and
27 seconds before eligibility respectively, duplicate guardian, stale round,
under-quorum, unauthorized cancellation and terminal replay. The SDK 4.0.0
detached native account authenticator was used for every successful vault
transaction. Fixed-destination recovery delivered 1,000,000 octas; the second
deposit returned to its owner. Exact hashes and transaction versions:
`aptos-detached-ledger-evidence-20261218.json`. Local receipts are not
public-chain transactions or independent production security qualification.
CLI/framework hashes remain unchanged; no new dependency or Move code.

### Native Phase B gap execution (2026-12-20)

The exact existing Move source and prior detached native ledger evidence
were matched against the current cumulative repository. Only the missing
native checks were added: outsider approval and outsider recovery with
an already-established distinct quorum both executed as E_GUARDIAN (0x5)
aborts. A manually constructed *upstream SDK BCS* entry-function payload
with an additional rescue address passed native admission but executed as
NUMBER_OF_ARGUMENTS_MISMATCH at ledger version 102; neither the enrolled
rescue nor the proposed alternate recipient received funds. The next
valid guardian recovery succeeded at version 107 and delivered exactly
1,000,000 octas to the immutable rescue. Five successful and three failed
native transactions (including package publication) were independently
queried from the isolated node. The original Move policy is unchanged,
and the earlier full lifecycle, cancellation and exact replay receipts
are retained without rerunning the prior suite.

Run `bash integrations/aptos/omega_policy/run-disposable.sh CLI_ZIP FRAMEWORK_TAR_GZ phase-b-gaps`
with the same pinned official CLI/framework and SDK dependencies.
Actual output: phase-b-gaps-evidence-20261220.json.
Scope is escrowed native APT; no mainnet, existing account takeover,
arbitrary asset scope or independent production qualification.
