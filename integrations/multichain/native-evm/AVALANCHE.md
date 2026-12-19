# Avalanche C-Chain — Phase A native integration

Official complete AvalancheGo v1.15.4 Linux amd64 archive
(https://github.com/ava-labs/avalanchego/releases/tag/v1.15.4), BSD-3-Clause
(original exact-tag license preserved). The SHA256 published in the official
release asset metadata matched the downloaded artifact:
b67bc99020a6de331b3d715f811e8b98685d619eefa05f1d3e27928841cc9dc6.
Native VM is built into this release (node reports evm/1.15.4).
The existing complete ethers 6.17.0 SDK (MIT) remains exact locked; no
new crypto or VM primitives. No upstream binaries redistributed.

Download the official tag's public local genesis fixture source, used only for
the standard publicly published disposable genesis funding key:
https://raw.githubusercontent.com/ava-labs/avalanchego/v1.15.4/genesis/genesis_local.go
SHA256 a5555e32462952e1e3efd1bdc48ec8beb3ca78dbd7cc577f6c01c43b36e38dea.
Native genesis address and CB58 checksum are independently verified with the
existing ethers SDK. The fixture is not a user wallet or a secret and is for
local network only; no fixture key is copied into this repository.

From repository root, with exact shared dependency lock installed, in a
kernel loopback-only environment:

```sh
bash integrations/multichain/native-evm/run-avalanche-local.sh /path/to/avalanchego-linux-amd64-v1.15.4.tar.gz /path/to/genesis_local.go
```

This is the official *Avalanche* local primary network (network ID 12345;
C-Chain ID 43112 and exact pinned genesis), not Ethereum Geth dev-mode
portability. Single-node test consensus (sample/quorum/commit threshold 1,
sybil protection off, no peers), deliberately reduced for disposable
isolated execution. No external endpoints or production keys. The default
FD limit 32768 exceeded the environment maximum 16384; explicit supported
flag fixed startup. Native C-Chain bootstrap and actual receipt succeeded.

Dec 19 native integration evidence: distinct disposable EVM key ownership
proof with wrong-key and modified-challenge rejection, actual funding,
signed AVAX transfer accepted at block 2, receipt status 1 and independent
recipient increase of exactly 1 AVAX (1e18 wei). Native C-Chain rejected
wrong chain ID, unfunded wrong signer and confirmed replay; recipient
balance unchanged on rejections. See avalanche-evidence-20261219.log for
actual tx/block hashes and native errors. Zero peers.
This is no proof of production multi-validator consensus, any asset beyond
native AVAX, or OmegaVault patent-derived recovery. Phase B and UI remain gated.
