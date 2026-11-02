# Pre-use security review — 2026-11-01

**Decision: NOT cleared for real assets or production.** This is an internal source,
dependency and GitHub-control review, not an independent smart-contract audit.
Changes in this branch are remediation candidates; deployment and chain promotion
are not authorized by this report.

## Scope and reproducibility

Base: `433095712f6541a259fa1cba46b0bb70ec6ff187` on
`dev/0.6.60-reconcile-overnight-bitcoin`. Reviewed recovery-policy/finality seams,
Stellar unsigned construction, XRPL semantics, Bitcoin policy, server static-file
handling, dependency lockfiles, CI triggers and recent GitHub execution evidence.
Not every source line, binary, contract execution path or external deployment has
been independently audited. No secrets, real accounts, signatures, broadcasts or
deployments were used in local verification.

Local environment: Node 24.22.1. CI retains Node 22.12.0, so CI results must be
checked independently. A clean `npm ci --ignore-scripts --no-audit --no-fund`
succeeded. `npm run test:preuse-unsigned` passed 150 tests; `npm run check` and
`git diff --check` passed. The unsigned suite covers core quorum/inactivity
invariants, Bitcoin policy, XRPL signer/delegation semantics, EVM evidence,
Stellar unsigned XDR and static-path containment. No full `npm test` was run
locally because that suite includes synthetic transaction signing. Aiken's
binary installer and compiler tests were not executed locally.

## Implemented remediation

| ID | Severity / confidence | Finding and change | Remaining qualification |
| --- | --- | --- | --- |
| OV-A01 | High if used as settlement authority / high | Sepolia's two-confirmation policy produced `finalized` evidence. Require the finalized tag plus canonical receipt-block observation; reject old confirmation-only records even after rehashing. Tests reject missing finality, lagging finalized head and reorg/hash substitution. | RPC observations are not independently authenticated consensus proofs. Existing records require fresh evidence; no deployed code was changed. |
| OV-A02 | High availability risk at upgrade / high | Stellar SDK 17.1.0 was below Protocol 30 compatibility guidance. Pin 17.4.0 and update current version metadata. Unsigned tests preserve seconds-based `minAccountSequenceAge`, exact extra signers, XDR round trip and network-passphrase separation. | No live Protocol 30 ledger test or Horizon/Core deployment version has been verified. Classic recovery remains G-account-only; SDK W-address support does not authorize contract recovery. Historical signed artifacts were not regenerated. |
| OV-A03 | Medium / high | Static serving used `startsWith(publicDir)`, allowing a sibling path with the same prefix after encoded traversal. Resolve real paths and require directory containment, including rejecting symlinks outside the public root. | Controlled local filesystem is still assumed. This is not a hosted-server authentication fix. |
| OV-A04 | Medium / high | Development verification lacked pull-request events and shared a cancellation group across branches. Add PR/audit-branch coverage and per-ref/PR concurrency. Add an independent unsigned suite and runtime advisory gate; pin checkout/setup-node to verified upstream commit references. | These changes must land before they protect other branches. Checks are not enforced by branch protection. |
| OV-A05 | Advisory-dependent / high package-presence confidence | Update runtime `follow-redirects` 1.16.0 to 1.16.2. Production-only npm audit changed from an affected dependency to zero reported advisories. | This is a registry snapshot, not proof of absence of vulnerabilities or application exploitability. |

Stellar's official guide, updated October 23, schedules the testnet upgrade vote
for **November 3, 2026 at 10:00 Arizona / 17:00 UTC**, and mainnet vote for
November 23 at the same time. Activation remains vote-dependent, not guaranteed
by the schedule. SDK 17.4.0 was published October 25. Sources:

- https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide
- https://github.com/stellar/js-stellar-sdk/releases/tag/v17.4.0
- https://github.com/follow-redirects/follow-redirects/security/advisories

## Unresolved blockers and required evidence

1. **Development dependency advisories — high/critical, confirmed package presence.**
   Aiken 1.1.24 ships its own `npm-shrinkwrap.json`. The all-dependency audit after
   the compatible fix still reports 8 affected package entries: axios (high),
   brace-expansion (high), cross-spawn (high), follow-redirects (moderate),
   form-data (critical), glob (high), minimatch (high), tar (critical).
   All remaining paths are under `node_modules/@aiken-lang/aiken/node_modules`.
   These counts are packages, not eight distinct CVEs. The installer imports
   axios and tar to download/extract the release; exploitability is conditional
   on the specific advisory and inputs. `npm audit fix` did not remove them.
   Latest registry version observed was still 1.1.24; the upstream release page
   was inaccessible through the web reader. Do not claim this toolchain is clean.
   Resolve with a reviewed upstream installer release or an independently
   verified, isolated binary-install path, then rerun the actual Cardano tools.
   Do not edit installed dependency internals or force a major upgrade to hide
   the audit. The new unsigned CI job suppresses lifecycle scripts; existing
   toolchain jobs still run the installer and need separate remediation.

