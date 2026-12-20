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
