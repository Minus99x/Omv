# Sui upstream infrastructure
Official complete SDK dependency @mysten/sui 3.1.1, https://www.npmjs.com/package/@mysten/sui and https://sdk.mystenlabs.com/sui . No custom cryptography or serialization. This package exposes upstream APIs directly for later OmegaVault policy composition. Install with npm install --ignore-scripts --no-audit; run npm test. Commit generated lockfile after successful installation. Exact package license, integrity, advisory status and runtime tests not yet verified. No vendored source or ledger execution claimed. This is infrastructure only, not an inactivity recovery contract.

## Typed native asset vault — December 18, 2026

The new immutable Move package supports `Vault<T>` using the upstream
Sui framework `Coin<T>`. SUI remains the gas-split path; non-SUI enrolls one
complete owned coin (no coin creation, consolidation or splitting by the app).
The owner and each guardian's key proofs bind exact genesis, immutable
package, coin type, coin ID, raw base units, threshold, inactivity and fixed
rescue address. The client separately checks the current owned object's type,
balance, owner, version and digest before preparing the unsigned transaction.
The whole coin reference is signed by the owner and checked by Sui itself.
Existing vault actions infer the type from the actual on-chain vault. The
UI distinguishes MIST from raw base units, not a token symbol, price or
claimed decimals. No transfer tax, external asset restrictions, nested
generic currency types or generic object recovery is claimed.

Experimental **new immutable deployment**: the old non-generic SUI package
is not upgradeable or migrated by this change. Retain the previous commit
and its client for existing historical SUI deployments. Do not enroll
assets into an unverified package. All testing uses disposable localnet.

Verified original official Sui mainnet-v1.86.1 release and framework archives
(SHA-256 `9a632333709e0b61703e0cf63def76082ebec2b14dbc33aedf734107d41139f0`
and `5ade4787af30fad2ff8f0fae4d66f9d7505675d77a62a1576c51951b5df3de18`),
Apache-2.0 upstream framework; SDK 3.1.1 and its existing license/lock
unchanged. The synthetic test-currency package is for isolated test execution
only, NOT a public asset or production dependency. No upstream cryptography
or transfer primitives reimplemented.

Local isolated ledger run: 13/13 Move tests, real immutable policy publish,
10 confirmed positive transactions and 7 exact Move-abort denials.
After heartbeat, prior approvals were invalid, early and stale approvals
were rejected, fresh quorum permitted recovery to only the fixed address.
713 fixture base units reached rescue, owner cancellation returned 911,
and exact signed replays could not move the original coin a second time.
Both historical receipts read exact object versions and payout amounts.
See `typed-asset-ledger-evidence-20261218.json` (local-only receipts;
not public network transactions). The authorized PR workflow additionally
runs this typed lifecycle on the same isolated ledger as existing SUI and
browser verification. Independent third-party Wallet Standard extension
and production asset/security qualification remain open.

Browser fixture includes typed coin enrollment proof and exact signed
transaction review. Local Chromium launcher lacked its actual browser binary
(`/usr/lib/chromium/chromium`); this new browser test requires the existing
authorized Playwright workflow. This is distinct from the real typed ledger
receipt and is not counted as browser evidence until executed.

The application can discover up to 20 matching owned coin objects using the
pinned Sui SDK on the reviewed local genesis. It displays exact object IDs
and base-unit balances, supports manual object ID entry, and invalidates
stale discovery/consent on changes of wallet, coin type or local ledger.
The isolated browser ledger check now also exercises discovered typed coins,
quorum invalidation by heartbeat, fresh approvals, recovery and owner
cancellation, checking actual coin ownership and historical receipts.
The discovery unit checks are not evidence of browser ledger execution;
the SHA-bound browser receipt is required for that claim.
