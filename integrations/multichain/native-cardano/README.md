# Cardano Phase A native Conway infrastructure

The disposable test uses the complete official IntersectMBO Cardano node/CLI/testnet release and the existing EMURGO CSL package for actual UTxO construction, Ed25519 signing and witness verification. Gouroboros implements the native Ouroboros node-to-node handshake, TxSubmission2, ChainSync and BlockFetch; OmegaVault supplies only integration glue. The existing CIP-8 ownership proof and emulator evidence remain unchanged.

## Exact acquisitions

* [Cardano 11.2.4](https://github.com/IntersectMBO/cardano-node/releases/tag/11.2.4), CLI 11.7.0.0, source revision `206291115de9cc2c6661827e60748468062f421b`, official Linux x86_64 release archive SHA256 `fb69ec27ecf7ccaa9b44cdc0d4b3cc1e1a97898947b649a451faa9cd48ed5540`. Apache-2.0; exact source tag LICENSE retained. [Upstream tag test results](https://tests.cardano.intersectmbo.org/test_results/node/tag_11_2_4.html) accepted for unchanged upstream code.
* [gouroboros v0.216.1](https://github.com/blinklabs-io/gouroboros/tree/v0.216.1), source revision `29dde81fd16362068a7d9e17f50c1c33b3a759d7`, Apache-2.0, Go module zip checksum `h1:3MaIN+wnp4+wncENpfZtcnA9hIzk6SgMBerRZDZfjYA=`, mod checksum `h1:QeShbrBfFhu3hTjXJ7f8VawHDM03znQRWZXPfoNa1qU=`. Transitive versions and hashes in peer/go.mod and peer/go.sum; full modules retain their original license text, with reviewed license file checksums in peer/module-licenses.json. No custom protocol/crypto implementation.
* [Go 1.26.12](https://go.dev/dl/), linux-amd64 archive SHA256 `625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f`, BSD-3-Clause, LICENSE and PATENTS retained.
* `@emurgo/cardano-serialization-lib-nodejs@17.0.0`, MIT, exact shared package-lock integrity. Full original package installed; LICENSE retained here. Other existing Cardano integrations remain pinned in the shared package lock.

Acquire the official release and toolchain, verify archive SHA256 values above, extract the complete release; place Go on PATH. From the shared workspace, use the existing locked npm installation. The new Go module requires no upstream test-suite execution. Python 3 with PyYAML, jq, Node and bash are used only for local test orchestration. Run from repository root:

```sh
bash integrations/multichain/native-cardano/run-disposable.sh /path/to/pinned/cardano/bin /tmp/cardano-receipt.json
```

The runner creates fresh disposable keys and genesis, one block producer and one separately running follower, only 127.0.0.1 peers, no public/bootstrap/ledger-discovered peers, testnet magic 424242, Conway, and temporary directories removed after execution. It omits optional local Unix sockets, because this environment explicitly rejected AF_UNIX. The official node's standard network protocol is used rather than proxying or bypassing socket restrictions. The documented `Network.TxSubmissionInitDelay` is set to 0 only on this disposable topology (the default 60s delay explained the first two peer body-request timeouts). Non-consensus setup removes the generated test-only Dijkstra hardfork setting.

## Verified native result (2026-12-20)

The exact committed runner exited 0. Its actual result is in `evidence-20261220.json`, containing the SDK-derived hashes, signed transaction CBOR (no private keys), native mempool events, producer's forged block, follower's later adoption, and the block and exact outputs fetched independently from the follower using the pinned protocol SDK. The follower's adoption log is rate-limited, so direct BlockFetch from the follower supplies the transaction inclusion evidence. Node mempool logs expose shortened transaction IDs and generic ledger rejection, not a detailed witness-error code. The wrong signer was distinct from the input owner, and both otherwise-balanced transactions spent the same fresh genesis input; the bad one was explicitly rejected before the good transaction was submitted. The bad ID was absent from the entire fetched chain. A body request alone is not acceptance. The native ledger accepted the good one and the recipient output was exactly 2,000,000 lovelace (2 ADA). This is Phase A native infrastructure only; it is not a mainnet, production-readiness, novel policy, guardian quorum, or recovery proof.
