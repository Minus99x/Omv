# Phase A — independent native Core integrations

Ordinary native base-coin transfers only; no recovery contract or novel policy.
Each complete official Linux x86_64 Core distribution supplies its native
wallet/account API, CLI, transaction serialization, signing, validation and node.
No Bitcoin consensus compatibility is assumed for the forks. No upstream code or
binary redistributed; original MIT license notices retained here. Exact package
and chain-specific genesis hashes are enforced by the launcher.

| Native distribution | Version | SHA256 of complete archive | Source / integrity |
|---|---|---|---|
| Litecoin Core | 0.21.4 | 857fc41091f2bae65c3bf0fd4d388fca915fc93a03f16dd2578ac3cc92898390 | [official release](https://github.com/litecoin-project/litecoin/releases/tag/v0.21.4), SHA256SUMS.asc |
| Dogecoin Core | 1.14.9 | 4f227117b411a7c98622c970986e27bcfc3f547a72bef65e7d9e82989175d4f8 | [official release](https://github.com/dogecoin/dogecoin/releases/tag/v1.14.9), SHA256SUMS.asc |
| Bitcoin Cash Node | 29.2.0 | 23bbe9ff749136a9b832a2a59023ce76a5391322c1ea2f4f24b5b91f035081bc | [official release](https://github.com/bitcoin-cash-node/bitcoin-cash-node/releases/tag/v29.2.0), GitHub release asset SHA256 |

All three local archive SHA256 values matched the published values.
The LTC/DOGE signed checksum lists were read, but their PGP signatures were
not independently verified. The BCH signed manifest URL returned HTTP 404;
the exact official release asset SHA256 was independently fetched and matched.
License copies come from the corresponding exact source tags.

From repository root (pre-acquire the verified archive; kernel loopback-only):
```sh
bash integrations/multichain/native-utxo/run-disposable.sh litecoin /path/to/litecoin-0.21.4-x86_64-linux-gnu.tar.gz
bash integrations/multichain/native-utxo/run-disposable.sh dogecoin /path/to/dogecoin-1.14.9-x86_64-linux-gnu.tar.gz
bash integrations/multichain/native-utxo/run-disposable.sh bitcoin-cash /path/to/bitcoin-cash-node-29.2.0-x86_64-linux-gnu.tar.gz
```

Dec 19 actual integration-only execution: all three passed. On fresh isolated
regtest ledgers, the native wallet created distinct addresses and signed a
chain/genesis-bound challenge; tampered challenge and wrong address failed
native verification. The native wallet funded one outpoint, constructed and
signed the exact spend (wrong/empty native key list could not complete it).
Each node rejected the unauthorized unsigned broadcast (-26 mandatory script
verification), accepted the real signed transaction, mined it, independently
queried the original spent outpoint and recipient output (100,000,000 base
units), and denied confirmed replay (-27). Each retained log includes the
actual transaction and block hash and zero peers. Network guards, temporary
datadir/HOME, cleanup, disposable keys and disabled P2P are required.
The same-wallet fixture tests address ownership and native input authorization,
not multiwallet connector interoperability or any guardian/timelock guarantees.
No live network or production wallet is supported. Litecoin uses legacy
P2PKH for the native signmessage API; BCH uses native CashAddr; no claim
about other address or script types. No upstream suites were rerun.
