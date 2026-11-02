# Applies only the reviewed OmegaVault main-branch policy, using the
# operator's own authenticated GitHub CLI session. NO secrets in this file.
param(
  [switch]$Apply,
  [switch]$ConfirmIndependentReviewer
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = 'Minus99x/Omv'
$branch = 'main'
$requiredCheck = 'Main scheduler and worker security gate'
$policyPath = Join-Path $PSScriptRoot 'main-branch-protection.json'
$policy = Get-Content -LiteralPath $policyPath -Raw | ConvertFrom-Json
if ($policy.required_status_checks.contexts -notcontains $requiredCheck -or
    $policy.enforce_admins -ne $true -or
    $policy.required_pull_request_reviews.required_approving_review_count -ne 1 -or
    $policy.allow_force_pushes -ne $false -or $policy.allow_deletions -ne $false) {
  throw 'Required OmegaVault main branch protections were modified. Refusing to apply.'
}
if (-not $Apply) {
  Write-Output "DRY RUN: No GitHub settings were changed. Repository: $repo, branch: $branch"
  Write-Output "Required check: $requiredCheck; independent PR reviewer required: 1; stale review dismissed."
  Write-Output 'To apply after arranging an independent reviewer, pass -Apply -ConfirmIndependentReviewer.'
  exit 0
}
if ($env:GITHUB_ACTIONS -eq 'true') {
  throw 'GitHub Actions must never install administrative branch policies.'
}
if (-not $ConfirmIndependentReviewer) {
  throw 'One independent pull-request reviewer must be available before enforcing admin reviews. Pass -ConfirmIndependentReviewer only after arranging one.'
}
if (-not (Get-Command 'gh' -ErrorAction SilentlyContinue)) {
  throw 'Install GitHub CLI, then run gh auth login. Do not paste a token into this script.'
}
& gh auth status --hostname github.com 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'GitHub CLI is not authenticated for github.com.' }
$identityJson = & gh api "repos/$repo"
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect target repository with authenticated GitHub CLI.' }
$identity = $identityJson | ConvertFrom-Json
if ($identity.full_name -cne $repo -or $identity.default_branch -cne $branch -or $identity.archived -eq $true) {
  throw 'The authenticated repository identity is not the expected active OmegaVault default branch.'
}
# Classic protection is intentional: the job check already exists and this
# endpoint supports exact-branch status checks without broad bot bypasses.
$answer = & gh api --method PUT "repos/$repo/branches/$branch/protection" --input $policyPath
if ($LASTEXITCODE -ne 0) { throw 'GitHub rejected branch protection; no success claimed.' }
$remoteJson = & gh api "repos/$repo/branches/$branch/protection"
if ($LASTEXITCODE -ne 0) { throw 'Unable to read back branch protection; status unverified.' }
$remote = $remoteJson | ConvertFrom-Json
$verified = $remote.required_status_checks.strict -eq $true -and
  ($remote.required_status_checks.contexts -contains $requiredCheck) -and
  $remote.enforce_admins.enabled -eq $true -and
  $remote.required_pull_request_reviews.required_approving_review_count -ge 1 -and
  $remote.allow_force_pushes.enabled -eq $false -and
  $remote.allow_deletions.enabled -eq $false
if (-not $verified) { throw 'GitHub returned incomplete branch protection. Review settings manually.' }
Write-Output "Verified GitHub protections for $repo/${branch}: required check, independent review, admins enforced, force pushes and deletion blocked."
Write-Output 'Development branch unchanged. Offline worker remains subject to a separate branch-authority design.'
