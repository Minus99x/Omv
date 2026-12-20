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

## Follow-up: OP Reth host compatibility

The exact verified OCI layer contains matching official Wolfi userspace
libraries. The host GLIBC_2.44 error was resolved without replacing any host
libraries: `prepare-op-reth-runtime.sh` verifies that layer and each
extracted file, then use the image's loader explicitly:
```sh
bash integrations/multichain/runtime-acquisition/rollups/prepare-op-reth-runtime.sh /tmp/omv-rollup-images/op-reth-oci-layout /tmp/omv-op-runtime
/tmp/omv-op-runtime/usr/lib/ld-linux-x86-64.so.2 --library-path /tmp/omv-op-runtime/usr/lib /tmp/omv-rollup-images/op-reth-bins/op-reth --version
```
The successful native version probe is in op-reth-runtime-evidence-20261219.log.
Exact image SBOMs declare glibc and loader 2.44 LGPL-2.1-or-later, libgcc
and libstdc++ 16.2.0 GPL-3.0-or-later WITH GCC-exception-3.1; the complete
image retains its own original notices. SBOM SHA256:
- glibc-2.44-2.44-r32: d14fbc6b41596c630f7131f06228e00881d2fef69dc4e50483619dc505c0d9cf
- ld-linux-2.44-2.44-r32: 190ce605ed70cde55ef62b3a5387476087db1b839d00bfc0fe9ecfa11a9d68cb
- libgcc-16.2.0-r5: cb580bb2e44d95f409047d479a422e9d0bdf64fe6c8a3251b52903a338439c13
- libstdc++-16.2.0-r5: 152cd6ac83a70df215cf506b46dcfc425c2020b76870839302d4161d9fa1081c

No paired Optimism ledger execution is established by this compatibility fix.
