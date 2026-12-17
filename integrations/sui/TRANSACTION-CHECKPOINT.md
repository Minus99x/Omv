# Sui transaction infrastructure checkpoint

Upstream dependency: existing pin @mysten/sui 3.1.1. Canonical source https://github.com/MystenLabs/ts-sdks ; current SDK repository declares Apache-2.0, exact pinned release license and integrity not yet verified. API references: https://sdk.mystenlabs.com/sui/clients/executing and https://sdk.mystenlabs.com/sui/cryptography/signers/multisig . No custom cryptographic implementation.

Local Node v22.16.0: node --test transaction.test.mjs, 7 passed, 0 failed. Mock verifier and mock transport only; these are coordination tests, not native cryptographic or ledger evidence. Native bridge is unexecuted. npm registry DNS failed; no cached SDK found. No lockfile generated, no advisory clearance, no hosted CI or chain transactions initiated.

Remaining: pinned SDK install and runtime verification, local Sui ledger execution and rejection, actual chain-enforced proprietary lifecycle and recovery policy, user interface. No production readiness claim.
