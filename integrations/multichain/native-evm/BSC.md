# BNB Smart Chain — native Phase A (Parlia local fixture)

Official BSC v1.8.3 Linux amd64 complete geth executable,
https://github.com/bnb-chain/bsc/releases/tag/v1.8.3,
SHA256 d00197e25c924fe4f5a472e36b4e903d98c9fc427624f248de66c683abbd6195
matched the official GitHub asset digest. Exact source tag GPL-3.0 and
LGPL-3.0 notices retained in this directory. Ethers 6.17.0 (MIT) existing exact
shared package used for native EVM transaction construction and signing.
No novel code in BSC consensus or cryptography and no binaries redistributed.

Uses the official v1.8.3 source tag's **BSC Parlia** truffle-test genesis,
validator and holder test fixtures (no Ethereum dev-mode substitution).
Acquire only these exact upstream local-test files:
- [genesis.json](https://raw.githubusercontent.com/bnb-chain/bsc/v1.8.3/tests/truffle/storage/genesis.json)
  b1c12045497e2b183cfc99f2c0cfa3395834503ef9d0336f3be7e56f651ec096
- [public test validator keystore](https://raw.githubusercontent.com/bnb-chain/bsc/v1.8.3/tests/truffle/storage/keystore/UTC--2023-12-07T03-21-00.035782000Z--03735c2ed70a56cd221e0024eb4bf90243c9d6e9)
  14a4ab34776aa33195327fd9872c371b146b682a55e3db4e92c8d997b8291a0f
- [public test funder fixture](https://raw.githubusercontent.com/bnb-chain/bsc/v1.8.3/tests/truffle/init-holders/0x59b02d4d2f94ea5c55230715a58ebb0b703bcd4b)
  13f34e0902be658622eaad6bb7f3a7c53b33ebbec37b2dcba5eb56ea47028d6f

Never use production keys. These public upstream local fixtures are not copied
into OmegaVault; native launcher makes a fresh data directory and only unlocks
the fixture validator to mine, with explicit loopback-only HTTP eth/net/web3
and kernel-level isolation, no peers, no personal/admin RPC, no connected
network. Ethers decrypts the known fixture holder locally; only it funds the
fresh disposable owner. The chain ID 714 and exact genesis are checked before
any signing. The first start failed due to unsupported Geth-specific
`--authrpc.port`; removing that flag following the actual BSC CLI fixed startup.

From repository root:
```sh
bash integrations/multichain/native-evm/run-bsc-local.sh BSC_GET_H GENESIS_JSON VALIDATOR_FIXTURE FUNDER_FIXTURE
```

Dec 19 integration result: actual native Parlia validator mined the funding
and the ordinary signed BNB transaction, receipt status 1 at block 3 and
exact 1 BNB independently read at recipient. Wrong signer and modified
challenge rejected; wrong chain ID, unfunded signer and confirmed replay
were rejected by the native BSC node. Zero peers. See
bsc-evidence-20261219.log for receipt and block hash, native errors.
Single validator and upstream local fork schedule, not current public BSC
consensus/finality or later-fork coverage, and not canonical recovery.
