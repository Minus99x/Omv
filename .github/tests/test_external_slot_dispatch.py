"""Offline tests: no GitHub calls or secrets required."""
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from urllib.error import URLError

SOURCE = Path(__file__).resolve().parents[2] / "scripts/admin/dispatch_omegavault_slots.py"
spec = importlib.util.spec_from_file_location("owner_dispatch", SOURCE)
dispatch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dispatch)

UTC = timezone.utc
NOW = datetime(2026, 11, 3, 4, 26, tzinfo=UTC)


class FakeResponse:
    status = 204
    def close(self):
        pass


class SlotDispatchTests(unittest.TestCase):
    def test_slot_schedule_and_order(self):
        self.assertEqual(dispatch.choose_slots(NOW), ["2026-11-03T04:26:00Z"])
        self.assertEqual(dispatch.choose_slots(NOW, 4), [
            "2026-11-03T03:41:00Z", "2026-11-03T03:56:00Z",
            "2026-11-03T04:11:00Z", "2026-11-03T04:26:00Z"
        ])
        self.assertEqual(dispatch.choose_slots(datetime(2026,11,3,4,10,tzinfo=UTC)),
                         ["2026-11-03T03:56:00Z"])
        with self.assertRaises(ValueError):
            dispatch.choose_slots(NOW, 13)
        with self.assertRaises(ValueError):
            dispatch.choose_slots(NOW.replace(tzinfo=None))

    def test_canonical_slot_validation_prevents_forged_and_late_windows(self):
        valid = "2026-11-03T04:11:00Z"
        self.assertEqual(dispatch.require_slot(valid, NOW), valid)
        for bad in [
            "2026-11-03T04:12:00Z", "2026-11-03T04:11:01Z",
            "2026-11-03T04:11:00+00:00", "2026-11-31T04:11:00Z",
            "2026-11-03T05:11:00Z", "2026-11-03T00:11:00Z",
            "; curl https://bad.invalid", None
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                dispatch.require_slot(bad, NOW)

    def test_dispatch_api_shape_and_exactly_once_per_sqlite_file(self):
        calls = []
        def fake_post(req):
            body = req.data.decode()
            calls.append({
                "method": req.get_method(), "url": req.full_url,
                "body": body, "auth": req.get_header("Authorization")
            })
            return FakeResponse()

        with tempfile.TemporaryDirectory() as home:
            path = Path(home) / "state.sqlite"
            with dispatch.store_open(path) as db:
                result = dispatch.dispatch_once(db, "2026-11-03T04:11:00Z", NOW, "testing-only", post=fake_post)
                self.assertEqual(result, "api-accepted")
                self.assertEqual(dispatch.dispatch_once(db, "2026-11-03T04:11:00Z", NOW,
                                                        "testing-only", post=fake_post), "already-recorded")
                self.assertEqual(db.execute("SELECT state FROM attempted_dispatches").fetchone(),
                                 ("api-accepted",))
            with dispatch.store_open(path) as reopened:
                self.assertEqual(dispatch.dispatch_once(reopened, "2026-11-03T04:11:00Z",
                                                        NOW, "testing-only", post=fake_post), "already-recorded")
            self.assertEqual(len(calls), 1)
            call = calls[0]
            self.assertEqual(call["method"], "POST")
            self.assertEqual(call["auth"], "Bearer testing-only")
            self.assertEqual(call["url"],
                             "https://api.github.com/repos/Minus99x/Omv/actions/workflows/omegavault-hourly-engineering.yml/dispatches")
            self.assertEqual(__import__("json").loads(call["body"]),
                             {"ref":"main","inputs":{"slot_utc":"2026-11-03T04:11:00Z"}})

    def test_ambiguous_failure_is_never_automatically_reissued(self):
        with tempfile.TemporaryDirectory() as home:
            calls = []
            def network_failure(req):
                calls.append(req)
                raise URLError("request may have reached the server")
            with dispatch.store_open(Path(home) / "state.sqlite") as db:
                self.assertEqual(dispatch.dispatch_once(db, "2026-11-03T04:11:00Z",
                                                        NOW, "test-token", post=network_failure),
                                 "unconfirmed")
                self.assertEqual(dispatch.dispatch_once(db, "2026-11-03T04:11:00Z",
                                                        NOW, "test-token", post=network_failure),
                                 "already-recorded")
                self.assertEqual(db.execute("SELECT state,last_error FROM attempted_dispatches").fetchone(),
                                 ("unconfirmed", "URLError"))
                self.assertEqual(len(calls), 1)

    def test_invalid_slot_never_reserves_or_calls_api(self):
        with tempfile.TemporaryDirectory() as home:
            with dispatch.store_open(Path(home) / "state.sqlite") as db:
                with self.assertRaises(ValueError):
                    dispatch.dispatch_once(db, "2026-11-03T04:26:15Z", NOW, "token", post=lambda _: self.fail("network"))
                self.assertEqual(db.execute("SELECT COUNT(*) FROM attempted_dispatches").fetchone()[0],0)

    def test_success_does_not_claim_work_completion(self):
        self.assertTrue(dispatch.send_dispatch("2026-11-03T04:11:00Z", "test",
                                               post=lambda req: FakeResponse()))
        self.assertNotIn("productionReady", SOURCE.read_text())
        self.assertNotIn("git push", SOURCE.read_text())

    def test_main_launcher_retains_same_pinned_worker_and_original_cron(self):
        main = (Path(__file__).resolve().parents[1] / "workflows/omegavault-hourly-engineering.yml").read_text()
        self.assertIn("cron: '11,26,41,56 * * * *'", main)
        self.assertIn("slot_utc:", main)
        self.assertIn("ref: 741facbf47f32da3381e2f28a2850f8defe0c9dd", main)
        self.assertIn("uses: Minus99x/Omv/.github/workflows/omegavault-hourly-engineering.yml@741facbf47f32da3381e2f28a2850f8defe0c9dd", main)
        self.assertIn("Validate independent dispatch slot", main)
        self.assertIn("REQUESTED_SLOT:", main)
        self.assertIn("slot_utc", main)


if __name__ == "__main__":
    unittest.main()
