# Cosmos SDK family — native infrastructure candidate

Official CosmJS 0.37.0; exact upstream tag https://github.com/cosmos/cosmjs/tree/v0.37.0 ; Apache-2.0 https://github.com/cosmos/cosmjs/blob/v0.37.0/LICENSE . Both package manifests declare Apache-2.0. No upstream source copied; use the packages as dependencies. This is a candidate pin, not a production security recommendation. Verify registry integrity, advisories and transitive lock before release.

The smoke runner uses a disposable local genesis wallet, generates a recipient wallet, checks the chain ID, constructs a native bank MsgSend, delegates signing and broadcast to CosmJS, retrieves the indexed receipt and checks the recipient balance delta. Loopback is a local test guard, not proof that an endpoint is a local chain; never proxy this runner to a live network. Do not supply customer or production mnemonics.

Observed local execution: Node v22.16.0, npm 10.9.2; npm test (7 passed, 0 failed, mocked client); node --check local-smoke.mjs passed. npm view @cosmjs/stargate@0.37.0 dist.integrity --fetch-retries=0 --fetch-timeout=5000 failed EAI_AGAIN for registry.npmjs.org; no matching npm cache or gaiad, simd, wasmd, docker or podman executable found. No native dependency install, actual ledger or guardian/recovery execution occurred.

Acceptance: install verified pinned dependencies in an isolated directory, start a disposable local Cosmos SDK node with transaction indexing, fund a disposable genesis account, and run node local-smoke.mjs http://127.0.0.1:26657 CHAIN_ID PREFIX DENOM AMOUNT FEE GAS with its local-only mnemonic on stdin. Retain real receipt and balance delta; independently query the node. Add native rejection tests (including invalid signature, insufficient funds and replay). Verify each distinct target chain and supported message semantics separately. Complete on-chain recovery policy, cancellation, replay guards and UI before release. Never equate a mock test or a native bank transfer with completed recovery.

## December 17 native signing execution

Installed registered @cosmjs/proto-signing 0.37.0 and @cosmjs/stargate
0.37.0, both Apache-2.0, using `npm install --ignore-scripts --no-audit --no-fund`.
The new lockfile preserves exact versions and integrity. The integration test
adds the already resolved @cosmjs/crypto 0.37.1 and cosmjs-types 0.10.1
as explicit dev dependencies (both Apache-2.0). Retain upstream licenses
with distributed packages. npm audit --json returned zero known findings
on the lock at the time of this test; this is not an independent audit.

`node --test transfer.test.mjs signing.test.mjs` ran 8 tests, 8 passed,
0 failed; one uses a disposable HD wallet and actual CosmJS protobuf
transaction signing rather than a mocked signer. It decodes signed MsgSend
and AuthInfo, checks the intended recipient, amount, fee and sequence,
and rejects changed chain ID, key, sequence and recipient using the upstream
signature verifier. The other seven are existing mocked transport checks.
No Cosmos node is installed in this runtime; the native transaction was not
broadcast and no on-chain liquidity or recovery is demonstrated. Guardian
quorum, inactivity, veto and actual ownership transition remain unresolved.
