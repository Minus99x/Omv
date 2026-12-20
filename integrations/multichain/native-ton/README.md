# Native TON Phase A — ordinary V4 transfer

The exact official [TON v2026.11 release](https://github.com/ton-blockchain/ton/releases/tag/v2026.11)
and corresponding complete tag source were acquired and checksum-verified:
* release zip SHA256 fe521e96f230132564032773f6aa6d07ad4cb333e527a186892c70cc931253b0 (published release asset digest);
* source archive SHA256 df442c26f256cffb1d07382483b72757145749d2bbf31c7f94a6defe7e4784a2 (observed archive hash);
* unchanged upstream Python dependency lock SHA256 0f569f30dd6c477b94c55d4a6ca19652a1a957cf7362ed9980d576a9c88d9e8b.
CPython 3.14.2 was installed using uv 0.13.15. The unchanged upstream lock
was installed with uv sync --locked --no-dev, and the official TL/TLB
generator executed. No upstream test suite ran. The native binaries include
validator-engine, dht-server, generate-random-id, create-state and
libtonlibjson. AppImages were extracted directly because FUSE is absent.
The upstream licenses and exact direct helper dependency notices are retained.
TON validator source is GPL-2.0-or-later with OpenSSL exception; the source
includes the GPLv2 source header notice and LGPL v2 full text. pytoniq-core 0.1.46 is MIT, PyNaCl 1.6.2 is
Apache-2.0 with libsodium's notice. Other upstream dependency notices remain
in the acquired source and installed distributions. Tontester is used
unmodified from the exact tag, not copied into this repository.

The actual test launched two native validators and a private DHT node using
upstream tontester.Network and unmodified zero-state builder; no external network
interface or route existed. The installed shared workspace TON Core 0.63.1,
TON Crypto 3.3.0, and TON SDK 16.3.0 (MIT, pinned in package-lock.json) constructed
and signed Wallet V4 messages. The existing OmegaVault TON ownership-proof
adapter is unchanged; its prior scoped proof evidence is not rerun.
A disposable V4 wallet received funding from the upstream genesis V1 wallet,
then transferred 100,000,000 nanotons. A second validator's liteserver returned
the recipient transaction and exact inbound amount, sender and receiver,
along with account state and block identifier. Duplicate message, a distinct
stale-sequence message (VM exit 33), and wrong signature (VM exit 35) were
rejected; ledger sequence, balance and transaction IDs remained unchanged.
The exact output is ledger-evidence-20261219.log.

After installing the existing multichain lock, reproduce preparation using
```sh
bash integrations/multichain/native-ton/prepare.sh /tmp/omv-ton
```
Then execute only in an isolated Linux network namespace/environment with
loopback interface and no non-loopback routes:
```sh
/tmp/omv-ton/ton-src/.venv/bin/python integrations/multichain/native-ton/ledger.py /tmp/omv-ton/ton-build /tmp/omv-ton/ton-src /tmp/omv-ton-ledger
```
The runner fails closed if it sees a non-loopback interface/route. Keys are
disposable; never upload the generated validator or wallet data directories.
No external deployment, upstream requalification or OmegaVault recovery
policy test was performed. The pre-existing TON SDK transitive zod advisory
remains unresolved; this evidence establishes the native infrastructure
boundary, not safe production use or Phase B.

## Replacement wallet integration (2026-12-20)

The shared multichain JavaScript dependency no longer installs
@ton/ton 16.3.0 or its incompatible zod 3.25.76; the exact lock change
removed only that SDK, its nested zod, and dataloader. No forced major
override or crypto reimplementation. The shared active path uses the
full upstream tonsdk 1.0.15 (Apache-2.0), with exact wheel SHA256
1897241bee8977486bf83279873c20ff67143366e0768ef85ab4df989edcae80.
Its complete locked dependency distributions and exact license notices
are in wallet-requirements.lock and NOTICE-wallet-sdk-dependencies.txt
(license metadata and hashes in wallet-upstream-notices.json).
The existing official @ton/core and @ton/crypto packages are unchanged.
Wallet V4R2 initialization, address, transfer serialization/signing and
native external-message BOC all use upstream SDK methods; no custom
cryptography or wallet code. The code hash is checked against the
official Wallet V4R2 code hash. The SDK's unindexed BOC serialization
option avoids the observed native indexed BOC rejection and the SDK
uses its own standard expiry (60s for seqno > 0).

    bash integrations/multichain/native-ton/prepare-wallet.sh /new/private/wallet-venv

Use OMEGA_TON_PYTHON=/new/private/wallet-venv/bin/python for the
existing ledger.py command and for the changed TON-only ownership check:

    OMEGA_TON_PYTHON=/new/private/wallet-venv/bin/python node --test --test-name-pattern='TON Connect v2 scoped' integrations/multichain/ton-cosmos-proof.test.mjs

Actual changed boundary: one scoped ownership test passed; unchanged
Cosmos/Sui/recovery tests were not executed. Two genuine native TON
v2026.11 validators independently confirmed an ordinary 100000000
nanoton transfer, seqno 0 -> 1, and explicit duplicate / stale seqno
(exit 33) / wrong signature (exit 35) rejections with unchanged
transaction IDs and balances. Exact actual output:
ledger-evidence-20261220.log and ownership-sdk-evidence-20261220.log.

A verified alternative using pytoniq 0.1.43 (wheel SHA256
922c1721124bf7214e0b7044fba2a439e006367778611c0ce813cbe5b00079d3,
MIT) also passed the native transfer test (retained output
pytoniq-alternative-evidence-20261220.log), but was not adopted because
its pytoniq-core dependency pulls x25519 0.0.2 whose package metadata
says UNKNOWN license and whose exact wheel/source archive has no
license notice. The original upstream tontester lock already contains
this dependency for local testing; no source redistribution or license
claim is made for it. Native test helper licensing remains an explicit
gap. The independent integrations/ton historical native-policy sandbox
still contains @ton/ton 16.3.0; its original novel code and tests remain
unchanged and release remains blocked on that historical package.
This change remediates the shared active Phase A SDK path, not the
separate Phase B sandbox or all TON release dependencies.

## Native helper license-gap resolution (2026-12-20)

The earlier note about x25519 0.0.2 is historical. The actual Phase A
native test path now excludes it entirely. Its lack of a verified license
notice is a provenance gap, not a legal declaration that it has no license.
The upstream TON source and uv.lock remain exact, preserved and unmodified.
The preparation command uses the supported uv --no-install-package flag to
exclude only x25519, then makes a fail-closed version/hash-guarded local
patch to the complete, MIT-licensed pytoniq-core 0.1.46 wheel
(SHA256 0a284c8b68f9fed9d54e4dad871238d844339183bf985a614796360e36e1b95e).
It replaces the single existing X25519 call with the official already
locked PyNaCl 1.6.2 libsodium crypto_scalarmult primitive; no cryptography
is implemented by OmegaVault. The native helper distribution's metadata
and RECORD are updated to reflect the actual dependency removal. Files
are replaced atomically so the original upstream cached distribution is
not modified. Existing exact pytoniq MIT, PyNaCl Apache-2.0 and libsodium
ISC notices are retained. No unknown-license source is redistributed.

Verified from already acquired packages:
- Fresh private environment with uv offline locked sync excluding x25519,
  exact patch, all 39 installed packages compatible, and upstream TL
  generator exit 0. No upstream suite rerun.
- Changed helper boundary: disposable shared agreement passed, low-order
  zero and truncated public key rejected by the upstream primitive.
- Native TON v2026.11 validators confirmed the actual ordinary transfer
  using pinned tonsdk 1.0.15 and the revised native helper environment.
  The independent liteserver observed 100000000 nanotons and exact
  transaction; duplicate, stale seqno and incorrect signature rejected.

Actual output is native-helper-evidence-20261220.log. The separate historical
integrations/ton Phase B sandbox still depends on @ton/ton 16.3.0 and
vulnerable zod 3.25.76. The official npm latest release and upstream main
at commit 311dc3313dd31e44781551b398b92256518b2c61 still require zod ^3.21.4;
no next npm version exists. No forced incompatible override or modification
of historical novel policy/tests. This remains the distinct release/
dependency blocker in the coverage matrix; no Phase B work is authorized.
