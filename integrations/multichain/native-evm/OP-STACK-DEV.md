# OP Stack execution infrastructure (Phase A, partial)

Optimism and Base are separate targets. The official full OP node v1.22.0,
OP Reth v2.12.0 and Base node v1.2.0 OCI packages are digest-pinned in
../runtime-acquisition/rollups/pins.json. The exact Base native source
commit 8e28af24a0d45439f410e67b1b7847d9a7e7177c is identified by the
base/node release's versions.env (MIT notice retained).

Official full Linux amd64 deployer archives (MIT, release asset SHA256):

* [v0.10.1](https://github.com/ethereum-optimism/optimism/releases/tag/op-deployer%2Fv0.10.1):
  6b9406675cd686d2329370a1b6f76e0d9f54a56248480ad3b55dd54c91570fa0
* [v0.9.0](https://github.com/ethereum-optimism/optimism/releases/tag/op-deployer%2Fv0.9.0):
  0607b2a7f1544bfe6220b8eea975a341538ba3873abe6b1c566118ca30638bcc

Acquire the complete release tarball, check its SHA256 against the above
before extraction, then use the actual v0.9.0 executable. The current
v0.10.1 custom genesis attempt requires a nonzero SP1 verifier; the older
official version generates the required local genesis without fabricating
a verifier. The upstream embedded contracts and local genesis generator
are used unchanged. No external contract deployment is involved.

In an isolated loopback-only environment, generate a new private local
genesis directory with:

    bash integrations/multichain/native-evm/prepare-op-dev-genesis.sh optimism /absolute/path/op-deployer /new/private/genesis

Then execute using the exact isolated OCI loader/libraries and OP Reth
binary acquired by the rollups runtime script:

    node integrations/multichain/native-evm/op-stack-el-transfer.mjs optimism /absolute/path/op-reth /new/private/genesis/l2-genesis.json /new/private/ledger /absolute/path/ld-linux-x86-64.so.2 /absolute/path/usr/lib

The executed positive and negative boundaries are recorded in
op-stack-dev-evidence-20261219.log. These are actual native OP Reth
local-dev execution results, not L1-derived rollup settlement. Base's
separately generated custom genesis was accepted by its native execution
client, which did not produce a block or a transfer receipt. The Base
test uses the same script with kind base and the actual Base binary
(without loader arguments); the failure is retained rather than counted
as evidence of a successful payment. Paired consensus/derivation and
settlement remain to be integrated on both targets; neither is COMPLETE.

## Paired native Optimism (2026-12-20)

The complete official Foundry v1.11.0 Linux amd64 archive, SHA256
efd0d8fedb6d8d07c33a66ce3743fe146b63d5f7f673f3e5b77538a0e9088b99,
includes Anvil v1.11.0 (a85487150c92bfc121bd8e574288c60373253c0c).
Upstream MIT and Apache-2.0 notices are retained. The exact OP Batcher
1.19.1 complete OCI package is added to rollups/pins.json; all OCI
descriptors and the native executable were verified (see acquisition log).

The paired genesis script uses op-deployer v0.9.0 for Optimism and the
Base release's pinned v0.6.0-rc.3 for Base (official asset SHA256
94f717892f8c92d8434b6505237d4a7307b8c3b8284a269de92530d4f9f4ab1f,
MIT). It uses the upstream deployer's exact L1 state dump allocations,
not additional prefunds from the header generator. It retains the
fork activation configuration intact. Only old deployment-only keys
are removed from the newer header generator's Base input. Disposable
sequencer and batcher keys are generated via the existing ethers SDK
and enclosed in the private genesis directory.

    bash integrations/multichain/native-evm/prepare-op-paired-genesis.sh optimism /verified/op-deployer /verified/op-node /new/private/genesis

    OMEGA_BATCHER_KEY_FILE=/new/private/genesis/batcher-key \
    OMEGA_BATCHER_BIN=/verified/op-batcher \
    OMEGA_SEQUENCER_KEY_FILE=/new/private/genesis/sequencer-key \
    node integrations/multichain/native-evm/op-stack-paired-transfer.mjs optimism /verified/anvil /verified/op-reth /verified/op-node /new/private/genesis/l1-genesis.json /new/private/genesis/l2-genesis.json /new/private/genesis/rollup.json /new/private/ledger /verified/ld-linux-x86-64.so.2 /verified/usr/lib

Execution was on a loopback-only ledger. Both L1 and L2 genesis hashes
equaled the exact native deployer rollup configuration. Anvil's local
fixture balance RPC funded the public dev faucet on L1; a signed L1
transfer then funded the authorized disposable batcher. Native OP Node,
OP Reth and OP Batcher executed the real ordinary 0.1 ETH L2 transfer
and submitted actual calldata batches to the genesis-authorized L1
inbox. The rollup's L1-derived safe head reached block 74, beyond the
transaction's block 70; canonical receipt block hash and successful
L1 inbox receipts were checked. Wrong-chain, unfunded signer and replay
were rejected. Actual output in optimism-paired-evidence-20261220.log.
The batcher throttling flag is disabled solely for the isolated local
Reth API, which does not expose miner_setMaxDASize. Calldata is used
rather than blobs; no beacon node or public PoS finality is claimed.

Optimism Phase A ordinary native SDK-to-ledger and L1-derived safe
confirmation is established on this isolated execution setup. This
does not verify live Ethereum consensus finality, withdrawals, a fault
proof, bridge settlement, or novel recovery. The Base row remains
independent and requires its own actual native receipt/evidence.

Base's corrected matching disposable sequencer key and exact official
v0.6.0-rc.3 L1/L2 genesis reached native Base consensus startup, but
Base v1.2.0 panicked fetching the L1 beacon genesis endpoint despite
its documented slot-duration override. See base-paired-blocker-20261220.log.
No simulated beacon endpoint is used; Base native consensus and payment
are not verified by this attempt.

### Actual independent Base ledger via compatible OP Node

The alternative uses Base's own official v1.2.0 native Base Reth
execution binary, the separate Base-pinned 0.6.0-rc.3 generated
genesis/config and the compatible upstream OP Node v1.22.0 consensus/
derivation client. It does not simulate a beacon endpoint or substitute
Optimism's genesis. Set OMEGA_BASE_CL=op-node and use the separate Base
genesis/rollup, verified base-reth-node, op-node, Anvil and batcher.
The Base execution binary does not require the OP Reth loader arguments.

    bash integrations/multichain/native-evm/prepare-op-paired-genesis.sh base /verified/op-deployer-0.6.0-rc.3 /verified/op-node /new/private/base-genesis

    OMEGA_BASE_CL=op-node \
    OMEGA_BATCHER_KEY_FILE=/new/private/base-genesis/batcher-key \
    OMEGA_BATCHER_BIN=/verified/op-batcher \
    OMEGA_SEQUENCER_KEY_FILE=/new/private/base-genesis/sequencer-key \
    node integrations/multichain/native-evm/op-stack-paired-transfer.mjs base /verified/anvil /verified/base-reth-node /verified/op-node /new/private/base-genesis/l1-genesis.json /new/private/base-genesis/l2-genesis.json /new/private/base-genesis/rollup.json /new/private/base-ledger

Actual separate Base ledger (19883, parent 19882) delivered 0.1 ETH,
confirmed at L2 block 130. A real authorized calldata batch landed on L1
block 11; L1-derived safe L2 head 165 and canonical receipt hash matched.
Wrong chain, unfunded signer, nonce replay rejected. Evidence in
base-paired-evidence-20261220.log. Base ordinary native Phase A path is
verified via this specific compatible combination; native Base Rust
consensus v1.2.0 startup remains blocked as recorded above. No claim of
Base Rust consensus verification, L1 beacon/PoS finality, blob DA,
withdrawals, fault proofs, or recovery policy. The verified local
fixture uses Anvil funding and actual native signed transactions.

### Native OmegaVault lifecycle — independent Optimism and Base (Phase B)

Execute the prior pinned paired-ledger command for each target with
`OMEGA_PHASE_B=1` and its own genesis/config, batcher and sequencer
fixture. The exact upstream execution binaries are distinct:
OP Reth 2.12.0 (Optimism) and Base Reth node 1.2.0 (Base), both with
compatible OP Node 1.22.0 and OP Batcher 1.19.1; exact binary hashes
and licenses are retained in the acquisition records. The unchanged
OmegaVault policy creation hash is
`0x3776aecc9ef7734f495e907d50cf8614cb1ff9b9cb3f863d77343ad552e37cf4`
(solc 0.8.26, GPL-3.0 compiler/MIT wrapper; OpenZeppelin 5.6.1 and
ethers 6.17.0, MIT). Each independent native target produced eight
successful and 17 reverted receipt-bearing transactions, including
owner enrollment, distinct 2-of-3 guardian quorum, resettable
inactivity, heartbeat invalidating approvals, role/destination denials,
fixed 1 ETH recovery, owner cancellation (L2 gas plus L1 data fee
reconciled) and exact signed replay rejection. The native OP-derived
safe L2 head reached every receipt block and the corresponding native
L1 batch inbox accepted actual calldata transactions. Canonical
receipt blocks and recipient balance were verified independently.
See `../evm-policy/evidence-optimism-20261220.json` and
`../evm-policy/evidence-base-20261220.json`.

A stale local Base genesis accelerated block production while catching
up to wall time; the nominally early approval actually reached an
eligible block and was correctly accepted. Regenerating the isolated
Base genesis with the same pinned upstream deployer and fresh
disposable roles corrected the test fixture, without changing the
policy. The successful result is solely from that fresh native ledger.

No public finality, fault-proof, bridge, withdrawal or native Base
Rust consensus claim. Native contract escrow only. An independently
configured Arbitrum profile is in the shared vector runner but its
native lifecycle is not qualified by these OP-family receipts.
