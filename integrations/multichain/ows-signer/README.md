# External native wallet signing

Reuse the complete Open Wallet Standard core and platform-native binding
`@open-wallet-standard/core@1.4.5`; exact upstream source
https://github.com/open-wallet-standard/core/commit/947f5627cb71299951cd3163b178f1c2b1e9c850.
MIT, © 2026 MoonPay, Inc. (LICENSE-OWS.txt); package-lock.json pins registry
integrities including all supported platform bindings. Package includes the
official CLI. No affiliation, OWS services, policy delegation or custodial
account integration is implied.

Install by running `npm ci --ignore-scripts` in this directory. The public
review adapter never receives private keys: it exports exact reviewed bytes
and accepts OWS raw public signatures through the existing native SDK
verification paths. Solana uses the upstream unsigned wire transaction
encoder, not raw message bytes. Cosmos uses native SIGN_MODE_DIRECT sign
document bytes; the SDK verifies the resulting compact signature, dropping
only the OWS recovery ID. No custom cryptographic algorithms.

`disposable.mjs` is a test-only native OWS fixture, with disposable random
keys and an encrypted temporary wallet; no network submission. The wallet
derives multiple family addresses when importing a disposable key. Only the
explicit local Solana, Cosmos, TON, TRON, XRPL and Cardano scopes are permitted here. Do not reuse this
fixture for user secrets or claim mainnet readiness.

## Evidence

From integrations/multichain (after installing its existing lock):
- `node solana-policy/ledger-check.mjs solana-policy/target/sbpfv1-solana-solana/release/omega_solana_policy.so --ows`
  executes eight positive transactions and twelve denied native instructions
  using the existing compiled Solana policy in LiteSVM 1.6.4 with signature
  verification and blockhash checks. Positive enrollment, owner and guardian
  actions and separate fee payer signatures originate from native OWS. Real
  principal payout: 1,000,000 lamports. See
  ../solana-policy/evidence-ows-20261218.json, which includes indexed receipts,
  native denial logs, and ELF SHA256. This run is an in-process native SVM,
  not a new independent validator execution.
- `node --test ows-signer/public-review.test.mjs` verifies Cosmos SIGN_MODE_DIRECT
  native signatures and exact TxRaw through the existing review boundary,
  including wrong signer, altered bytes, stale policy and replay denial.
  Actual output: cosmos-direct-evidence-20261218.log. This uses a local
  state fixture, not a new wasmd recovery receipt; live review and submission
  still require a verified disposable Cosmos endpoint.

- TON Wallet V5R1: upstream OWS derives V5R1, not V4. The shared TON
  review verifies active canonical V5R1 code, wallet ID/public key,
  signature authorization, empty extensions, and current wallet and
  vault state. OWS signs the exact SDK signing cell hash (not BOC bytes).
  In the isolated TVM sandbox, run from repository root
  `OMEGAVAULT_TON_OWS=1 node --test integrations/ton/vault-ledger.test.mjs`;
  both tests passed, with 11 positive native policy operations, 23
  native denials, actual extension install/removal and unsafe review
  denial, and fixed payout of 1,000,000,000 nanotons plus owner veto.
  Retained output: ../../ton/vault-ows-v5r1-evidence-20261218.json.
  This is actual TVM execution but not independently verified validator
  consensus or public wallet transport.

- The actual Cosmos native Gaia v29.2.1 run now also uses OWS through
  the reviewed SignDoc path for all positive post-enrollment actions.
  The previous read-fixture result is not the ledger evidence: the new
  indexed native results (12 positive, 9 denied, 1,000,000 stake units
  paid) are in ../../cosmos/omega-policy/gaia-ows-evidence-20261218.json.
  Earlier signed-byte replay and canonical policy are independently
  exercised again through this changed integration path. Setup and
  enrollment retain CosmJS native signing.

- TRON: native transaction review uses TronWeb's protobuf transaction
  encoding and signer recovery; OWS signs raw_data bytes (not the
  already-hashed transaction ID), returning the actual compact signature.
  The verified reader rejects changed native policy, sender/contract,
  calldata, owner permission and expiration. Confirmed Java-Tron
  v4.8.2.4 local execution via status-ows produced eight successful
  indexed native actions, exact 1,000,000 SUN recovery and owner
  cancellation, and native duplicate transaction rejection. See
  ../tron-policy/ows-ledger-evidence-20261218.json. The focused permission
  and signing regression includes fixture state, not additional native
  reverts; previous TVM denial evidence is retained.

- XRPL: exact native OWS single-signature serialization is verified against
  pinned XRPL SDK and current validated account authorization. Guardian
  multisigning remains SDK-native because OWS 1.4.5 rejects the native
  signer-specific multisigning format. Actual isolated rippled 3.1.3
  execution: 11 validated successes, five native denials, disabled master
  and old regular-key review denials, and 1,000,000 drops received after
  native quorum key rotation. See ../xrpl-policy/ows-evidence-20261218.json.
  Native inactivity and an immutable destination are not enforced; the
  arbitrary-key rotation in the same run demonstrates this limitation.

- Cardano: OWS 1.4.5 returns a tagged native verification-key witness list
  for unsigned transaction CBOR; existing CML verifies the payment credential
  and transaction hash, and the verified vault witness exchange assembles
  distinct guardian witnesses. `node cardano-policy/emulator-check.mjs --multiasset --ows`
  passed with 11 emulator-confirmed transactions, actual signed Plutus V3
  evaluation, 20,000,000 lovelace and three native tokens recovered, separate
  owner cancellation and consumed-input replay rejection. See
  ../cardano-policy/ows-multiasset-evidence-20261218.json. This is not a full
  Cardano node or browser wallet receipt.
