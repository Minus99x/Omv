#!/usr/bin/env python3
"""Verify the integration's retained public results, not a substitute for live execution."""
import json
import pathlib
import sys

work = pathlib.Path(sys.argv[1])
def one(name):
    return json.loads((work / name).read_text())
def lines(name):
    for line in (work / name).read_text().splitlines():
        if line.startswith("{"):
            yield json.loads(line)
build = one("build.json")
bad, good = build["bad"], build["good"]
assert bad != good and build["wrongWitnessDistinct"]
for label, tx in (("bad", bad), ("good", good)):
    event = one(f"submit-{label}.json")
    assert event["offeredTx"] == tx and event["bodyRequested"] is True
assert build["expectedLovelace"] == "2000000"
records = list(lines("scan.jsonl"))
assert len(records) == 2
receipt, summary = records
assert receipt["transaction"] == good and receipt["valid"] is True
assert receipt["outputs"] == [
    {"address": build["destination"], "lovelace": build["expectedLovelace"]},
    {"address": build["source"], "lovelace": str(int(build["sourceLovelace"]) - int(build["fee"]) - int(build["expectedLovelace"]))}
]
assert summary["goodFound"] is True and summary["badFound"] is False
assert summary["tipSlot"] > receipt["slot"]
events = list(lines("node1.log"))
rejection = next(e for e in events if e.get("ns") == "Mempool.RejectedTx" and e["data"]["tx"]["txid"] == bad[:8])
acceptance = next(e for e in events if e.get("ns") == "Mempool.AddedTx" and e["data"]["tx"]["txid"] == good[:8])
assert rejection["data"]["errdetails"] == "MempoolRejectedByLedger"
assert rejection["at"] < acceptance["at"]
producer = next(e for e in events if e.get("ns") == "Forge.Loop.ForgedBlock" and e["data"]["block"] == receipt["block"])
assert producer["data"]["blockNo"] == receipt["blockNumber"] and producer["data"]["slot"] == receipt["slot"]
# Cardano's default chain-adoption tracer is rate limited. The actual receipt
# was fetched from the follower; retain its later adoption event independently.
follower = next(e for e in lines("node2.log") if e.get("ns") == "ChainDB.AddBlockEvent.AddedToCurrentChain" and e["data"]["newSuffixSelectView"]["blockNo"] > receipt["blockNumber"])
print(json.dumps({"build":build,"submission":[one("submit-bad.json"),one("submit-good.json")],
    "producerRejected":rejection,"producerAccepted":acceptance,"producerForged":producer,"followerLaterAdopted":follower,
    "receipt":receipt,"scan":summary,"signedTransactionsCborHex":{n:(work/"tx"/f"{n}.cbor").read_bytes().hex() for n in ("bad","good")},
    "verified":True}, indent=2))
