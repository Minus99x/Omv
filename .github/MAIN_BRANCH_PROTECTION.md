# OmegaVault GitHub branch protection — administrator enforcement

The Main scheduler and worker security gate is a real read-only GitHub pull-request check, not itself branch protection. The main branch remains unprotected until an administrator configures and verifies GitHub server-side rules.

Administrator settings: https://github.com/Minus99x/Omv/settings/rules (or Settings > Branches/Rulesets depending on the GitHub interface).

1. Target main. Require a pull request before merging, at least one independent reviewer where supported, and the exact required check 'Main scheduler and worker security gate'. Prevent deletion and force pushes; document any app or administrator bypasses.
2. Target dev/0.6.60-reconcile-overnight-bitcoin separately. Check the actual named checks in OmegaVault Dev Verification: 'verify', 'Pre-use unsigned security regressions', 'Cardano genuine Scalus 1.3.0 regression', 'Bitcoin recovery regression', 'Stellar recovery regression', and 'Verified Aiken 1.1.24 compiler binary (no npm installer)'. GitHub may require that checks run on the relevant commits before they can be enforced.
3. IMPORTANT: The autonomous worker currently pushes directly to dev after read-only validation and an isolated write-token job. Do not enable blanket PR-only rules on dev without replacing this direct push with a PR-based path or configuring a narrowly scoped app authorization. An unrestricted bypass would undermine the security intent.
4. Verify enforcement through a rejected unauthorized direct push, a blocked unverified PR, and an approved PR only after checks and reviews. Record actual evidence in issue #12.

This file does not change branch protections or authorize signing, broadcasting, live-asset recovery, deployment, or production releases.
