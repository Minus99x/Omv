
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
sui-enrollment-session.mjs (browser or local Node proof service; shared with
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

### Browser-native consent session (December 17)

The same enrollment session now works in Node and the browser using the
already-transitive, explicitly pinned `@noble/hashes` 2.5.0 (MIT,
https://github.com/paulmillr/noble-hashes) for SHA-256 and the platform
cryptographic random generator for challenge nonces. The serialized digest
domain is unchanged. `enrollment-check.cjs` creates the entire session in
Chromium; no proof server bridge or fabricated verification callback is used.
The Wallet Standard extension interface is still simulated with disposable
SDK-generated keys. The browser verifies owner and both guardians, rejects
scope tampering and prepares the exact unsigned enrollment transaction once.
This is not an installed-wallet or production-network test. Browser memory
is ephemeral; never treat this session as on-chain authority.


### Connected recovery application host

`mountRecoveryApp(host,{client,packageId,chainIdentifier})` (also exported by
`index.mjs`) mounts the browser recovery flow using the upstream Wallet
Standard provider registry. Only explicitly connected, selected localnet
wallet accounts with signing capability are offered. It verifies the trusted
host's localnet genesis before mounting. Policy edits discard consent;
each owner and guardian proof is collected for the same scoped policy.
Only the owner can open the verified enrollment review; form fields are
read-only and rechecked against the proof session. Existing vault actions
cannot create enrollment without a verified session. Account changes,
disconnection or provider unregistration invalidate pending review and
submission. There is no automatic connection, signature or transmission.

Browser reproduction (Playwright 1.58.2, esbuild 0.27.4, Chromium 143):
`NODE_PATH=/path/to/browser-tools/node_modules CHROMIUM_PATH=/path/to/chromium node integrations/sui/engineering.mjs --browser`.
The actual Wallet Standard registry registers disposable-key simulated
providers and uses the SDK to sign exact enrollment message bytes and the
prepared BCS transaction. RPC gas references are fixtures, not native ledger
results. The browser test covers programmatic connection denial, policy
edit invalidation, three participant signatures, owner-only exact review,
account disconnect and provider removal, no automatic broadcast, and
375-pixel viewport. The independently executed Sui localnet lifecycle run
is the native ledger evidence; an installed wallet extension against that
isolated ledger and browser-to-ledger confirmation remain unverified.

### Standalone isolated recovery application

The application is no longer restricted to Playwright's synthetic HTML and
intercepted RPC routes. The loopback host builds the browser entry with the
existing pinned esbuild and SDK and serves the actual recovery application.
It accepts only the trusted package ID and genesis identifier, refuses to
start without the explicit isolated-ledger flag, binds 127.0.0.1, and uses a
fixed upstream local RPC endpoint. Only listed same-origin gRPC-web requests
are forwarded; redirects, arbitrary destinations, and cross-origin execution
requests are rejected. No keys or signing fixtures are included in the served
bundle. Wallet Standard discovery is the existing upstream registration API.

Run **only within the network-disabled disposable ledger environment**:
`OMEGAVAULT_ISOLATED_LEDGER=1 node integrations/sui/recovery-host.mjs PACKAGE_ID CHAIN_IDENTIFIER PUBLISH_DIGEST MODULE_SHA256`
then open http://127.0.0.1:4173 in that same environment. The command does not
launch a node, import keys, select an account, sign or submit.

The isolated CI browser check now starts this exact server (ephemeral port),
registers the test-only disposable provider via Wallet Standard's real
registerWallet event, checks denial of a cross-origin execute request, and
exercises the existing entire enrollment-to-recovery and cancellation flow.
Installed third-party wallet extension compatibility is still unverified;
the fixture is not an installed wallet. The local host is not production
routing or a public service.

### Installed disposable extension acceptance

The isolated browser-ledger acceptance now builds and loads a temporary
Chromium Manifest V3 Wallet Standard extension. The SDK generates the three
disposable signing keys inside its background service worker, not in the
application page. Its content bridge accepts only the exact loopback origin;
there is no signing or secret export API on the application host. Each proof
and transaction requests a separate extension-origin approval page; the test
declines one proof before accepting the required signatures. The native
transaction is still independently verified and submitted by the application
only after explicit submission consent. Temporary extension/profile files are
removed. This is a test-only extension using official SDK signing and Wallet
Standard registration; no third-party installed wallet or production security
qualification is claimed. It must never be distributed or used with live keys.

### Declined transactions and explicit disconnection

The selected account can now be disconnected through its Wallet Standard
feature, or locally cleared when the provider exposes no disconnect feature.
Either action synchronously discards the current enrollment session, consent
and pending submission before awaiting provider code. A failed provider
disconnect cannot revive that submission. The installed disposable extension
now implements disconnect and account-change events. The browser acceptance
test declines an actual extension transaction prompt, then signs but abandons
a separate cancellation by disconnecting before submission. It checks no
execution RPC was made, the exact vault object is unchanged, and a fresh
connection and signature are required before cancellation. The extension
remains a test fixture, not an independent third-party wallet.

The read-only status button for an existing vault reads the deployment-scoped
vault and native shared Sui Clock, verifies the exact local genesis before and
after the reads, and displays the current round, distinct approval count,
threshold, role, eligibility, fixed destination and amount. The snapshot does
not request a signature or submit a transaction. It is not a guarantee that
the state is unchanged at execution. The ledger acceptance path enrolls three
distinct guardians, requires two approvals and actually recovers without the
third guardian approving. The disposable fixture is still not a third-party
wallet qualification.

### Receipt verification after restart

The standalone application accepts a vault ID and transaction digest without
a connected wallet, saved session or pre-execution snapshot. Sui SDK 3.1.1's
versioned gRPC LedgerService.GetObject retrieves the exact consumed Vault
and payout Coin<SUI> versions committed in successful transaction effects.
The verifier checks the expected ledger and policy package, vault deletion,
object digests, fixed recipient (rescue or owner), exact original amount and
payout transaction. It fails closed on unavailable historical data or a
mismatched receipt; it does not substitute a current object or require a new
signature. A receipt confirms what happened at execution, not the coin's
present ownership or balance. The browser-ledger test reloads the application,
verifies both closures, rejects a wrong vault and a non-closure transaction,
and verifies there are no additional execution calls or wallet signatures.

### Independent application-session guardian key proof exchange

The local application can export one guardian's exact existing enrollment
challenge and import that guardian's signed response. A separate application
tab can review the full canonical policy and request the connected wallet's
personal-message signature without having the owner's session or keys. The
review enforces origin, genesis, deployment, account, role, full policy hash,
and expiration; the initiating session checks the original challenge nonce,
SDK signature, and one-use consumption. No transaction, recovery approval,
or service-side custody is introduced. The owner still signs the native
enrollment transaction and the Move policy remains authoritative.

The new regression tests use the existing Sui SDK 3.1.1 (Apache-2.0) and
Wallet Standard 0.23.0 (Apache-2.0) with no dependency changes. The browser
ledger acceptance requires a separate application tab to sign the third
guardian proof, reject tampering and a repeat import, and then actually
enroll and recover using the already-tested native policy. This verifies
the isolated loopback context only; cross-device/public deployment,
independent wallet compatibility and durable remote messaging are not claimed.

### Wallet Standard account records and asynchronous permission boundaries

A provider may return newly allocated WalletAccount records on each read.
The application now captures the selected provider's canonical address and
public-key bytes as immutable identity, then resolves a single current
account with the required localnet chain and capability at each signing
boundary. It does not depend on JavaScript object reference equality. A changed
key, ambiguous duplicate address, removed account or revoked capability fails
closed. The provider still supplies all signatures; existing SDK signature
verification and exact transaction digest checks remain authoritative.

Direct enrollment and imported proof submission additionally check the
current application selection/operation through asynchronous signature
verification. Disposing a proof view or changing the selection cannot commit
a late proof even when the wallet still exposes the same account. The
installed disposable extension fixture intentionally recreates its account
records on every read; the browser ledger check exercises the complete
lifecycle with that behavior. Targeted real SDK signature tests include
equivalent fresh records, wrong public key, duplicate account, mid-sign
identity changes and discarded proof. This improves interoperability
without claiming any independent commercial wallet or public deployment.
No upstream dependencies changed.

### Immutable deployment boundary

Publication now builds one native PTB containing the reviewed Move module's
publish command followed by Sui framework `0x2::package::make_immutable`
on the returned UpgradeCap. No operator or publisher retains the upgrade
capability. The standalone host requires the trusted reviewed module
SHA-256, package ID, exact local genesis and successful publication digest;
it independently reads the ledger's BCS transaction and effects, verifies
the digest and exact two-command structure, and requires the matching
package write. A mutable publication, mismatched module or extra command
is refused. The application continues to trust the reviewed module hash
selected by the host; this is not a general package audit or autonomous
trust in arbitrary user-supplied hashes. The isolated native test publishes
a deliberately mutable second copy and proves both the verifier and host
refuse it. Upstream Sui framework 1.86.1 and SDK 3.1.1 (Apache-2.0) are
unchanged; no new dependencies or public deployment.

### Independent official CLI signer

For a reviewed transaction, the application may hand off the exact BCS and
sender to the user's own Sui 1.86.1 CLI:
`sui keytool --json sign --address ADDRESS --data REVIEWED_BASE64_BCS`.
The JSON result is accepted as public input by `acceptSuiCliReview` only
when it matches the reviewed sender and bytes and passes the existing SDK
transaction-intent signature verification and genesis/session checks.
Submission remains a separate action. The application does not receive
a key, seed phrase, keystore path or signing authority. This is an
independent native transaction signing path, not a commercial-wallet
integration or a replacement for personal-message enrollment proofs.

The isolated ledger harness uses a disposable CLI-only keystore (created
in a private temporary HOME and deleted afterward) to sign six native
transactions: first guardian approval, owner heartbeat, two new-round
approvals, recovery and cancellation. It also attempts a wrong signer,
including a forged response address. The prior browser path through the
installed disposable Wallet Standard extension remains independent.
The pinned Apache-2.0 SDK, CLI, framework and Move source are unchanged.

The standalone local application now supports **external CLI vault actions**
without a Wallet Standard provider: select a public signer address, review
the existing vault action, copy the displayed BCS/CLI command, and import
the signed JSON. Verification does not broadcast. Submission requires a
separate trusted user gesture; editing the signer or vault, cancellation
or leaving the review invalidates pending signatures. This path intentionally
does not enable new enrollment, which still requires the owner's and
guardians' scoped personal-message proofs. In the native isolated browser
test, SDK-created disposable enrollment fixtures are acted on through the
CLI-only browser path: wrong-signer and edited-review negatives, two guardian
approvals, fixed-destination recovery and owner cancellation. Existing
browser-only enrollment via the installed extension remains independently
tested; no keys enter the standalone app or its host.

### Independent native signer: Open Wallet Standard

The detached review accepts the explicit `ows-1.4.5` public JSON format in
addition to the official Sui CLI output. It never imports or requests a secret.
For an existing Ed25519 account, the user needs its known public key in hex,
the signed raw hex transaction signature, the reviewed BCS (unchanged), and
the Sui address. The SDK derives the address from the public key and verifies
Sui transaction intent before enabling a separate explicit submission. OWS is
not a Wallet Standard browser extension; public-key discovery in OWS is not
implemented here. The app still only submits to its genesis-bound isolated
local ledger. No OWS network submission or account policy service is used.

Test infrastructure imports only disposable keys into encrypted temporary OWS
wallets and destroys them afterwards. The native package is pinned to
`@open-wallet-standard/core@1.4.5` (upstream
https://github.com/open-wallet-standard/core/commit/947f5627cb71299951cd3163b178f1c2b1e9c850).
MIT license, copyright 2026 MoonPay, Inc.; exact notice in OWS-LICENSE.txt.
Registry integrity (core):
`sha512-LyoxMJV7cl3Jf1LFOaCaO0eCsvSXiEamFK+LyVWf9UtcsR3VRUsUadQ6+WrxMIkv4IstOYSJSIUY+8XCs+LSJA==`.
All native binding integrity pins are in package-lock.json. This independent
signer is tested for enrollment intent and detached native BCS signatures;
the isolated browser-ledger gate checks real enrollment, approvals, heartbeat,
recovery and cancellation. A passing run is required before claiming ledger
verification. Independent third-party browser extension verification remains
separate, and this is not a production deployment.

External OWS enrollment is available from the standalone application without
a connected wallet: enter an external owner, start external owner and
guardian proofs, select each participant, export their exact challenge and
import the public OWS proof JSON. The owner and every guardian must sign
their own domain-separated challenge; the UI rejects mismatched participants,
messages, expired sessions and consumed proofs. The challenge itself grants
no transfer or recovery authority. After all proofs are verified the owner
reviews the immutable policy and signs the separate native enrollment
transaction through the same explicit detached transaction and submission
gates. Editing the enrollment or switching signer paths invalidates the
session. Only the verified disposable ledger may be submitted to. This
does not add OWS browser-extension discovery.
