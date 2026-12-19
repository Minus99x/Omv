# Stellar Phase A — native standalone Core and RPC

Classic XLM infrastructure, not Soroban recovery. Reuses @stellar/stellar-sdk
17.5.0 (Apache-2.0, exact shared lock and upstream package notices) for native
account generation, message proof, XDR transaction building/signing, RPC
submission and indexed ledger queries. The complete official packages below
are extracted (not globally installed or redistributed). SDF package copyright
notices are retained here; Debian LLVM runtime copyright notices remain in the
original packages and extracted distribution. Each SHA256 matches the pinned
official package index and is rechecked before execution.

| Package | Version | SHA256 |
|---|---|---|
| [stellar-core](https://apt.stellar.org/pool/noble/s/st/stellar-core_23.0.2-2778.ae0667f05.noble_amd64.deb) | 23.0.2-2778.ae0667f05.noble | 90357f663df3b79ac267de4b3070b78a8cc9c2b60083e0dba241f464dca98ef7 |
| [stellar-rpc](https://apt.stellar.org/pool/jammy/s/st/stellar-rpc_23.0.2-133_amd64.deb) | 23.0.2-133 | 66fa27758067b6517dc684a0dc8ce05ccff63027866d2e3fe144ced962c1d7ed |
| [stellar-core-utils](https://apt.stellar.org/pool/noble/s/st/stellar-core-utils_0.2-10_amd64.deb) | 0.2-10 | 57296cd604d7951b503b25648c0776d8282d646b850b7a6439fecfadbc76e598 |
| Debian libc++1-19 | 1:19.1.7-3+b1 | 02caf4050500bee68288172433d639986ae9ec609a30fc1cf53e0e25eea0dcdf |
| Debian libc++abi1-19 | 1:19.1.7-3+b1 | 586dfba17aa2d5722d1b60b4beafa987b02441905cbb1bc1a3548651062854e8 |
| Debian libunwind-19 | 1:19.1.7-3+b1 | 8473b38395b7e2d754146750a9ad71a699bb09e1f958f06a7e6804eda37f45c6 |

LLVM deb archives from https://deb.debian.org/debian/pool/main/l/llvm-toolchain-19/ .
SDF packages Apache-2.0; LLVM packages Apache-2.0 with LLVM exceptions and
BSD/MIT/Python/public-domain component notices. Previously retained Debian
signed index evidence applies; independent SDF archive signature verification
remains open. Core emits a non-release-build warning; precise package version
and source commit are recorded in the output. Config based on official
[Stellar quickstart local reference](https://github.com/stellar/quickstart/tree/7d97eb9c6312bb276d2b61bc3aebb820ae664e72/local).

Pre-acquire the six exact packages under filenames accepted by the launcher
(core.deb, rpc.deb, utils.deb, libc++1-19.deb, libc++abi1-19.deb, libunwind-19.deb).
From repository root with the exact shared SDK lock installed:

```sh
bash integrations/multichain/native-stellar/run-disposable.sh /path/to/verified-packages
```

The launcher refuses external interfaces/routes, extracts a fresh temporary
runtime, uses a random single-validator signing key, local history archive and
captive Core RPC with protocol 23. This is real isolated ledger execution,
not an emulator, public testnet, or multi-validator production consensus.
The upstream deterministic standalone genesis root funds only newly generated
disposable accounts; all temporary files are deleted.

Dec 19 actual result: RPC healthy, ledger 12 funded both accounts by signed
native CreateAccount, ledger 13 confirmed ordinary native XLM payment. The
SDK independently queried account ledger entries and confirmed exactly
10,000,000 stroops (1 XLM) received. Native rejected wrong signer (txBadAuth)
and confirmed replay (txBadSeq); wrong ownership proof and tampered challenge
also rejected. Transient TRY_AGAIN_LATER is bounded retry, never counted as
authorization denial. Actual receipt hashes and protocol/runtime output are
retained in evidence-20261219.log; no key or signed XDR logged.
Previous native Soroban host and historical public-testnet proof remain
separate. No novel policy or UI work, no claim of public ledger qualification.
