"""Fail-closed validation of administrator-only, manual branch protection package."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
POLICY = ROOT / "scripts/admin/main-branch-protection.json"
INSTALLER = ROOT / "scripts/admin/enforce-main-branch-protection.ps1"
GATE = ROOT / ".github/workflows/main-branch-security-gate.yml"


class MainProtectionPackageTests(unittest.TestCase):
    def test_required_check_review_and_force_push_prohibitions(self):
        p = json.loads(POLICY.read_text(encoding="utf-8"))
        self.assertEqual(p["required_status_checks"]["contexts"], [
            "Main scheduler and worker security gate"])
        self.assertIs(p["required_status_checks"]["strict"], True)
        self.assertIs(p["enforce_admins"], True)
        self.assertEqual(p["required_pull_request_reviews"]["required_approving_review_count"], 1)
        self.assertIs(p["required_pull_request_reviews"]["dismiss_stale_reviews"], True)
        self.assertIs(p["required_pull_request_reviews"]["require_last_push_approval"], True)
        self.assertIs(p["required_conversation_resolution"], True)
        self.assertIs(p["allow_deletions"], False)
        self.assertIs(p["allow_force_pushes"], False)
        self.assertIs(p["required_linear_history"], False)
        self.assertIsNone(p["restrictions"])
        self.assertFalse(any("bypass" in key.lower() for key in p.keys()))

    def test_manual_apply_is_never_invoked_from_ci_or_targeted_at_dev(self):
        s = INSTALLER.read_text(encoding="utf-8")
        self.assertIn("[switch]$Apply", s)
        self.assertIn("[switch]$ConfirmIndependentReviewer", s)
        self.assertIn("if (-not $Apply)", s)
        self.assertIn("if ($env:GITHUB_ACTIONS -eq 'true')", s)
        self.assertIn("$repo = 'Minus99x/Omv'", s)
        self.assertIn("$branch = 'main'", s)
        self.assertNotIn("branch = 'dev/", s)
        self.assertIn("gh api --method PUT", s)
        self.assertIn("--input $policyPath", s)
        self.assertIn("GitHub rejected branch protection", s)
        self.assertIn("Unable to read back branch protection", s)
        self.assertIn("Verified GitHub protections", s)
        self.assertNotIn("GITHUB_TOKEN", s)
        self.assertNotIn("PERSONAL_ACCESS_TOKEN", s)
        self.assertIn("Main scheduler and worker security gate", GATE.read_text())

if __name__ == "__main__":
    unittest.main()
