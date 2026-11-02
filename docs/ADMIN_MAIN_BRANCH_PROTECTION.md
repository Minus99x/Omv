# Admin-enforced main branch protection

The connected ChatGPT GitHub app can write source code but **cannot** change
GitHub's administrative branch rules. This artifact makes enforcement a
repeatable, inspectable operation on the repository owner's own workstation.

On Windows (PowerShell with GitHub CLI installed and logged in as a repository
administrator), from a clone of Minus99x/Omv after merging this PR:

\`\`\`powershell
gh auth login
powershell -NoProfile -File .\scripts\admin\enforce-main-branch-protection.ps1
\`\`\`

The first command stores credentials using GitHub CLI; **never paste a token
into this script or chat**. The second command is a dry run and changes nothing.

Before enabling one required approving review, arrange an independent
collaborator capable of reviewing future PRs. Without one, future merges
could be blocked. When that is ready:

\`\`\`powershell
powershell -NoProfile -File .\scripts\admin\enforce-main-branch-protection.ps1 -Apply -ConfirmIndependentReviewer
\`\`\`

This updates **main only** using GitHub's documented REST branch-protection
API, requires the check \`Main scheduler and worker security gate\`,
requires one independent approving PR review, dismisses stale reviews,
enforces restrictions for admins, blocks force pushes and deletion, and
requires resolved conversations. It then **reads the remote protection back**
and fails if any critical control is absent. It does not apply a broad bot
bypass.

The dev branch is **not** protected by this script: its existing automated
worker pushes directly, and indiscriminate review enforcement would break
the engineering schedule. Dev protection needs a scoped GitHub App or
PR-producing worker redesign with independent tests before enforcement.

This changes no recovery protocol code, signing or deployment authority.
It does not authorize use of real cryptocurrency. Report actual GitHub
enforcement tests to Issue #12 before marking the release hold resolved.
