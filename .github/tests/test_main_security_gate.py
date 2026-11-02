"""Read-only PR check: protect the main launcher, identity observer and worker pin."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1] / "workflows"
LAUNCHER = ROOT / "omegavault-hourly-engineering.yml"
OBSERVER = ROOT / "omegavault-occurrence-observer.yml"
SECURITY = ROOT / "main-branch-security-gate.yml"
EXPECTED_WORKER_SHA = "741facbf47f32da3381e2f28a2850f8defe0c9dd"


class MainSecurityTests(unittest.TestCase):
    def test_schedule_and_pinned_worker_are_not_weakened(self):
        source = LAUNCHER.read_text()
        self.assertIn("name: OmegaVault Frequent AI Engineering Launcher", source)
        self.assertIn("cron: '11,26,41,56 * * * *'", source)
        self.assertIn("queue: max", source)
        self.assertIn("contents: read", source)
        self.assertIn("persist-credentials: false", source)
        self.assertIn("ref: " + EXPECTED_WORKER_SHA, source)
        self.assertIn(
            "uses: Minus99x/Omv/.github/workflows/omegavault-hourly-engineering.yml@"
            + EXPECTED_WORKER_SHA, source)
        self.assertNotIn("pull_request_target:", source)
        self.assertEqual(
            source.count(EXPECTED_WORKER_SHA), 2,
            "Worker validation and invocation must be pinned to same commit")

    def test_observer_keeps_separate_issue_only_write_boundary(self):
        source = OBSERVER.read_text()
        self.assertIn("name: OmegaVault Autonomous Engineering Occurrence Observer", source)
        self.assertIn("issues: write", source)
        self.assertIn("contents: read", source)
        self.assertNotIn("contents: write", source)
        self.assertIn("OmegaVault Frequent AI Engineering Launcher", source)
        self.assertIn("python3 .github/scripts/omegavault_occurrence_observer.py", source)
        self.assertIn("python3 -m unittest discover", source)
        self.assertNotIn("pull_request_target:", source)

    def test_main_branch_security_status_is_read_only_and_runs_on_pull_requests(self):
        source = SECURITY.read_text()
        self.assertIn("name: OmegaVault Main Branch Security Gate", source)
        self.assertIn("  pull_request:\n    branches: [main]", source)
        self.assertIn("permissions:\n  contents: read", source)
        self.assertNotIn("contents: write", source)
        self.assertNotIn("issues: write", source)
        self.assertNotIn("pull_request_target:", source)
        self.assertIn("persist-credentials: false", source)
        self.assertIn("ref: " + EXPECTED_WORKER_SHA, source)
        self.assertIn("test_main_security_gate.py", source)
        self.assertIn("test_occurrence_observer.py", source)
        self.assertIn("test_worker_controls.py", source)
        self.assertTrue(re.fullmatch(r"[a-f0-9]{40}", EXPECTED_WORKER_SHA))


if __name__ == "__main__":
    unittest.main()
