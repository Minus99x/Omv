# Native runtime acquisition — incomplete Phase A paths

These exact official packages were acquired and SHA256 matched their official
release asset digest on Dec 19. They are not redistributed. Version inspection
is *not* ledger verification and these targets remain incomplete.

| Target | Official full package | SHA256 | License |
|---|---|---|---|
| Polygon | [Bor v2.13.0 amd64 deb](https://github.com/0xPolygon/bor/releases/tag/v2.13.0) | fded87a459b6445709a3d32ff74109a9495997816406d2b778bc052e3e70e66a | GPL-3.0/LGPL-3.0 (exact tag notices) |
| Polygon | [Heimdall-v2 v0.14.4 amd64 deb](https://github.com/0xPolygon/heimdall-v2/releases/tag/v0.14.4) | 97cbe7e5b786dd51176226ec166194e21783732e9579b578d8c2a28ef1135724 | GPL-3.0 (exact tag) |
| TON | [TON v2026.11 full Linux x86_64 zip](https://github.com/ton-blockchain/ton/releases/tag/v2026.11) | fe521e96f230132564032773f6aa6d07ad4cb333e527a186892c70cc931253b0 | validator-engine source GPL-2.0-or-later with OpenSSL linking exception; library LICENSE.LGPL (v2), original package/component notices retained |

Bor extracted and `bor version` printed 2.13.0 commit
8b3c8bf9579881f54aa9f49daffcfe1f7369e963; Heimdall extracted and
`heimdalld version` printed 0.14.4. These independently verified packages
are not yet paired in a Polygon-specific local genesis/validator path;
compatibility and actual signed native receipt remain unverified.

TON complete release archive includes validator-engine, dht-server,
lite-client, Fift, FunC, Tolk, create-state, generate-random-id, TON libraries
and original notices. Direct AppImage version invocation failed due to
missing FUSE (not a ledger startup attempt). Using the release AppImage's
documented `--appimage-extract` and extracted AppRun, both validator-engine
and lite-client `--version` succeeded at commit
99143587e6babb2e577eadea0fc741cb1b413fab. The local benchmark runner in the
exact official source tag requires Python >=3.14 and bench-state-gen/bench-spam,
which are not in the complete release zip; available Python is 3.12.16/3.13.
No local validator was started. Do not count unchanged TVM emulator evidence
as a consensus ledger result. Acquire compatible official local-net tooling
and confirm actual ordinary wallet transfer on isolated network next.

## Polygon partial native Heimdall consensus — Dec 19

The exact Heimdall binary extracted from its SHA256-verified package has SHA256
`293462878daa91b1f47e79c684427e99109a29e397abac2ac881ce81d761441b`. The upstream `create-testnet --v 1 --n 0 --chain local`
command successfully generated an isolated Heimdall genesis, including a Bor
span, with new disposable validator material. The
`probe-heimdall-local.sh` runner uses explicit loopback endpoints, disables the
bridge, verifies the native CometBFT status and deletes temporary keys/state.
Actual height 1 and block hash are retained in
[heimdall-partial-evidence-20261219.log](heimdall-partial-evidence-20261219.log).
It logged connection refused to absent local Bor endpoint. This establishes
the Heimdall component's native startup/consensus only; no Polygon POL
transaction, actual Bor span pairing, L1 checkpoint, or ownership proof
is claimed by this probe.
