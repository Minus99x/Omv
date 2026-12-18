# Bitcoin native delayed guardian spend (reduced semantics)

Reconciles the original reviewed Bitcoin Core 28.0 regtest candidate
(2026-12-14) without overwriting the prior branch. Uses Core's own
Miniscript descriptor, BIP68 relative locktime, wallet keys, PSBT
partial signing/combination, native mempool validation and mined blocks.
No third-party cryptography or consensus is rewritten. The existing
shared Bitcoin enrollment proof SDK remains separate.

Official [Bitcoin Core 28.0](https://bitcoincore.org/bin/bitcoin-core-28.0/)
MIT (pinned source COPYING) linux x86_64 full package
bitcoin-28.0-x86_64-linux-gnu.tar.gz with SHA-256
7fe294b02b25b51acb8e8e0a0eb5af6bbafa7cd0c5b0e5fcbb61263104a82fbc,
matched to official SHA256SUMS. This preserves the reviewed version,
not a current production recommendation; no upstream binaries redistributed.

Run from root:
```sh
bash integrations/multichain/bitcoin-policy/run-disposable.sh /path/to/bitcoin-28.0-x86_64-linux-gnu.tar.gz
```
The wrapper checks official hash and requires loopback/no routes, uses a
new temporary HOME and datadir, explicitly disables P2P, uses random Core
wallets, mines disposable regtest BTC and tears everything down. No
private descriptors, wallet keys, signed PSBTs or raw signed transaction
bytes are printed or included in the evidence. Regtest fallback fee is
configured because no fee-estimation history exists on a fresh ledger.

Actual 2026-12-18 run: guardian 2-of-3 delayed spend mined to the selected
recipient, received 99,990,000 satoshis; owner renewal, subsequent spend
of renewed outpoint, and owner cancellation additionally mined (four
policy transitions, block hashes and spent/outpoint balances retained).
An unrelated owner transaction was also mined and demonstrated that the
enrolled UTXO's age did not reset. Core mempool denied immature guardian
spend (non-BIP68-final), identical confirmed replay (txn-already-known),
stale and canceled outpoints (missing-inputs). Core's PSBT finalizer could
not complete with only one guardian; this is a signing-stage check, not a
broadcast ledger denial. Owner renewal consumes old UTXO and replaces it
with a fresh delayed UTXO, invalidating signatures of the old outpoint.
A second mature guardian recovery to an arbitrary recipient was mined.

**Boundary:** native relative timelock measures UTXO age, not ordinary
owner account inactivity; owner must actually consume/renew the outpoint.
The script does not constrain the recipient (explicitly demonstrated).
The selected rescue in the application is not a fixed destination
enforced by Bitcoin consensus. Cancellation consumes the output without
renewal. This is an actual native regtest recovery building block, not
canonical OmegaVault fixed-destination functionality, not live assets
or production qualification. No assumed covenant or hypothetical opcode.
