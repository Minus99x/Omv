#!/usr/bin/env python3
"""Explicit, owner-hosted OmegaVault workflow_dispatch fallback.

This script NEVER runs from GitHub's own cron. A separate owner-controlled clock
must invoke it, e.g. at :11/:26/:41/:56 UTC. Use --dry-run first.
It grants NO wallet, code, repository write, or deployment authority.
It uses a durable SQLite receipt to avoid automatic duplicate dispatches
from the same dispatcher host. GitHub native cron must be disabled in a
separately reviewed cutover before calling this a single-source cadence.
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

REPOSITORY = "Minus99x/Omv"
WORKFLOW = "omegavault-hourly-engineering.yml"
SLOT_MINUTES = (11, 26, 41, 56)
MAX_AGE = timedelta(hours=3)
MAX_CATCH_UP = 12
UTC = timezone.utc
SLOT_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:(?:11|26|41|56):00Z$")


def utc_slot_text(moment):
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def choose_slots(now, catch_up=1):
    """Return latest canonical UTC slots, oldest first, within three hours."""
    if not isinstance(now, datetime) or now.tzinfo is None:
        raise ValueError("A timezone-aware clock is required.")
    if type(catch_up) is not int or not (1 <= catch_up <= MAX_CATCH_UP):
        raise ValueError("catch_up must be between 1 and 12.")
    now = now.astimezone(UTC)
    boundary = now.replace(second=0, microsecond=0)
    slots = []
    for hours_back in range(4):
        h = boundary.replace(minute=0) - timedelta(hours=hours_back)
        for minute in SLOT_MINUTES:
            candidate = h + timedelta(minutes=minute)
            age = now - candidate
            if timedelta(0) <= age <= MAX_AGE:
                slots.append(candidate)
    return [utc_slot_text(x) for x in sorted(slots)[-catch_up:]]


def require_slot(slot, now):
    if not isinstance(slot, str) or not SLOT_PATTERN.fullmatch(slot):
        raise ValueError("Invalid nominal engineering slot.")
    try:
        stamp = datetime.strptime(slot, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    except ValueError as exc:
        raise ValueError("Invalid UTC slot calendar date.") from exc
    age = now.astimezone(UTC) - stamp
    if age < timedelta(0) or age > MAX_AGE:
        raise ValueError("Requested slot is in the future or beyond three-hour catch-up.")
    return slot


def store_open(path):
    path = Path(path).expanduser()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    db = sqlite3.connect(path, timeout=15, isolation_level=None)
    db.execute("""CREATE TABLE IF NOT EXISTS attempted_dispatches (
        slot_utc TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        created_at_utc TEXT NOT NULL,
        last_error TEXT
    )""")
    return db


def claim_once(db, slot, now):
    """A reservation is durable *before* issuing the external request."""
    try:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT state FROM attempted_dispatches WHERE slot_utc=?", (slot,)).fetchone()
        if existing:
            db.execute("COMMIT")
            return False
        db.execute("INSERT INTO attempted_dispatches(slot_utc,state,created_at_utc) VALUES(?,?,?)",
                   (slot, "reserved", utc_slot_text(now)))
        db.execute("COMMIT")
        return True
    except Exception:
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise


def send_dispatch(slot, token, *, post=None):
    """Submit only the pinned main launcher. HTTP 204 means accepted, not executed."""
    if not isinstance(token, str) or not token.strip():
        raise ValueError("OMEGAVAULT_GH_ACTIONS_TOKEN is required for --dispatch.")
    data = json.dumps({"ref": "main", "inputs": {"slot_utc": slot}}, separators=(",", ":")).encode()
    url = f"https://api.github.com/repos/{REPOSITORY}/actions/workflows/{WORKFLOW}/dispatches"
    request = Request(url, data=data, method="POST", headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "omegavault-owner-slot-dispatcher",
    })
    if post is None:
        post = lambda req: urlopen(req, timeout=20)
    response = post(request)
    # Test doubles may return a plain response; real HTTPResponse supports .status.
    status = getattr(response, "status", None)
    if status != 204:
        raise RuntimeError(f"Dispatch returned HTTP {status}; no execution is proven.")
    close = getattr(response, "close", None)
    if callable(close):
        close()
    return True


def dispatch_once(db, slot, now, token, *, post=None):
    require_slot(slot, now)
    if not claim_once(db, slot, now):
        return "already-recorded"
    try:
        send_dispatch(slot, token, post=post)
        db.execute("UPDATE attempted_dispatches SET state='api-accepted' WHERE slot_utc=?", (slot,))
        return "api-accepted"
    except (HTTPError, URLError, RuntimeError, OSError, ValueError) as exc:
        # Ambiguous network failures might have created a GitHub run.
        # NEVER blindly retry the same slot; an operator must reconcile.
        db.execute("UPDATE attempted_dispatches SET state='unconfirmed',last_error=? WHERE slot_utc=?",
                   (type(exc).__name__, slot))
        return "unconfirmed"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dispatch", action="store_true", help="Send authenticated GitHub request; default is dry run.")
    parser.add_argument("--catch-up", type=int, default=1, help="Number of latest nominal slots to consider, max 12.")
    parser.add_argument("--state", default="~/.omegavault/dispatch-slots.sqlite3", help="Persistent single-dispatcher SQLite ledger.")
    args = parser.parse_args(argv)
    now = datetime.now(UTC)
    slots = choose_slots(now, args.catch_up)
    if not args.dispatch:
        print(json.dumps({"mode": "dry-run", "slots": slots, "workflow": WORKFLOW, "ref": "main"}))
        return 0
    token = os.getenv("OMEGAVAULT_GH_ACTIONS_TOKEN")
    if not token:
        parser.error("OMEGAVAULT_GH_ACTIONS_TOKEN must be set for --dispatch (Actions:write only).")
    results = []
    with store_open(args.state) as db:
        for slot in slots:
            results.append({"slot": slot, "status": dispatch_once(db, slot, now, token)})
    print(json.dumps({"mode": "dispatch", "results": results, "note": "API acceptance is not successful engineering."}))
    return 1 if any(item["status"] == "unconfirmed" for item in results) else 0


if __name__ == "__main__":
    sys.exit(main())