2. **Repository enforcement — high, confirmed.** GitHub branch metadata reports
   both `main` and the development branch `protected: false`, enforcement `off`,
   and no required checks. Repository rulesets returned `[]`. Direct protection
   detail access returned 403, and the connected tools do not provide an
   administrative protection-write operation. Require reviewed PRs and passing
   named verification jobs, disallow force-push/deletion, and review any explicit
   automation bypass before production work. This has NOT been configured.
   A source workflow cannot substitute for server-side enforcement.

3. **Check attribution — medium, confirmed.** Base commit `4330957` had zero
   attached check runs. Its origin run did execute the validation job successfully:
   https://github.com/Minus99x/Omv/actions/runs/41262065401
   The separate development verification last passed at parent `df667776`:
   https://github.com/Minus99x/Omv/actions/runs/41225835093
   GitHub documents that token-authenticated pushes do not trigger ordinary push
   workflows. Do not mistake the parent check or launcher status for a check on
   the new commit. Preserve explicit validation evidence or attach/dispatch a
   read-only verification run for the exact SHA through an approved control path.
   https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow

4. **Automation trust boundary — review required.** Main pins reusable worker
   `50a12acb183e6b2ea83bf4c2eaab46b89fa3fd59`, not the similarly named development
   workflow. The worker separates generation from integration and validates
   paths/modes, but its integration job runs candidate tests with job-level
   `contents: write`, then exposes the push token in a later step on the same
   runner. Inference: malicious candidate code could persist between steps;
   path filtering is not a sandbox. Separate read-only testing from a clean
   minimal commit job, bind the patch/base/result hashes, and avoid executing
   candidate code in the write-token job. Existing schedules and pinned worker
   were not changed during this review. The latest observed launcher run
   https://github.com/Minus99x/Omv/actions/runs/41343690309 was green with its
   validation/commit job skipped; it produced no validated change in that run.

5. **Local server is a test harness — high if exposed to untrusted clients.**
   `src/server.js` binds all interfaces by default and mutating API handlers use
   submitted public identities, without an authenticated user session. Plain
   HTTP LAN access is documented in README. This can affect local records and
   claimed state; it does not establish control of on-chain keys. Keep it off
   untrusted networks. Production needs authenticated authorization, origin/CSRF
   controls, transport protection, persistence review and independently verified
   chain evidence. Changing this architecture requires explicit product choices;
   the static-path fix alone does not make hosting safe.

6. **External verification remains incomplete.** Installed Bitcoin Core,
   Ethereum EL/CL, rippled, Stellar Core/Horizon/RPC and XDC node versions,
   RPC trust roots and deployed bytecode are unknown. Prior protocol/client
   advisories remain conditional until exact versions and deployments are
   inventoried. No live recovery, finality, replay, reorg or fork transition was
   demonstrated by this review. No independent Solidity audit, contract fuzzing,
   formal verification or hardware-wallet interoperability sign-off was obtained.

## Chain-specific readiness boundaries

| Chain | Source/test evidence reviewed | Gate before use |
| --- | --- | --- |
| Bitcoin | CSV policy, owner UTXO rollover, PSBT intent/fee conservation, threshold and ALL policy | Independent Core/PSBT interoperability and actual deployed signer versions. Ordinary delayed multisig does not enforce an immutable rescue destination as a covenant. |
| Ethereum | Finality evidence and matcher, core policy invariants, proof contract source | Finalized/canonical evidence from trusted infrastructure; independent contract execution/fuzz audit, recipient failure/reentrancy tests and deployment identity verification. |
| XRPL | Signer-list/delegation tests and native recovery semantics | Escrow has fixed absolute times; signer quorum is not resettable inactivity. Hooks networks remain separate. Verify actual rippled/amendments and public-testnet evidence before making stronger claims. |
| Stellar | Updated SDK and unsigned classic envelope | Test Protocol 30 ledger decoding on approved fixtures/local nodes, actual infrastructure versions, preauthorization removal/failure behavior, sequence exhaustion and recovery availability. N-of-N one/two-contact classic path is not arbitrary M-of-N. |
| XDC | EVM finality and compatibility rejection tests | Caller-supplied RPC evidence does not authenticate finality. Verify chain ID, deployment identity, XDPoS/client upgrade and independently authenticated finality before promotion. |

Reproduce local safe checks with `npm ci --ignore-scripts --no-audit --no-fund`,
`npm run test:preuse-unsigned`, `npm run check`, `npm audit --omit=dev` and
`npm audit`. Audit/install require package-registry access; the unsigned tests use
synthetic/public data. Do not treat a passing unsigned subset or advisory scan as
full release approval. Do not regenerate sealed historical evidence merely to
make a changed dependency hash match an old claim.
