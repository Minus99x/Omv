# XRPL native recovery authorization (reduced semantics)

Reconciles the original reviewed XRPL standalone candidate (2026-12-14)
into the shared multichain SDK workspace without overwriting either history.
Uses [rippled 3.1.3](https://github.com/XRPLF/rippled/tree/3.1.3), ISC
(see pinned LICENSE.md), and existing exact xrpl 6.0.0 lock, ISC. Official
Linux x86_64 .deb from
https://repos.ripple.com/repos/rippled-deb/pool/stable/rippled_3.1.3-1_amd64.deb
has SHA-256 2d7bcca6c8148c395d827681870a5e033521719c2d2c34b64d2cf923af3aa07c,
as published in the official noble/jammy stable binary-amd64 package indexes.
No upstream source or binaries redistributed. This tested package is not
a statement that this is the newest release or a production security review.

Install existing shared lock, then from repository root:
```sh
bash integrations/multichain/xrpl-policy/run-disposable.sh /path/to/rippled_3.1.3-1_amd64.deb
```
The wrapper verifies package integrity, rejects external network interfaces
and routes, extracts rather than installs the package, starts standalone on
loopback only, uses a temporary home and fresh ledger, and tears down the node.
Known public standalone genesis key is used only to fund random test accounts.
The SDK generates keys, builds, signs, combines signatures and hashes transactions.
For the recovered regular key, the pinned SDK's documented Wallet masterAddress
option identifies the original account while the regular key signs.

Actual 2026-12-18 run: 11 validated successful transactions and 5 native
admission denials; transaction and validated ledger hashes retained in
evidence-20261218.json. Owner enrolled three guardians (two required), nominated
an initial regular key and disabled the master key. Owner then cancelled the
signer list, and the previously signed rotation was rejected. After reenrollment,
one guardian and an outsider quorum failed, true quorum rotated the regular key,
exact signed replay and old-key payment failed, and the new regular key actually
transferred 1,000,000 drops to the nominated replacement address. The recipient
balance increased by exactly that amount. The native quorum subsequently rotated
to an arbitrary key outside the policy, which proves the boundary.

Native signer-list authorization does **not** enforce resettable owner inactivity,
heartbeat resets, or an immutable payout/recovery key. The adapter nominates a
replacement; this is not a native guarantee. Owner cancellation removes the
signer list through a regular-key-signed account transaction; it is not a
time-bound inactivity veto. The test is real standalone XRPL, not a mainnet
transaction or a claim that Hooks are available on XRPL mainnet. A chain-native
mechanism with canonical OmegaVault guarantees remains necessary.

## Independent single-signing integration

Use the complete MIT-licensed OWS core 1.4.5 pinned in ../ows-signer;
the native XRPL SDK remains the encoder and signature/authorization verifier.
The detached reader binds the validated ledger, account sequence, expiry,
master/regular key authorization and signer-list snapshot. Disabled master
and replaced regular-key signatures are explicitly rejected. The OWS API
accepts native unsigned single-signing serialization; it does not support
the SDK's signer-specific multisigning serialization in this pinned version.
Native guardian multisigning therefore remains the existing XRPL SDK path.

```sh
bash integrations/multichain/xrpl-policy/run-disposable.sh /path/to/rippled_3.1.3-1_amd64.deb ows
```

Actual isolated rippled 3.1.3 execution exited 0: 11 validated successes
(including three funding transfers), five native denials, and two explicit
detached review authorization denials. Native OWS signs enrollment, initial
regular-key update, master disable, cancellation, reenrollment and payment
under the recovered regular key. Native SDK guardian signatures authorize
the rotation; the replacement payment delivers exactly 1,000,000 drops.
See ows-evidence-20261218.json for transaction and validated ledger hashes.
The arbitrary-key rotation is intentionally successful: this remains
reduced semantics and is not a canonical OmegaVault recovery policy.

## Independent native escrow counterexample — 2026-12-20

The same verified official rippled 3.1.3 package and existing locked xrpl
6.0.0 SDK (ISC) run a separate escrow-only experiment, without repeating
the prior regular-key tests:

```sh
bash integrations/multichain/xrpl-policy/run-disposable.sh /path/to/rippled_3.1.3-1_amd64.deb escrow
```

The native [EscrowCreate](https://xrpl.org/docs/references/protocol/transactions/types/escrowcreate)
and [EscrowFinish](https://xrpl.org/docs/references/protocol/transactions/types/escrowfinish)
references provide the exact public empty-preimage fixture used here. It
is deliberately **not** a secret or guardian proof. The standalone
ledger advances using its official ledger_accept API; close times are
read from validated ledger headers, not a simulated coordinator clock.
No runtime overrides, new dependencies, external connections or real funds.

Actual execution exited 0: nine validated successes (including three
funding transfers) and five native denials, four of which are included
and validated tec failures. A real owner enrolls a 2-of-3 signer list,
then creates a fixed-recipient conditional XRP escrow. The node rejects
early finish and immediate owner cancellation; after a native signed
owner activity transaction the escrow schedule and recipient remain
unchanged. At maturity, absent or wrong fulfillment is rejected.
A distinct, non-enrolled outsider then submits the matching public
fulfillment alone. The intended recipient actually gains 1,000,000 drops;
the outsider pays only their own fee. Replay fails. A second escrow
expires and the outsider's cancel returns 1,000,000 drops to the owner.
Actual validated ledger/transaction hashes and result codes are in
[escrow-evidence-20261220.json](escrow-evidence-20261220.json).

This independently confirms native escrow fixes the recipient but
does not use the source account's enrolled guardian quorum as its
authorization mechanism, does not reset from signed owner activity and
does not permit immediate owner cancellation. The expiry path is not
owner-exclusive. A threshold-held secret would add off-chain trust,
not native distinct-guardian identity enforcement. Existing signer-list
rotation evidence and the Phase B BLOCKED classification remain intact.
No assumption about deployed SmartEscrow, Hooks, testnet or mainnet.
