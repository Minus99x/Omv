# OmegaVault independent dispatch (Cloudflare Workers)

This is a **separate scheduler**, not a second engineering worker. Four UTC cron slots (:11, :26, :41, :56) POST a workflow_dispatch event to the existing main-branch GitHub launcher. GitHub retains its pinned reusable worker, validation, branch restrictions and concurrency gate. No signing, transaction broadcasting or production deployment.

## Activate (requires Cloudflare account + GitHub authorization)

1. In Cloudflare Workers, deploy this directory using Wrangler: `cd ops/cloudflare-dispatch && npx wrangler deploy`. Authenticate using `npx wrangler login` if necessary.
2. Create a fine-grained GitHub token scoped **only** to `Minus99x/Omv` with **Actions: Read and write** permission; no repository contents write permission is required for the dispatcher. Use an expiration/rotation policy.
3. Set it as a Cloudflare Worker secret, **never** in git or a plain-text variable: `npx wrangler secret put GITHUB_DISPATCH_TOKEN`.
4. Confirm Cron Triggers are active in Cloudflare, and inspect scheduled invocation logs. Verify GitHub `workflow_dispatch` receipts on the four slots, including completed job results and dev commits. A successful HTTP 204 means accepted, **not** that engineering completed.
5. After confirming independent dispatch, consider disabling the original GitHub `schedule` trigger in a separate reviewed change to avoid redundant opportunities. Until then both triggers remain active, and GitHub concurrency serializes execution.

Run local offline tests: `node --test ops/cloudflare-dispatch/worker.test.mjs` from repository root.

## Limits and safety

Cloudflare Cron Triggers are best effort, not a hard real-time SLA. If Cloudflare retries an invocation, GitHub may receive more than one dispatch; the existing GitHub concurrency gate prevents simultaneous engineering writes but **does not** guarantee exactly-once execution. Compare actual receipts against UTC slots and alert on gaps or duplicates. No public HTTP endpoint is exposed by this Worker. This configuration does not include automatic token creation, account linking or deployment. It becomes operational only after the external deployment and secret setup.
