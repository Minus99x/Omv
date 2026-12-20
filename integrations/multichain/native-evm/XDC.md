# XDC native infrastructure — Phase A

Official upstream [XDPoSChain v2.7.1](https://github.com/XinFinOrg/XDPoSChain/releases/tag/v2.7.1)
had no prebuilt release assets. Acquired the complete official tagged source
archive (not a reimplementation), then built the unmodified native node and
upstream puppeth genesis manager.

| Package | Exact pin | SHA256 |
|---|---|---|
| [XDPoSChain source archive](https://codeload.github.com/XinFinOrg/XDPoSChain/tar.gz/refs/tags/v2.7.1) | v2.7.1 | 94f3c6a2af570bbe0c5d5de3991ea3235d5f5c06d4fada62d1001e826769f6ab |
| XDPoSChain go.mod | same tag | 1170e92302350c3d664d1f633e30b8cdabaa1fb852a6a2667e88ec66d651d24e |
| XDPoSChain go.sum | same tag | a4e6504a9c0fe3d33ea692957ee30438030e25d61d698673aa54449a4af9a0e1 |
| [Go Linux amd64](https://go.dev/dl/go1.23.12.linux-amd64.tar.gz) | 1.23.12 | d3847fef834e9db11bf64e3fb34db9c04db14e068eeb064f49af747010454f90 |
| locally built XDC executable | 2.7.1-stable | f5d0af3b23bac565a7cde255764f22a970ae24622986f0e300fcd3f2431d9161 |
| locally built puppeth executable | same tag | 9e5a497a9240f9ff05e6cb72b9d313655761f2253aa4f589623e46ba491e03ec |

The source archive digest is measured from the tagged official download, not
an independently signed release digest; Go archive matched its official
published SHA256. Go dependencies checked against the tag's go.sum and
sum.golang.org. Preserve exact XDC GPL-3.0/LGPL-3.0 notices, and Go BSD-3-Clause
license. Ethers 6.17.0 MIT with the existing exact package-lock was reused;
no dependencies or upstream source redistributed.

Reproduction (source and compiler archives extracted under the indicated
paths; verify the table before extraction and building). The build hashes
identify the actual tested artifacts, not a reproducible-build guarantee.

```bash
cd /tmp/omega-phase-a/xdc-source/XDPoSChain-2.7.1
export PATH="/tmp/omega-phase-a/go-release/go/bin:$PATH"
export GOCACHE=/tmp/omega-phase-a/go-cache GOMODCACHE=/tmp/omega-phase-a/go-mod
export GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GOTOOLCHAIN=local
go build -mod=readonly -o /tmp/omega-phase-a/XDC-v2.7.1 ./cmd/XDC
go build -mod=readonly -o /tmp/omega-phase-a/puppeth-xdc-v2.7.1 ./cmd/puppeth
# From OmegaVault repository root inside a loopback-only environment:
bash integrations/multichain/native-evm/run-xdc-local.sh \
  /tmp/omega-phase-a/XDC-v2.7.1 /tmp/omega-phase-a/puppeth-xdc-v2.7.1
```

Initial clean-environment Go acquisition failed resolving the authorized
proxy; building with the standard authorized package proxy succeeded.
The upstream CLI rejected `--dev` as undefined, so use upstream puppeth
instead. Puppeth generates a disposable XDPoS v2 chain ID 19880,
V2 switch at block zero, two-second mining period, one freshly generated
validator and its genesis funding (not an existing wallet), without
selecting any SSH/deployment functions. EOF after writing genesis is expected.
The first mining attempt returned "invalid gas limit: have 50000000, want
4700000 +-= 4588"; setting the native miner gas limit to the generated
genesis limit corrected this without upstream changes.

The runner checks no external interface/route, disables discovery, bootnodes,
WS, IPC, NAT and peers, binds RPC to loopback, and deletes all ephemeral
datadir/key material. The SDK signs an EIP-191 challenge and rejects wrong
owner/modified challenge, funds a fresh owner, builds/signs and submits a
native legacy EIP-155 transfer to another fresh account, validates the
receipt and canonical block with two successor blocks, and independently
checks the exact recipient delta. Wrong chain, unfunded outsider and
confirmed nonce replay must be denied by the native node. The native XDPoS
v2 QC log confirms the same receipt block. See
[xdc-evidence-20261219.log](xdc-evidence-20261219.log).

Scope: actual XDC v2 local execution with a single masternode and reduced
local network configuration, not full validator-network security or
mainnet proof; ordinary native XDC only. No novel patent logic or recovery
claim.

## Phase B — native vault lifecycle, 2026-12-20
Rebuilt the already pinned complete official XDPoSChain v2.7.1 source
using the pinned Go 1.23.12 distribution and original go.mod/go.sum.
Source archive lacks Git metadata; `go build -mod=readonly -buildvcs=false`
produced XDC SHA256 8fd468da3de62a2e8e2c5ed2b2e35be739a5dc1282daf33f865f2c770c80b883
and puppeth SHA256 129c9ff834122ee65e5554628cf76f6cbb9af3ed05500724a6239d324a71657f.
Original license notices and Phase A evidence remain unchanged.

`bash integrations/multichain/native-evm/run-xdc-local.sh /verified/XDC /verified/puppeth phase-b`

The first attempt compiled for Paris; genuine native enrollment reverted
because official puppeth's generated genesis activates Byzantium rather than
the later EVM fork set. The same pinned solc 0.8.26 and OpenZeppelin 5.6.1
compile the unchanged vault source for Byzantium in the XDC profile only.
No native validation or fork settings were weakened. The corrected ledger
confirmed 8 successes and 17 mined reverts; fixed 1 XDC rescue and owner
cancellation, owner heartbeat resetting the inactivity/approval round,
distinct guardian quorum and terminal/replay protection. Every receipt block
was read back canonically and the native XDPoS QC committed through the
last receipt block 57. Full receipts: ../evm-policy/evidence-xdc-20261220.json.
Only disposable native XDC escrow, no public-network or multi-validator
consensus qualification.
