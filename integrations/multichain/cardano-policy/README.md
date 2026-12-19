# OmegaVault Cardano Plutus V3 recovery candidate

Original policy over Cardano's existing native transaction signing, UTxO, value,
and validity interval semantics. The Aiken v1.1.24 compiler and complete
aiken-lang/stdlib v4.0.0 (Apache-2.0) were obtained from their official projects.
Pinned Lucid Evolution lucid 0.8.9 and provider 0.4.8 (MIT) are reused through
the shared npm lockfile. Their upstream notices stay in the installed packages.
No Safe/EVM assumptions are made.

Build from this directory with Aiken 1.1.24: `aiken build`. The generated
Plutus V3 blueprint is checked in. From integrations/multichain, run
`npm ci --ignore-scripts && node cardano-policy/emulator-check.mjs`.
The integration uses the actual compiled script with Lucid's local UPLC
evaluation of the exact signed CBOR and upstream emulator UTxO execution; the evidence file records
the transaction IDs, execution units, consumed-input replay rejection and exact 20,000,000 lovelace payout. This is **not**
a native Cardano node receipt or independent audit.

The owner signs vault funding, heartbeat, and cancellation. Recovery requires
distinct guardian transaction signers (M-of-N) and a native validity lower
bound after the recorded inactivity period. Heartbeat consumes the previous
UTxO and advances the time conservatively, invalidating any signature over
the old input. Recovery pays the exact locked Value to the fixed address;
cancel returns it to the owner enterprise address. Fees come from external
inputs. Spending more than one vault of this validator in a transaction is
rejected to prevent double satisfaction. No service custody.

Remaining: a script cannot enforce provenance of arbitrary outputs sent to its
address. Production enrollment must identify a verified owner-signed funding
transaction or introduce an owner-authorized identity token. Persisted guardian
approvals are not implemented; the quorum co-signs the exact recovery
transaction. Native devnet execution, full multiasset regression,
wallet integration and independent security qualification remain unverified.

Native runtime attempt: official IntersectMBO Cardano node v11.2.4 Linux amd64
release archive (SHA256 fb69ec27ecf7ccaa9b44cdc0d4b3cc1e1a97898947b649a451faa9cd48ed5540),
bundled CLI 11.7.0.0, revision 206291115de9cc2c6661827e60748468062f421b.
Using the pinned binaries, `cardano-testnet cardano --num-pool-nodes 1
--testnet-magic 42 --slot-length 0.2 --active-slots-coeff 0.1` generated
genesis but failed to start: `Network.Socket.socket: permission denied
(Operation not permitted)`. Independently, `cardano-testnet create-env`
succeeded; manual node startup with that generated genesis, a topology with
empty local/public access points and disabled ledger peers, and host
127.0.0.1 likewise failed at `DiffusionErrored` with the same socket error.
No external node, external asset or hosted job was used. The native node
ledger execution remains unverified; local UPLC and signed emulator results
above are distinct evidence.

### Native multiasset preservation (December 18)

Run `node cardano-policy/emulator-check.mjs --multiasset` from
integrations/multichain. The same unchanged compiled Plutus V3 policy now
executes with a native token minted through Lucid's upstream signature
mint-policy builder and real owner-signed CBOR. Seven units minted; 3 units
plus 20,000,000 lovelace recovered to the fixed destination, and the second
vault's 3 units returned on owner cancellation. The partial-amount and
omitted-asset recovery transactions were rejected during actual UPLC
evaluation, in addition to the existing lifecycle negatives. Independent
emulator UTxO balances confirm the results, including no additional transfer
after replay. See multiasset-evidence-20261218.json (recovery ID
3891b19a2b9ec7bf56455180877fd2cb6a6b9754f303fb51371a64662091fcb8).
This adds verified multiasset VM/emulator coverage, not a full Cardano node
receipt. The native node and enrollment identity limitation above remain.

The reusable unsigned Lucid application client `client.mjs` now constructs
owner-signed enrollment (explicit signer), heartbeat, guardian recovery, and
cancellation builders with exact vault datum/UTxO address and locked Value.
It fails closed on mismatched vault configuration, non-key addresses,
duplicate guardians, insufficient quorum and invalid time bounds. This
client review path currently uses enterprise owner and rescue addresses;
the native contract supports a wider rescue address shape. All successful
lifecycle operations in both ADA-only and newly minted multiasset variants
now use this client; raw builders still exercise actual Plutus denials.
Both variants passed, including a mismatched-destination datum rejection at
the client layer. See client-ada-evidence-20261218.json and
client-multiasset-evidence-20261218.json. The client neither signs nor submits
and does not prove enrollment provenance of unrelated outputs. Native
validator and wallet connection remain pending.

### Verified enrollment lineage in the local emulator

