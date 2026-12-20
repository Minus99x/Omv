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

### Phase B native vault (December 20)

Executed the exact pinned EVM policy bytes independently on AvalancheGo
1.15.4 native C-Chain, not a Geth substitution. Same compiler solc 0.8.26
(GPL-3.0 compiler/MIT wrapper), OpenZeppelin 5.6.1 and ethers 6.17.0 (MIT);
creation hash
`0x3776aecc9ef7734f495e907d50cf8614cb1ff9b9cb3f863d77343ad552e37cf4`.
The fixture checks Avalanche network ID 12345, C-Chain ID 43112, exact
genesis, native VM version and zero peers. Explicit zero-value disposable
faucet transactions advance the native block clock when no other transactions
are pending; no mocked or RPC-overridden time. Transaction fees use current
native gas price and receipts, not Ethereum fee assumptions.

```sh
bash integrations/multichain/native-evm/run-avalanche-local.sh /path/to/avalanchego-linux-amd64-v1.15.4.tar.gz /path/to/genesis_local.go phase-b
```

Exit 0: 8 mined successes and 17 mined reverts, exact signed replay rejected.
Recovery exactly 1 AVAX at height 32, receipt
`0x80b9e92761cb9011b25cc4bc3ff2f6006c94092248edeca18a50d6eaf02f406b`.
The owner received the exact principal on separate cancellation, less native gas.
Evidence `../evm-policy/evidence-avalanche-20261220.json` records block
hashes and effective fees, fixed destination, role and guardian denials,
heartbeat resets, inactivity and terminal replay. Contract-held native
AVAX only; reduced single-node Avalanche native consensus, no public finality
or production security qualification. No other EVM target inferred from this.
