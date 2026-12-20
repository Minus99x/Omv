# Polygon Bor native development execution — partial Phase A

The full official Bor 2.13.0 and Heimdall-v2 0.14.4 Debian packages are
already pinned in the coverage matrix and their GPL/LGPL notices are
retained in ../runtime-acquisition. Existing Heimdall standalone native
consensus evidence is preserved. This delivery integrates the official
chain genesis generator rather than inventing a validator contract, and
executes a real ordinary transfer on a separate native Bor ledger.

Acquisition: acquire-polygon-genesis.sh pins the complete generator
archive, its three direct source submodules, exact upstream npm locks,
hash-locked solc-select 1.2.0 (AGPL-3.0), and exact official Solidity
0.5.17 and 0.6.12 compiler binaries (GPL-3.0), using the official Solidity
binary index. The upstream generator's package.json declares MIT; its
pinned archive has no standalone root LICENSE, so the generator source
is not redistributed here. The Matic contracts MIT, Forge Std
MIT/Apache-2.0 and OpenZeppelin upgradeable MIT notices are retained
verbatim. Additional nested OpenZeppelin test-only submodules are not
acquired; the generator did not require them. No upstream test suite or
dependency audit was rerun; the locked legacy compiler dependencies
produce deprecation warnings. This is not a security qualification of
those legacy dependencies.

    bash integrations/multichain/native-evm/acquire-polygon-genesis.sh /new/private/acquisition

After acquisition, on loopback-only offline infrastructure:

    bash integrations/multichain/native-evm/prepare-polygon-genesis.sh /new/private/acquisition
    node integrations/multichain/native-evm/polygon-bor-transfer.mjs /absolute/path/verified/bor /new/private/acquisition/genesis/genesis.json /new/private/acquisition/bor-disposable-key /new/private/ledger

The validator is a generated disposable SDK wallet enrolled in the
official genesis validator contract. The native Bor node uses
--bor.withoutheimdall, an explicitly documented upstream testing mode;
it does NOT use --bor.devfakeauthor. It starts a local-only RPC without
personal wallet methods and zero network peers. Its disposable validator
must be unlocked solely for block signing within this isolated runtime;
no reusable keys, passwords, or genesis private data are committed.
The test uses SDK-signed raw transactions, ownership proof, actual
receipt/balance verification and wrong-chain, unfunded signer and replay
rejections. Evidence in polygon-bor-evidence-20261219.log.

This native standalone transfer does not establish Heimdall span/state
sync or checkpoint/settlement behavior. Actual paired native Bor +
Heimdall with matching validator set remains INCOMPLETE. The generated
genesis and ledger are disposable; their hashes identify the executed
instance, not a deterministic fixture.
