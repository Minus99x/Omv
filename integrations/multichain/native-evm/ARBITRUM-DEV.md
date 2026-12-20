# Arbitrum native ArbOS development ledger (Phase A partial)

Use the exact official Nitro v3.13.0-b72783f Linux/amd64 OCI acquisition in
../runtime-acquisition/rollups/pins.json. The BUSL-1.1 source notice applies
to this nonproduction local engineering use; do not infer production rights.
The complete image descriptors and executable digest were previously verified.

Run only in an isolated Linux environment with loopback and no other routes:
```sh
node integrations/multichain/native-evm/arbitrum-dev-transfer.mjs /tmp/omv-rollup-images/nitro-bins/nitro /tmp/omv-arb-dev-new
```
The runner fails closed without that isolation, generates disposable keys
in memory, uses official built-in arb-dev-test chain ID 412346 and native
ArbSys precompile, and never connects to an L1 or public endpoint. The
documented development-only flags disable parent-chain listener, batch
poster and staker. This is intentionally not a paired L1/L2 rollup.
The initial invocation failed with "multiple init methods supplied" because
the exact-tag chain default sets init.empty when no genesis state was
supplied; explicit --init.empty=false resolved the conflicting modes.
The successful output is arbitrum-dev-evidence-20261219.log: native ArbOS
version returned by precompile, signed transfer receipt, exact recipient
balance delta, ownership challenge, wrong-chain and unfunded signer rejection,
and replay rejection. Standard ethers v6.17.0 is unchanged.
A native rollup including L1 settlement/confirmation remains unverified;
Arbitrum stays INCOMPLETE. This is not Phase B recovery.
