#!/usr/bin/env python3
"""Extract exact pinned Nitro WASM machines needed by the new paired runtime.

The full image is already acquired by verify-image.py. Recheck the
descriptor digest of each layer whose newly selected files are consumed.
Only named regular files and the exact latest pointer are materialized.
"""
import hashlib, json, pathlib, re, shutil, sys, tarfile
layout, out = map(pathlib.Path, sys.argv[1:])
root = '0xc10cd7ec6acaf1c441a3f6bd0900ad20f15855ba775a96f1939118cbc629dc97'
digest = '6af534165e6154c87c3e855c1c3f98064a0978dd537730970547433c8bc904e6'
blobs = layout / 'blobs/sha256'
def verify(path, expected):
    with path.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest() != expected:
            raise ValueError('hash mismatch: '+str(path))
manifest = blobs / digest
verify(manifest, digest)
m = json.loads(manifest.read_text())
prefix='home/user/target/machines/'
wanted={'forward.wasm','host_io.wasm','machine.v2.wavm.br','module-root.txt','program_exec.wasm','replay.wasm','soft-float.wasm','user_host.wasm','wasi_stub.wasm'}
out.mkdir(mode=0o700, parents=True, exist_ok=False)
seen = {}
latest = None
for descriptor in m['layers']:
    key=descriptor['digest'].removeprefix('sha256:')
    if not re.fullmatch('[0-9a-f]{64}',key): raise ValueError('invalid digest')
    path=blobs/key
    verified=False
    with tarfile.open(path,'r:*') as tar:
        for member in tar:
            n=member.name.removeprefix('./')
            if not n.startswith(prefix): continue
            rel=n[len(prefix):].split('/')
            if rel==['latest']:
                if not member.issym() or member.linkname!=root: raise ValueError('unexpected latest machine')
                if not verified: verify(path,key); verified=True
                latest=member.linkname
                continue
            if len(rel)!=2 or not re.fullmatch('0x[0-9a-f]{64}',rel[0]) or rel[1] not in wanted: continue
            if not member.isfile(): raise ValueError('machine must be a regular file')
            if not verified: verify(path,key); verified=True
            target=out/rel[0]/rel[1]
            target.parent.mkdir(exist_ok=True)
            with tar.extractfile(member) as src, target.open('wb') as dst: shutil.copyfileobj(src,dst)
            with target.open('rb') as f: seen['/'.join(rel)]=hashlib.file_digest(f,'sha256').hexdigest()
assert latest==root and {n.split('/')[1] for n in seen if n.startswith(root+'/')}==wanted
for directory in out.iterdir():
    assert (directory/'module-root.txt').read_text().strip()==directory.name
(out/'latest').symlink_to(root)
print('OMEGAVAULT_ARBITRUM_MACHINES '+json.dumps({'manifest':digest,'latest':root,'files':seen},sort_keys=True))
