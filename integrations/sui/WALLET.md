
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
