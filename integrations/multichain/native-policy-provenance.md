# Native policy implementations carried into cumulative review

This additive reconciliation preserves the exact publicly accessible, verified chain-specific review files at their original paths. Source review branches, tags, original histories and proof files are untouched. No new ledger run is claimed; the artifacts below are retained evidence from the listed exact source revisions. The earlier root infrastructure READMEs describe initial candidates; the later policy-specific README/evidence controls the current scope.

| Family | Exact public source commit | Private backup source commit | Runtime evidence and limitations |
| --- | --- | --- | --- |
| Aptos | a88a77331cd7405eab9f83da6bacc851a0e2314c | f95604d411ca232f7b13e17403ff4d03add03f3e | [Move lifecycle and hardened isolated ledger](../aptos/omega_policy/README.md); [actual receipts](../aptos/omega_policy/aptos-hardened-evidence-20261218.json), native APT only. |
| Cosmos | b5b4400d42339b3914ec76d5a2d536a298a56133 | 154d8c592631285c5f55ae480af4640ac025f987 | [CosmWasm policy](../cosmos/omega-policy/README.md); [Gaia validator receipts](../cosmos/omega-policy/gaia-evidence-20261218.json), native stake-denom funds only; not universal Cosmos SDK portability. |
| TON | 281f4699eded8b8895509449beef5b5bf2b02870 | e58c6296c45e758ac73494e7252c33b60fba4b1f | [Tolk policy and native signed Wallet V4 message path](../ton/README.md); [TVM sandbox receipts](../ton/vault-intent-evidence-20261217.json), not full validator consensus. |

Each original dependency lock and version-specific license/source record is retained with its executable implementation. No private-only files were copied, and no source was overwritten. Chain runtimes remain isolated and use their own exact validated lockfiles; this is a cumulative review baseline, not a release or an automatic merge. Shared account, proof and SDK infrastructure remains in integrations/multichain, without replacing the independently verified chain code.
