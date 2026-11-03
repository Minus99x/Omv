# OmegaVault independent engineering clock — controlled fallback candidate

**Status: DISABLED until the owner configures an independent host.**
This file documents a proposal in draft PR. It does not start any runs, alter
wallets or GitHub billing, promote releases, or disable GitHub cron.

## Why
- GitHub Actions \`schedule\` has produced far fewer launches than the
  configured four opportunities/hour. The job cannot repair a missing run
  that GitHub did not create.
- Failed **created** jobs are separate: documented October 27/31
  \`You have exceeded your monthly quota\` errors from Copilot, one Aiken
  validation defect on November 2 (now corrected on pinned worker), and
  zero-patch successful runs on November 2/3 when the autonomous queue was
  already covered.
- \`workflow_dispatch\` invokes the SAME main-branch launcher and immutable
  reusable worker SHA, preserving the worker's read-only validation and
  limited verified-commit path. It does not grant wallet authority.

## Opt-in deployment (NO ACCOUNT CHANGES MADE BY THIS PR)
1. Merge only after the main security gate and independent review pass.
2. Prepare a **separate always-on owner-controlled computer or free scheduler**
   with Python 3 and a fine-grained token scoped to ONLY \`Minus99x/Omv\`,
   permission **Actions: Read and write**. Do NOT add Contents:write,
   Administration, Secrets, wallet or payment permissions.
3. Store the secret in the host's protected environment variable
   \`OMEGAVAULT_GH_ACTIONS_TOKEN\`. Never commit, paste, email, or echo it.
4. Run \`python3 scripts/admin/dispatch_omegavault_slots.py\` first: dry run,
   no token or network required. Verify slots are UTC, NOT Arizona-local
   hours. Use a **persistent private SQLite path** on a single dispatcher host.
5. For controlled testing, run
   \`python3 scripts/admin/dispatch_omegavault_slots.py --dispatch\` only once,
   with the host configured and token present. GitHub HTTP 204 indicates API
   acceptance only; verify an actual \`workflow_dispatch\` run and its
   \`trigger-receipt\` step, validation, commit outcome and CI separately.
6. On an owner-controlled cron host, after readiness approval:
   \`11,26,41,56 * * * * python3 /path/to/Omv/scripts/admin/dispatch_omegavault_slots.py --dispatch\`
   (host cron timezone explicitly UTC). Check the host actually stays online.
   If interrupted, run \`--dispatch --catch-up 4\` at most when the operator
   has checked for previously created GitHub runs.
7. **Do not claim reliable 4/hour by running two clocks concurrently.**
   Existing GitHub-native cron remains active in this PR. It may also trigger
   and duplicate a nominal interval. After verified host operation and separate
   authorization, submit a second guarded PR to remove the native cron and
   adjust the main security guard accordingly. Until that cutover, use this
   only for controlled fallback tests.
8. Watch actual work: count completed verified commits and associated source
   or test patches, not just green workflow runs. Quota exhaustion is a
   separate capacity blocker; this path cannot increase Copilot quota.

## Safety and honest limits
- SQLite \`PRIMARY KEY(slot_utc)\` prevents automatic reissue from the
  **single persistent host**. It is not distributed exactly-once processing.
- On network failure the slot remains \`unconfirmed\`, and the script never
  blindly retries a possibly accepted run. Manual GitHub reconciliation is
  required. Two different hosts/databases can duplicate dispatches.
- The launcher validates optional \`slot_utc\` for known :11/:26/:41/:56
  slots; it rejects malformed, future, and stale claims. Requested nominal
  slots are clearly distinguished from GitHub-attested creation timestamps.
- A successful workflow invocation, HTTP 204, or worker exit code 0 is
  **not** a guarantee of substantive engineering work or a committed patch.
- No GitHub-native automation, including a second GitHub Actions cron in
  another repo, can independently guarantee the external clock requirement.
