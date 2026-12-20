# Native TRX policy on isolated Java-Tron

Reconciles the reviewed OmegaVault TRON candidate (2026-12-15) into the
shared multichain workspace. The original policy contract remains separate
from upstream. This delivery funds at enrollment, distinguishes owner
heartbeat (reset/clear approvals) from permanent owner cancellation (return
native balance), and closes both approval and payout paths after terminal
recovery/cancellation. Uses the TRON-specific OpenZeppelin ReentrancyGuard
with the exact entire @openzeppelin/tron-contracts 5.6.0 package (MIT,
integrity in shared package-lock.json); TronWeb 6.5.2 (MIT) is already locked.
The dependency lock changed only the root manifest and this one package;
no upstream primitives rewritten or redistributed.

Official runtime artifacts, all SHA-256 checked by run-disposable.sh:
- [Java-Tron GreatVoyage v4.8.2.4](https://github.com/tronprotocol/java-tron/releases/tag/GreatVoyage-v4.8.2.4),
  FullNode-x64.jar, LGPL-3.0 (pinned LICENSE).
- [TRON Solidity compiler 0.8.31+commit.c2812a3d](https://tronprotocol.github.io/solc-bin/wasm/list.json),
  renamed locally tron-soljson.cjs; GPL-3.0 (pinned source LICENSE.txt).
- [Temurin JRE 8u514-b01](https://github.com/adoptium/temurin8-binaries/releases/tag/jdk8u514-b01),
  OpenJDK8U-jre_x64_linux_hotspot_8u514b01.tar.gz renamed jre8.tar.gz
  (OpenJDK GPL-2.0 with Classpath Exception; distribution includes component notices).
  Java 21 was rejected by the x86_64 node; exact compatible Java 8 was used instead.
  No artifact binaries are distributed by this repository.

Install the shared lock and, from the repository root:
```sh
node integrations/multichain/tron-policy/compile.mjs /path/to/tron-soljson.cjs
bash integrations/multichain/tron-policy/run-disposable.sh /path/to/verified/artifacts
```
The wrapper requires no interface except loopback and no external routes,
creates new private genesis and disposable random accounts, disables external
discovery and peers, runs a single local witness with native TVM features
including the TRC10 opcode gate required by the upstream TVM compiler, and
deletes keys, data and the temporary extracted JRE. The node never connects
to mainnet or a testnet. The client creates unsigned transactions for an exact
local genesis; keys are held only by the isolated test and not sent to RPC.
The test validates inclusion, transaction status and the corresponding
solidified receipt separately, as well as on-chain state and balances.

Actual 2026-12-18 execution: eight successful solidified TVM transactions,
ten solidified REVERT denials, and the exact signed recovery transaction
rejected as DUP_TRANSACTION_ERROR. Deployment with 1,000,000 SUN and
immutable destination, two distinct guardian approvals, premature/outsider/
duplicate/insufficient quorum denials, owner heartbeat with approval reset,
stale round rejection, fresh quorum, actual fixed recipient payout, terminal
cancel with same amount returned to owner, unauthorized cancel and fresh
closed-vault replay denials. See evidence-20261218.json for actual transaction
IDs, block IDs, fees, native receipts and event logs. This is local single-
witness solidification, not public network consensus or independent audit.

Scope: native TRX in a dedicated vault, not account takeover or TRC20.
Ordinary account activity is not a heartbeat; an owner-authorized call is.
Permissionless execution is safe only because the recipient is immutable and
both conditions are enforced on-chain. No service custody. Native transfers
that bypass a contract receive function (e.g. forced funds after closure)
are outside the tested payout lifecycle and may be stranded; do not use a
closed vault as a deposit address. No production deployment, live assets,
external wallet UI qualification or independent security review.

## Shared application enrollment

The consent adapter in enrollment.mjs uses the existing shared
prepareEnrollment participant proof service and TronWeb signed-message
verification. The signed policy binds exact isolated genesis, normalized owner,
three guardians, fixed rescue, quorum, delay, funding SUN, compiler bytecode and
ABI SHA-256. The session is consumed once for *unsigned* deployment preparation;
wallet transaction signing and submission remain separate. The contract itself
continues to require owner-authorized deployment and native guardian quorum;
participant key proofs are application consent, not an additional TVM rule.
Direct native owner enrollment remains possible.

Run the focused variant:
```sh
bash integrations/multichain/tron-policy/run-disposable.sh /path/to/verified/artifacts proof
```
Actual fresh private TVM ledger: wrong signer, incomplete proof, changed amount,
changed genesis, changed bytecode and consumed session were rejected; three
distinct guardian proofs plus owner proof enabled exact owner-signed deployment.
Independently confirmed solidified receipt, native balance, owner, immutable
destination, threshold, delay and all three guardian entries match the signed
policy. See enrollment-evidence-20261218.json; this is a separate fresh ledger,
not a rerun of the unchanged lifecycle suite. Third-party wallet UI integration
remains unverified.

## Verified vault status and transaction preparation

The application-facing `openVerifiedTronVault` adapter takes a retained trusted
enrollment policy, vault address and deployment transaction ID. Before enabling
actions, it independently checks the exact local genesis, solidified creation
receipt and inclusion, original owner/funding and full constructor bytecode
(including every guardian), and actual deployed runtime bytecode against the
pinned TVM compiler output. Only compiler-identified immutable slots are
masked in the runtime comparison; the native immutable getters and exact
constructor bytes verify their values. It refuses a lookalike contract or a
subset of its actual guardians.

Status is read from confirmed native contract state and the confirmed block
timestamp, retried if the block changes during the reads. The adapter builds
unsigned actions only for the verified address and policy, using the observed
epoch and role/eligibility; it never signs, submits or chooses a recipient.
The contract remains authoritative if state changes after the read.

Run `bash integrations/multichain/tron-policy/run-disposable.sh /path/to/verified/artifacts status`.
The focused actual private ledger test confirmed six transactions, including
owner enrollment, approval, heartbeat reset, two fresh distinct approvals and
recovery relayed by the third (non-approving) guardian. Exact 1,000,000 SUN
reached the fixed rescue address. The adapter rejected omitted guardian,
changed initial funding, changed runtime, different genesis, unauthorized
cancellation, duplicate guardian, insufficient quorum and closed vault
preparation. A resumed read-only session independently verified closure.
See status-evidence-20261218.json for solidified IDs and block IDs.
This is a native unsigned application adapter, not an externally qualified
wallet UI, and is restricted to the isolated local ledger.

### External OWS transaction review, executed on native Java-Tron

The verified vault reader now exposes `review(action, actor)`: review
binds exact confirmed policy and round, local genesis, original sender,
contract and method calldata, zero attached value, fee limit, expiry,
and owner permission. TronWeb reconstructs the protobuf and checks the
transaction ID; the imported 65-byte compact OWS signature is verified
with TronWeb's native recovery before releasing the signed transaction.
Only owner permission 0 with the default/single original-address owner
key is supported; custom or threshold permissions are not silently
accepted. The native ledger independently enforces the policy and
transaction authorization. No private wallet keys enter the public review.

Install the separate exact OWS lock in ../ows-signer and run the acquired,
SHA-256-verified Java-Tron, Java 8 and compiler artifacts via:
`bash integrations/multichain/tron-policy/run-disposable.sh /path/to/verified/artifacts status-ows`.
The runner checks actual kernel isolation, creates only disposable keys
and uses the native encrypted OWS signer for both enrollments and all
positive actions. This run exited 0: eight actual successful confirmed
transactions, exact 1,000,000 SUN recovered and 1,000,000 SUN returned
on owner cancellation, approval reset, closed-vault/unauthorized action
review denial and actual native DUP_TRANSACTION_ERROR on replay.
Recovery transaction cbbcb128acf3f7e450a74b47ae5b7cd3988b70fd38386be7591cad7f20a4046b
was included at block 28; cancellation at block 34. Receipt and block
IDs are retained in ows-ledger-evidence-20261218.json. The focused native
signature test uses a state fixture for permission, wrong signer, expiry
and modified calldata denials; those are not new on-chain denials.
The previous native revert-case evidence remains unchanged.
OWS 1.4.5 MIT license and exact full packages are in the shared workspace.
No production wallet UI, external deployment or multiple-node finality claim.

### Phase B missing native negative checks (2026-12-20)

The earlier policy bytecode SHA256
f2e6d358945350bc27ee2270ad367c33a1c4686c2245d3a5dd8b7cc77dc3e5db
was reproduced with the exact existing compiler and dependency packages.
The existing full native lifecycle evidence is retained without repeating
its test suite. A focused new isolated Java-Tron run closes previously
missing native boundaries: duplicate-contact constructor reverted,
outsider heartbeat reverted (clock and epoch unchanged), and an alternate
destination ABI reverted after a real quorum. An unrelated relay then
successfully executed the already-authorized transition; the immutable
destination received exactly 1,000,000 SUN, the relay balance changed only
by fees, and vault balance was zero. Permissionless relay is not permission
to select a recipient, approve or bypass either condition.
Four solidified successes and three solidified REVERT receipts are retained
in phase-b-gaps-evidence-20261220.json.

    bash integrations/multichain/tron-policy/run-disposable.sh /path/to/verified/artifacts phase-b-gaps

The original contract and previous native proof are unchanged.
