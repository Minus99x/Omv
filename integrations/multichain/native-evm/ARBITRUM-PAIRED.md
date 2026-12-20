# Arbitrum exact-tag local rollup infrastructure (Phase A verified ordinary transfer)

The earlier native ArbOS isolated transaction is retained in ARBITRUM-DEV.md.
This delivery acquires parent-contract tooling from the exact Nitro v3.13.0
source tree b72783f5a8cccaf59884d78a1b1c0a073fa631 rather than assuming a
published npm artifact with the same nominal version is identical. The npm
3.2.0 artifact was checked as an alternative, not used for this deployment.

Acquire full GitHub codeload tar.gz archives from official repositories at
these exact commits, named as follows:

| archive | official commit | SHA256 | license |
|---|---|---|---|
| nitro-contracts.tar.gz | OffchainLabs/nitro-contracts@4d0430cfd07dc6369e44fe946cda89e08b5dbb0d | 5a8f74307fd15c6f82f951f4476a57e170e127af61978036c4d48d1b5d32670a | BUSL-1.1 |
| nitro-testnode.tar.gz | OffchainLabs/nitro-testnode@dd4ec77866d249e654cc385805aea499ca8a5709 | c3ed5f9b7fa1d8919c915fba98690598d182fce31e507730d2db25ea5fc13f33 | Apache-2.0 |
| arb-forge-std.tar.gz | foundry-rs/forge-std@e8a047e3f40f13fa37af6fe14e6e06283d9a060e | b6a00c72abb2a9083378844b52829d49ba04ac09ed6bb1f2eb2d8bac7af3da1d | MIT and Apache-2.0 notices |
| arb-precompiles.tar.gz | OffchainLabs/nitro-precompile-interfaces@f49a4889b486fd804a7901203f5f663cfd1581c8 | 3359013880a2ed997c229e33842514f77dbf860a1f557d960ffb9ad00305ab57 | BUSL-1.1 (retain individual source file notices) |

Original source/notices remain upstream; exact licenses retained alongside
this document. No production rights inferred from BUSL-1.1. Use only
nonproduction local development permission. Dependency installation uses
the exact upstream source yarn.lock, Yarn 1.22.22, native Solidity
0.8.17+commit.8df45f5f (GPL-3.0 notice retained), Forge and Anvil 1.11.0 from
previously verified complete Foundry archive. No upstream tests rerun.
209 Solidity files and one Yul file compiled. The local deployment entrypoint
originally failed because scripts/config.ts was absent; copying the upstream
example resolved the import without modifying any contract.

Prepare one fresh directory:
    bash integrations/multichain/native-evm/prepare-arbitrum-paired.sh ARCHIVES VERIFIED_FORGE NEW_BUILD
    python3 integrations/multichain/native-evm/extract-arbitrum-machines.py VERIFIED_NITRO_OCI_LAYOUT NEW_MACHINES

Exact OCI manifest recorded in runtime-acquisition/rollups/pins.json.
The new extraction verifies selected machine-bearing image layers and hashes
every extracted regular WASM machine file. No unpinned latest download.
Actual outputs in arbitrum-paired-acquisition-20261220.log.

Run only in isolated loopback-only Linux:
    bash integrations/multichain/native-evm/run-arbitrum-paired.sh NEW_BUILD/nitro-contracts VERIFIED_NITRO VERIFIED_ANVIL NEW_MACHINES NEW_LEDGER

The upstream local deployment scripts construct real L1 rollup, bridge,
inbox and sequencer inbox contracts. OmegaVault glue is limited to fixture
orchestration, ordinary L1 Inbox deposit, native signed L2 transfer,
independent L1-derived Nitro follower receipt and native negative cases.
The fixture disables blobs, staking and full challenge validation; it
cannot establish public-chain PoS finality, withdrawals, challenges,
or production readiness.

First source deployment succeeded, both native Nitro nodes started, and the
sequencer posted a calldata batch independently read by the follower.
A later ordinary deposit message was enqueued but no completed transfer or
negative case appeared before interruption. The revised runner adds pinned
WASM machines and bounded direct RPC polling. Its actual second run exited
0: L1 Inbox deposit of 5 ETH credited to the disposable owner, signed
ordinary L2 transfer of 0.1 ETH, and an independent follower without a
sequencer feed derived the identical L2 receipt and recipient balance from
the L1 calldata batches. The L1 batch containing the transfer was sequence
3, actual successful tx
0x740d48e6e532dc19320c5f7861e777479a21bf2ec00a21bfc982980a5f27cb8c
at block 221. Native RPC explicitly refused wrong-chain, unfunded and
stale-nonce transactions. Actual output in arbitrum-paired-evidence-20261220.log.
This completes the ordinary local Phase A path, not Phase B recovery or
public-chain finality. The native validator/staker/challenge path was
intentionally disabled; no rollup challenge proof or Ethereum PoS claim.

## Phase B: native recovery, 2026-12-20

`bash integrations/multichain/native-evm/run-arbitrum-paired.sh VERIFIED_CONTRACTS VERIFIED_NITRO VERIFIED_ANVIL VERIFIED_MACHINES NEW_DIR phase-b`

Exact prior pinned Nitro v3.13.0+b72783f executable digest checked before
policy vectors. The unmodified upstream L1 rollup contracts authorize
batch posting; the local sequencer and independent L1-only follower are
native Nitro. The initial policy run exposed a batch-poster L1 nonce race
when the faucet submitted the L1 funding deposit while the same signer
was posting batches. Mine the funding deposit before starting the sequencer
and batch poster. No contract or consensus rule changed. Nitro does not
expose net_peerCount; the wrapper enforces loopback-only interfaces and
no external routes. Local sequencer permits the negative paths to be
included and naturally revert instead of rejecting them pre-inclusion.

Actual successful run: eight native mined successes, 17 native mined
reverts, exact signed replay rejected. All 25 receipt statuses and block
hashes independently checked through the native follower. The follower
also verifies the fixed rescue address received exactly 1 ETH; owner
cancellation returns exactly 1 ETH accounting for native fees. The local
L1 authorized calldata batches are retained with transaction hashes and
canonical parent block hashes. Full evidence:
../evm-policy/evidence-arbitrum-20261220.json.
Native contract escrow only, not public rollup settlement, challenge
protocol, withdrawals or L1 PoS finality. Pinned Nitro and contract
BUSL-1.1 terms continue to limit this use to local non-production proof;
no upstream binary or third-party code redistributed in this delivery.
