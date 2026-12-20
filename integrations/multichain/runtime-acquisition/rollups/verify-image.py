#!/usr/bin/env python3
"""Verify an exact pinned complete upstream OCI layout; extract only selected executables.

No container runtime or chain is started. Executable extraction is deliberately
limited to named regular files; no arbitrary archive member paths or links.
"""
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile

HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "pins.json").read_text())["images"]

def verify(name, layout, out):
    pin = PINS[name]
    layout = Path(layout)
    out = Path(out)
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    def blob(descriptor):
        algorithm, digest = descriptor["digest"].split(":")
        if algorithm != "sha256" or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            raise ValueError("invalid digest")
        path = layout / "blobs" / algorithm / digest
        if path.stat().st_size != descriptor["size"]:
            raise ValueError("size mismatch " + digest)
        with path.open("rb") as f:
            if hashlib.file_digest(f, algorithm).hexdigest() != digest:
                raise ValueError("digest mismatch " + digest)
        return path
    index = json.loads((layout / "index.json").read_text())
    matches = [d for d in index["manifests"] if d["digest"] == pin["digest"]]
    if len(matches) != 1:
        raise ValueError("pinned manifest not found")
    manifest = json.loads(blob(matches[0]).read_text())
    config = json.loads(blob(manifest["config"]).read_text())
    if (config["os"], config["architecture"]) != ("linux", "amd64"):
        raise ValueError("unexpected image platform")
    wanted = set(pin["executables"])
    extracted = {}
    for layer in manifest["layers"]:
        path = blob(layer)
        with tarfile.open(path, "r:*") as archive:
            for member in archive:
                # Remove a conventional leading ./ only, never normalize traversal.
                member_path = member.name.removeprefix("./")
                if member_path not in wanted:
                    continue
                if not member.isfile():
                    raise ValueError("requested path is not a regular file")
                target = out / PurePosixPath(member_path).name
                with archive.extractfile(member) as source, target.open("wb") as dest:
                    shutil.copyfileobj(source, dest)
                target.chmod(0o700)
                with target.open("rb") as f:
                    extracted[member_path] = hashlib.file_digest(f, "sha256").hexdigest()
    if set(extracted) != wanted:
        raise ValueError("missing required executable")
    print("OMEGAVAULT_ROLLUP_ACQUISITION " + json.dumps({
        "name": name, "version": pin["version"], "manifestDigest": pin["digest"],
        "platform": "linux/amd64", "configDigest": manifest["config"]["digest"],
        "layers": len(manifest["layers"]), "allDescriptorsVerified": True,
        "executables": extracted, "scope": "acquisition only; no ledger execution"
    }, sort_keys=True), flush=True)

if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in PINS:
        sys.exit("usage: verify-image.py PIN_NAME OCI_LAYOUT NEW_OUTPUT_DIRECTORY")
    verify(*sys.argv[1:])
