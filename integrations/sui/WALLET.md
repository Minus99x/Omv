
For a separate confirmation step, supply walletReviewer(consentHost, selection, onSigned)
from wallet-consent.mjs as the panel review callback. Use a separate element for
consentHost. A trusted user gesture requests a signature from the connected
localnet wallet. onSigned receives the verified payload for review only. No automatic
broadcast is performed. Clear both panels on session changes. Run node consent-check.cjs
with the panel-check dependencies to exercise the disposable browser provider.

For a connected localnet session, mountLocalVaultWorkflow from local-workflow.mjs
composes the editable policy/action panel, separate wallet-signature consent,
explicit signed-transaction submission, and independently read recovery/cancellation
receipt. Provide distinct host elements and the trusted package, connected selection,
client and chain identifier. Editing the action invalidates pending reviews and
clears their controls; dispose on wallet or ledger changes. Submission requires a
second trusted user gesture and sends exactly the signed bytes once. If broadcast
or confirmation fails, check the displayed digest before attempting any new
transaction. The workflow is only for disposable localnet trials. Actual third-party
wallet compatibility and production routing remain unverified.

## Genesis-bound enrollment

The host creates a one-time session with createLocalSuiEnrollment in
sui-enrollment-session.mjs (server/local Node proof service; shared with
the multichain workspace). Its visible signed challenge binds the exact
local ledger identifier, package, amount, destination, guardian set,
quorum and delay. mountEnrollmentProof in enrollment-wallet.mjs renders
a separate explicit personal-message signature gesture for each nominated
key. Pass the verified session as enrollmentSession to mountLocalVaultWorkflow;
the editable enrollment must exactly match the verified policy before preparing
the transaction. The session is consumed at transaction preparation and a new
session is required after cancellation or preparation failure. The direct native
owner enrollment path still exists; participant proofs are application-level
consent, not a new Move authorization gate. The chain continues to enforce
guardian quorum, inactivity, destination and cancellation independently.

### Scoped enrollment consent check

`enrollment-check.cjs` exercises the browser enrollment proof prompt with
real SDK-generated disposable Sui signatures and the trusted local enrollment
session. It ignores synthetic clicks and rejects wrong keys, altered message
bytes, disconnected accounts and repeated proof consumption. It checks owner
and two distinct guardians, including the mobile-width prompt. Run with
Playwright 1.58.2, esbuild 0.27.4 and a local Chromium executable
(`CHROMIUM_PATH`). The Wallet Standard interface is simulated; this is not
evidence of compatibility with an installed wallet extension. The isolated CI
ledger separately verifies the native enrollment and recovery transactions.
