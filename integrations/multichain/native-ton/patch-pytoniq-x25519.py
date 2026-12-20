#!/usr/bin/env python3
"""Patch only exact pytoniq-core 0.1.46 native-test helper dependency.

No reproduction of X25519. Use the already-pinned official PyNaCl/libsodium
primitive at the existing get_shared_key boundary. Fail closed on drift.
Run in the disposable TON upstream venv, never a system environment.
"""
import base64
import csv
import hashlib
import importlib.metadata as md
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile

if sys.prefix == sys.base_prefix:
    raise SystemExit("requires private virtual environment")
dist = md.distribution("pytoniq-core")
assert dist.version == "0.1.46" and md.version("PyNaCl") == "1.6.2"
assert importlib.util.find_spec("x25519") is None, "remove x25519 distribution with unverified license first"
root = Path(dist.locate_file("")).resolve()
assert root.is_relative_to(Path(sys.prefix).resolve())
paths = {
 "pytoniq_core/crypto/ciphers.py": "547c800fa50b58dfa381dc86b5fcb88dda2dc5222dbd710943678505c98db54e",
 "pytoniq_core-0.1.46.dist-info/METADATA": "86d503a89de9337836aa3a8500471587e8da85654e8e85ca32ec9287c730de4b",
}
orig={}
for name,digest in paths.items():
    data=(root/name).read_bytes()
    assert hashlib.sha256(data).hexdigest()==digest, "upstream file drift: "+name
    orig[name]=data
cp, mp=paths
src=orig[cp]
assert src.count(b"import x25519\n")==1
assert src.count(b"return x25519.scalar_mult(private_key, public_key)")==1
src=src.replace(b"import x25519\n",b"from nacl.bindings import crypto_scalarmult\n").replace(
 b"return x25519.scalar_mult(private_key, public_key)",b"return crypto_scalarmult(private_key, public_key)")
meta=orig[mp]
assert meta.count(b"Requires-Dist: x25519>=0.0.2\n")==1
meta=meta.replace(b"Requires-Dist: x25519>=0.0.2\n",b"")
changes={cp:src,mp:meta}
record="pytoniq_core-0.1.46.dist-info/RECORD"
rows=list(csv.reader((root/record).read_text().splitlines()))
assert all(sum(r[0]==n for r in rows)==1 for n in changes)
for row in rows:
    if row[0] in changes:
        data=changes[row[0]]
        row[1]="sha256="+base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")
        row[2]=str(len(data))
out=io.StringIO(newline="")
csv.writer(out,lineterminator="\n").writerows(rows)
changes[record]=out.getvalue().encode()
# Atomically replace files, never mutate uv's hardlinked upstream cache.
for name,data in changes.items():
    dst=root/name
    fd,tmp=tempfile.mkstemp(dir=dst.parent)
    with os.fdopen(fd,"wb") as file: file.write(data)
    os.chmod(tmp,dst.stat().st_mode & 0o777)
    os.replace(tmp,dst)
print("OMEGAVAULT_TON_NATIVE_HELPER_PATCH "+json.dumps({
 "upstream":"pytoniq-core 0.1.46 MIT", "replacement":"PyNaCl 1.6.2 crypto_scalarmult (Apache-2.0 / libsodium ISC)",
 "original":paths, "changed":{n:hashlib.sha256(d).hexdigest() for n,d in changes.items()},
 "unlicensedDependencyAbsent":True,
},sort_keys=True))
