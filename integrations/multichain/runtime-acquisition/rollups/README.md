# Phase A — immutable rollup runtime acquisition

This is infrastructure acquisition, not proof of local rollup execution or recovery.
The complete official Linux/amd64 OCI images (all layers, config, manifest and
selected executable bytes) were acquired anonymously and verified against the
immutable digests in pins.json. OCI layouts and executables are disposable local
downloads, not redistributed by OmegaVault. Upstream source licenses/notices
are retained alongside the pins; upstream dependencies retain their own licenses.
Nitro's BUSL-1.1 is not an OSI open-source license; this acquisition is for
nonproduction local engineering only under the exact license, not a production grant.

Reproduce acquisition in a fresh directory from this repository:
```sh
bash integrations/multichain/runtime-acquisition/rollups/acquire.sh /tmp/omv-rollup-images op-node op-reth base-reth nitro
```

The acquisition script verifies Crane's official release checksum before use,
pulls immutable OCI descriptors and verifies every referenced layer and config
before extracting the designated executables. No node is started by this script.
The recorded successful descriptor checks and version probes are in
acquisition-evidence-20261219.log. Version output alone is not ledger evidence.

* Optimism: op-node v1.22.0 executes a version probe; op-reth v2.12.0 is acquired
  but the host lacks GLIBC_2.44. The op-geth v1.101702.3 release is library-only,
  not a substitute execution node. A compatible CPU/OS runtime and paired
  local L1+L2 topology are still required.
* Base: base-consensus and base-reth-node v1.2.0 report their versions. The
  packaged basectl has no --version option. Native Base-specific local
  initialization, consensus and transfer evidence remain outstanding.
* Arbitrum: Nitro reports v3.13.0+b72783f. Native local ArbOS initialization,
  paired L1+L2 tooling and transaction evidence remain outstanding.

No Phase A row is completed by these checks. No upstream suite was rerun.
