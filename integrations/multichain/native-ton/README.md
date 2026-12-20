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
