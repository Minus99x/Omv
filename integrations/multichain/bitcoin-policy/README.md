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

### Detached PSBT wallet review on actual Core regtest (2026-12-18)

The new public-only `prepareBitcoinPsbtReview` accepts the native Core
public-descriptor-enriched PSBT, exact regtest genesis, outpoint, consensus
P2WSH script, satoshis, expected sequence, selected recipient, fee and
authorized public key. It rejects mismatches and already signed/finalized
inputs; reconstructs a minimal one-input/one-output PSBT using the
upstream library; verifies the returned native SIGHASH_ALL partial
signature against the exact reviewed PSBT and key; and consumes consent
once. It neither holds any signing key nor broadcasts. The prospective
recipient and fee are explicitly approved **by the wallet**; this cannot
add a covenant to Bitcoin. Regtest, single-input P2WSH, a single output
and SIGHASH_ALL only. Caller must supply independently trusted live
outpoint state and policy; network access, wallet distribution and
production approval UI are not implemented here.

All dependencies already exist in the shared pinned lock: bitcoinjs-lib
7.0.5, ECPair 3.0.2, @bitcoinerlab/secp256k1 1.2.0 (each MIT with
upstream license files). No new package or cryptography primitive.

```sh
OMEGA_BTC_DETACHED=1 bash integrations/multichain/bitcoin-policy/run-disposable.sh /path/to/bitcoin-28.0-x86_64-linux-gnu.tar.gz
```

This variant actually used a separate disposable SDK wallet process with
four freshly generated keys, a public-only review process, and Core's
public descriptor PSBT enrichment, combination, finalization, mempool
validation and mining. No recovery private key or private descriptor
passed to Core or the review process. Eleven detached partial signatures
were checked for exact response, wrong signer, tamper and one-use consent;
eight changed review scopes were denied before signing. Four real mined
transitions: mature 2-of-3 guardian payout (99,990,000 satoshis), owner
renewal, second guardian payout and owner cancellation. Immature,
replayed, stale and cancelled outpoint spends were rejected by Core;
one-guardian PSBT remained incomplete. The second mature spend still
demonstrates arbitrary-recipient capability, not fixed destination.
Unrelated ordinary owner-spend timing was already verified in the earlier
Core-wallet run and was deliberately not repeated in this variant.
Exact newly mined block hashes, transaction IDs, amounts, outpoints
and rejection reasons: `detached-ledger-evidence-20261218.json`.
No live assets, user keys, or claim of canonical Bitcoin semantics.
