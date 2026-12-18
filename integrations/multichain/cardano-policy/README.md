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