`verified-vault.mjs` wraps the unsigned builders with a local-only
application reader. It requires complete signed enrollment/heartbeat CBOR
history, explicitly expected immutable policy and exact locked assets.
The existing lockfile's Lucid Evolution 0.8.9 (MIT), CML 0.1.2 (MIT; upstream
LICENSE, LICENSE-EMURGO and LICENSE-IOHK preserved in the package), and
provider 0.4.8 (MIT) supply native body hashing, witness verification,
transaction decoding and confirmed UTxO queries. No dependency changes.
The reader checks the owner required signer and actual signature for every
transaction, confirmation for every hash, exact output index/datum/address/
value, consumed predecessor linkage and increasing liveness time. On each
status read or action it independently checks that the exact tip still exists
unspent on the same emulator. Enrollment roots with Plutus script data are
outside this deliberately narrow path. This is not an arbitrary payment
scanner and it does not trust a timestamp or selected address alone.

Both ADA and multiasset cases execute the unchanged Plutus V3 script with
real signed transactions, evaluate exact CBOR, confirm owner enrollment and
heartbeat linkage, recover the entire 20,000,000 lovelace (plus three native
tokens in the multiasset case), and cancel a separate vault. Negative cases
include a forged owner witness with the same transaction body, an independently
confirmed outsider deposit without required owner authorization, wrong policy,
unrelated continuation, spent tip, early/quorum/destination/guardian-cancel
and replay checks; the multiasset case also rejects incomplete payouts.
The test uses a 45-second delay to leave time after emulator block confirmation.
See verified-client-ada-evidence-20261218.json and
verified-client-multiasset-evidence-20261218.json for the actual outputs.

The outsider deposit succeeds at the **ledger** and is rejected by the
**application**; this is still not native prevention of arbitrary script
deposits. The caller must retain the signed lineage and expected policy.
The root owner chooses the initial liveness timestamp. The reader uses only
the disposable emulator, not a remote provider or full node/finality proof.
Native Cardano node, wallets, independent security qualification and a
production history transport remain unverified.

### Independent Cardano wallet witness exchange

`witness-session.mjs` implements a one-use local witness collection session
over the completed unsigned transaction from the verified vault builder.
The exact transaction CBOR and CML body hash can be reviewed by separate
wallets. The session takes detached payment-key witnesses only, verifies
each with upstream CML against that body and the distinct required signers,
rejects duplicates and missing signers, and assembles via Lucid's native
`fromTx().assemble()` without possessing any wallet keys. The verified
vault's current UTxO is checked before collection and assembly, so an
owner heartbeat that consumes the old input invalidates the pending exchange.
The ledger validator, not the collection session, still enforces recovery.

In both ADA and multiasset emulator variants, two independent Lucid wallet
instances sign the exported CBOR with `partialSign.withWallet()`. Their
witnesses are independently verified, assembled and used for actual Plutus
V3 evaluation and signed emulator submission. Exact 20,000,000 lovelace
recovered; the multiasset variant also recovered three native tokens.
The negative tests reject detached non-key witnesses, outsider keys,
wrong body, duplicate signer, missing quorum, cancelled exchange and a
previously valid pending exchange after heartbeat. Both native payout and
owner cancellation still execute, including existing ledger replay denials.
Actual outputs: witness-ada-evidence-20261218.json and
witness-multiasset-evidence-20261218.json. No new dependencies.

This is a CIP-30-style detached witness workflow tested with disposable
in-process wallet sessions, not an installed CIP-30 browser extension,
remote wallet transport or native Cardano node verification. The unsigned
CBOR still needs independent wallet review; no service holds signing keys.

### Independent native wallet signatures (OWS 1.4.5)

The complete MIT OWS core package and native bindings are pinned in
../ows-signer. This adapter converts the upstream Cardano tagged verification
key witness list into a native transaction witness set using existing CML.
It accepts only one payment-key witness, verifies the body hash and actual
native signature against the expected payment credential, and uses the
existing independent witness exchange for recovery, including fresh tip checks.
The test-only wallet imports 96-byte disposable Ed25519-BIP32 keys; no user key
is used and no service signs or broadcasts. The app adapter sees only reviewed
unsigned CBOR and detached witness bytes.

```sh
cd integrations/multichain
node cardano-policy/emulator-check.mjs --multiasset --ows
```

Exited zero with 11 emulator-confirmed transactions (including four collateral
transactions and a mint), all positive signatures created by OWS, and actual
Plutus V3 evaluation on signed CBOR. Evidence: ows-multiasset-evidence-20261218.json.
Recovery delivers 20,000,000 lovelace plus 3 native test tokens; cancellation
returns the separate vault assets. Native evaluator denies early, under-quorum,
redirected, partial/omitted asset and unauthorized cancellation transactions;
spent input replay is rejected by the emulator. Changed review, wrong native
signer, stale/duplicate/insufficient witnesses and owner provenance checks also
passed at the integration boundary. No Cardano node or CIP-30 browser provider
was executed; production enrollment provenance remains an application check.
