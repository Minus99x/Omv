# Safe upstream reuse: offline MultiSend inspection

OmegaVault now adapts Safe Protocol Kit's `decodeMultiSendData` packed batch
decoder into an offline inspection module and command. This is a deliberately
bounded first Safe integration, not a Safe wallet or recovery module deployment.

## Pinned provenance and license

- Repository: https://github.com/safe-global/safe-core-sdk
- Revision: `46e3c342cc992758944b99af79f3c8a9af137254`
- Source: `packages/protocol-kit/src/utils/transactions/utils.ts`
- Source Git blob: `cf67fcd1226849bdb4ba467f7bef7ce7378803f2`
- License: MIT, copyright 2021–2024 Safe Ecosystem Foundation. Full notice retained
  in `licenses/safe-protocol-kit-MIT.txt`.
- Exact source: https://github.com/safe-global/safe-core-sdk/blob/46e3c342cc992758944b99af79f3c8a9af137254/packages/protocol-kit/src/utils/transactions/utils.ts

## Adaptation and review

Retains Safe's packed field order: operation (1 byte), destination (20 bytes),
value (32 bytes), data length (32 bytes), and data. Replaces the SDK's general
Viem ABI dependency with a restricted parser for `multiSend(bytes)` only.
Adds canonical offset, exact length, zero padding, operation, truncation,
uint256 precision and bounded-work checks. Addresses are displayed in lowercase
rather than EIP-55 checksum format. Inputs above 1 MiB or 1,000 calls are rejected.
These are inspection limits, not claimed Safe protocol limits.

The security review here covers this small parsing adaptation and synthetic
adversarial tests. It is not a certification of Safe or OmegaVault. Safe's
advisory page was unavailable through web retrieval; maintainer source and
license were read through the GitHub connector. No Safe signing, provider,
relay, deployment, or transitive package dependency is installed.

## Use

Put public `multiSend(bytes)` calldata in a UTF-8 hex file, then run:

```sh
npm run safe:inspect:offline -- /path/to/public-calldata.hex
npm run test:safe-offline
```

The report exposes each operation, destination, exact value and raw calldata,
plus the indexes of direct delegate calls. It never approves a transaction.
Nested calldata remains opaque. An empty delegate-call list does not establish
safety: ordinary calls can change owners, enable modules, approve spending, or
invoke nested batches. Chain identity, contract bytecode, Safe nonce, signatures,
quorum, heartbeat and recovery eligibility require separate verification.

Existing OmegaVault recovery contracts and their compiled artifacts are not
replaced. A complete Safe account adapter needs explicit policy mapping and
deployment identity verification before it can participate in recovery.
