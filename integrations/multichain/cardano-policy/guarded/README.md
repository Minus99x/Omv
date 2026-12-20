# Cardano native owner-enrollment marker and canonical vault

This original guarded validator preserves the old spending-validator source,
blueprint and emulator receipts in the parent directory. Its reason for
existence is a demonstrated native enrollment design defect: arbitrary
datum-bearing deposits at a bare script address were not evidence of
owner-authorized enrollment. A guard token now authenticates the vault.

* Aiken official 1.1.24 Linux musl complete compiler archive, Apache-2.0,
  official release SHA256 c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13.
  https://github.com/aiken-lang/aiken/releases/tag/v1.1.24
* aiken-lang/stdlib v4.0.0, Apache-2.0, previously acquired complete upstream
  package reused; deterministic local sorted file SHA256 manifest digest
  7e54c07da2cf2e317a77bf252f2f343941fd3f9888f35665ad8e7c5cae036619.
  https://github.com/aiken-lang/stdlib/tree/v4.0.0
  Reproduce the tree digest from its package root:
  `find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum`.
* Existing Lucid 0.8.9 (MIT) and native peer package gouroboros v0.216.1
  (Apache-2.0) exact previously pinned locks unchanged.
* Existing official Cardano node 11.2.4 / CLI 11.7.0.0 (Apache-2.0)
  complete archive SHA256
  fb69ec27ecf7ccaa9b44cdc0d4b3cc1e1a97898947b649a451faa9cd48ed5540.

Both license notices retained. `aiken build` completed with 0 errors and 0
warnings. Plutus V3 native mint/spend hash
1af727070c9beec7cfe69c78dc47850353a1cb576bc42d4e577e12cb
and blueprint SHA256
7eb0f3a1716aa51dc9dd49a37c71d473a9715859078a7ca5bc669cc425a2db3f.

The owner consumes their own key-controlled unique seed input, explicitly
authorizes enrollment, and mints exactly one derived marker into a unique
vault output with a bound immutable policy datum. Direct unmarked deposits
are not valid enrolled vaults and cannot be spent through this policy;
the client must never direct deposits to an unmarked script address.
Heartbeat spends and replaces the same marker/Value, updates the
inactivity start, and invalidates signatures over the prior outpoint.
The distinct trusted guardians co-sign one exact recovery transaction
whose lower validity bound must be mature; the full Value (less marker)
goes to the fixed rescue. Owner cancellation pays the full Value to the
bound owner. Both terminal paths burn the unique marker. Native validator
checks finite time bounds, immutable configuration/value, exact destination,
and one vault input to avoid double satisfaction. Fees and collateral are
external, not taken from the marked vault. No service key.

## Actual isolated ledger

From root with the existing locked shared packages installed and exact
native binaries:
```sh
PATH="/verified/go1.26.12/bin:$PATH" bash integrations/multichain/native-cardano/run-policy-disposable.sh /verified/cardano-bin /tmp/evidence.json guarded
node integrations/multichain/cardano-policy/guarded/verify-native-evidence.mjs /tmp/evidence.json
```

The native Conway producer and independent follower run loopback-only
with generated disposable keys. Early attempts used a validity range
beyond the native time-translation horizon and were not counted as policy
denials. A larger official testnet epoch and finite legal intervals resolve
it. Native remote submission includes some invalid script transactions
with invalid transaction flag and collateral-only effects; other
phase-one failures are native mempool rejections. The verifier reads
produced outputs through the actual independently fetched follower blocks,
not the ordinary output list of an invalid transaction. Upstream
Aiken evaluator rejects generated protocol major 12; use Conway v10 only
for local execution-budget estimates with headroom. The native node
executes the validator under the actual generated protocol parameters.

On 2026-12-20 the run exited 0: eight independently confirmed valid
transactions (three setup, five policy transitions), seven independently
confirmed native phase-two-invalid transactions, and three native mempool
denials. Recovery 4f0a562a7fff7f8032f6f13dd57e35936abb86beda15fc4480f747e21d600389
at slot 640 delivered exactly 20,000,000 lovelace; owner cancellation
1ca8b331e46a84945d04d2016697e0689f1989d885bdce9432ba586a74931207
at slot 694 returned the same amount. Unauthorized/duplicate enrollment,
guardian heartbeat, early recovery after heartbeat, insufficient quorum,
alternate destination, and guardian cancellation were included invalid.
A stale signed transaction after heartbeat and newly signed terminal
replays spending the consumed inputs were denied. Native follower
confirmed no valid payout for native-invalid or rejected transactions.

The raw receipt file is retained verbatim, including the conservative
runner flag phaseBComplete:false because identical terminal transaction
bytes were not separately reoffered after the ledger had consumed the
outpoint. The separate receipt reconciliation validates exact signed CBOR
hashes, input lineage, marker and signer constraints, independent native
outputs and the three rejected outpoint spends. Newly signed attempts
to consume recovered/cancelled vaults are actual native replay negative
evidence, not just peer deduplication. Canonical Phase B acceptance for
native ADA escrow uses that stronger outpoint check, not an assertion of
an additional exact-byte replay test. The post-check is corroboration of
the actual native run, not another native test. Multiasset native guarded
ledger execution, wallet/UI, larger network finality and independent
security qualification are not established here.
