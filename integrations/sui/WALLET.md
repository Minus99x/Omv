# Disposable Sui wallet review

Use Node 24 and npm ci --ignore-scripts. Run node --test for adapter and review tests.
The development-only browser check uses esbuild 0.28.2 and Playwright 1.62.1 with CHROMIUM_PATH set to a test browser executable. Run node panel-check.cjs with these test tools resolvable on NODE_PATH.

Use localAccounts() from local-wallet.mjs to list already connected localnet Wallet Standard accounts. Let the user select a wallet and account. Supply mountVaultPanel with the selected address as account, a trusted localnet client, expected chainIdentifier, verified packageId and a review callback. Keep the package ID and chain identifier outside untrusted form data. Unmount on wallet or network changes.

Present the review details and digest. Only after a separate user confirmation call approveLocalReview(selection, request). The resulting verified bytes and signatures are for the host to review. The component never broadcasts. Without a chain identifier the panel is unsigned preview only. Account changes, stale reviews and mutations of the signed bytes are rejected. Ledger identity is checked at review time and before accepting the response. This is a localnet integration, with no production deployment or live wallet approval.

Upstream Sui SDK 3.1.1 and @mysten/wallet-standard 0.23.0 are Apache-2.0 from https://github.com/MystenLabs/ts-sdks. The lockfile records artifact integrity. TypeScript 6.0.3 is Apache-2.0. Preserve license notices when redistributing dependencies.

For a separate confirmation step, supply walletReviewer(consentHost, selection, onSigned)
from wallet-consent.mjs as the panel review callback. Use a separate element for
consentHost. A trusted user gesture requests a signature from the connected
localnet wallet. onSigned receives the verified payload for review only. No automatic
broadcast is performed. Clear both panels on session changes. Run node consent-check.cjs
with the panel-check dependencies to exercise the disposable browser provider.
