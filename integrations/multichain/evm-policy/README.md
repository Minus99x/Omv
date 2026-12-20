# OmegaVault Ethereum native ETH vault — Phase B

Original policy, dedicated escrow rather than control of an existing wallet.
The native constructor binds the owner to the signed deployment, immutable
destination, delay and distinct guardian addresses. Owner heartbeat resets
the clock and advances the approval epoch. Each guardian may approve once
per eligible epoch; recovery requires both chain time and quorum, and pays
only the enrolled destination. Cancellation is owner-only and returns the
vault ETH. Terminal state and transaction nonce prevent reuse. There is no
arbitrary execution, upgrade, intermediate custodian or service signer.

Scope: native ETH held by this contract; not ERC-20, existing account
recovery, a Safe module, or a claim for other EVM networks. Heartbeats are
explicit, not arbitrary wallet activity. Forced ETH before closure is part
of the balance paid out; ETH forcibly credited after closure is stranded.
A rejecting recipient contract makes the recovery/cancellation revert
atomically. No multi-node consensus or mainnet settlement is claimed.
Independent security qualification and full app integration remain Phase C.

## Upstream packages and reproducibility

The shared exact packages ethers 6.17.0 and OpenZeppelin contracts 5.6.1
(MIT) remain unchanged. The complete npm solc 0.8.26 package (MIT wrapper;
bundled compiler GPL-3.0) is pinned in the separate package-lock.json;
license texts are included from the npm package and exact upstream
Solidity v0.8.26 and OpenZeppelin v5.6.1 tags. Compile output is verified
against compiler 0.8.26+commit.8a97fa7a.Emscripten.clang; optimizer 200,
Paris EVM target. Geth 1.16.5 official alltools archive pin/signature,
license notices and prior acquisition are in ../native-evm.
No upstream test suites were rerun.

From repository root (dependency acquisition before isolation):

    npm ci --prefix integrations/multichain --ignore-scripts --no-audit --no-fund
    npm ci --prefix integrations/multichain/evm-policy --ignore-scripts --no-audit --no-fund

Then in loopback-only disposable environment:

    bash integrations/multichain/evm-policy/run-ethereum-disposable.sh /path/geth-alltools-linux-amd64-1.16.5-737ffd1b.tar.gz

Actual execution 2026-12-20: 8 successful mined transactions and 17
native failed transaction receipts, plus exact signed replay rejection.
Independent block lookup confirmed transaction membership. Owner
heartbeat advanced round 1 to 2 and cleared approvals; new quorum approved
after the new deadline. Recovery transferred exactly 1 ETH to enrolled
destination; cancellation refunded exactly 1 ETH accounting for gas.
The retained evidence-geth-20261220.json is the actual runner JSON, with
transaction/block hashes recorded before destruction of the disposable
ledger. No live assets or user keys.
