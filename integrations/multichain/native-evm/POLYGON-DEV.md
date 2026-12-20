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

## Paired native confirmation (2026-12-20)

After the earlier standalone evidence, run the actual paired validator
and SDK integration in a loopback-only environment (no external routes):

    bash integrations/multichain/native-evm/run-polygon-paired.sh /new/private/acquisition /verified/bor /verified/heimdalld /new/private/paired-ledger

The native Heimdall testnet generator enrolls the disposable validator;
the matching upstream Bor genesis generator uses its signer, and both
Heimdall chain-manager and initial span refer to Bor chain 19884. Bor
runs with actual Heimdall REST/gRPC, not the standalone testing flag.
The integration verifies native span authorization, signed raw transfer,
recipient balance, and canonical Bor receipt against the native
Heimdall milestone at block 5. The actual retained output is
polygon-paired-evidence-20261220.log. Wrong-chain, unfunded signer and
replayed raw transaction all failed; no live funds or peers were used.

Phase A ordinary local native POL infrastructure is verified; the
bridge was disabled and no Ethereum L1 checkpoint submission, external
state-sync event delivery or cross-chain settlement is claimed. Those
are outside this ordinary native transfer proof. This is not a
recovery-policy test or production security qualification.

### Native OmegaVault lifecycle (Phase B, 2026-12-20)

Run the same exact verified Bor 2.13.0 and Heimdall-v2 0.14.4 paired
native fixture with an explicit `phase-b` argument:
    
    bash integrations/multichain/native-evm/run-polygon-paired.sh PINNED_ACQUISITION_DIR VERIFIED_BOR VERIFIED_HEIMDALL NEW_WORK_DIR phase-b

The unchanged native EVM policy bytecode compiled with solc 0.8.26
(MIT wrapper / GPL-3.0 compiler), OpenZeppelin 5.6.1 (MIT) and ethers
6.17.0 (MIT) was executed independently on actual Bor blocks. Native
validator authorization and the official genesis contracts were
verified before funding. Eight successful and 17 reverted on-chain
transactions cover owner enrollment, immutable rescue, 2-of-3 distinct
trusted guardians, inactivity, heartbeat reset and invalidation,
unauthorized roles, cancellation and terminal replay. A signed
identical recovery replay was rejected; 1 POL was delivered exactly to
the fixed rescue; 1 POL was returned on cancellation (transaction gas
reconciled separately). All 25 receipt blocks were independently
checked against Bor's canonical chain; the native Heimdall milestone
covered the last receipt at block 65 and matched Bor's block hash.
Actual receipt hashes and native milestone are retained in
`../evm-policy/evidence-polygon-20261220.json`.

This is the isolated local native POL contract escrow scope only,
not public Polygon consensus or an Ethereum L1 checkpoint, bridge,
all tokens or every EVM network. The policy is unchanged; no repeated
upstream suite was run. The initial 240-second subprocess deadline
was insufficient for the native Bor block cadence; the changed
bounded deadline is 600 seconds and the full affected integration
passed.
