#!/usr/bin/env bash
# Offline genesis generation using official op-deployer v0.9.0 and embedded
# contracts. No live RPC, deployment, verifier or credentials.
set -euo pipefail
umask 077
[[ $# == 3 && ( "$1" == optimism || "$1" == base ) ]] || {
  echo "usage: $0 optimism|base VERIFIED_OP_DEPLOYER NEW_PRIVATE_DIR" >&2; exit 2;
}
kind="$1"; deployer="$(realpath "$2")"
case "$kind" in optimism) l1=19880; l2=19881;; base) l1=19882; l2=19883;; esac
# Fail closed before generating the dev genesis; no external routing.
python3 - <<'PY'
from pathlib import Path
assert {s.split(":")[0].strip() for s in Path("/proc/net/dev").read_text().splitlines()[2:]}=={"lo"}
assert all(s.split()[0]=="lo" for s in Path("/proc/net/route").read_text().splitlines()[1:])
assert all(s.split()[-1]=="lo" for s in Path("/proc/net/ipv6_route").read_text().splitlines())
PY
case "$("$deployer" --version)" in *0.9.0-28dcc630-2026-11-04T13:54:03Z*) ;; *) exit 2;; esac
mkdir "$3"
root="$(realpath "$3")"
clean=(env -i "PATH=$PATH" "HOME=$root")
"${clean[@]}" "$deployer" init --l1-chain-id "$l1" --l2-chain-ids "$l2" --intent-type custom --workdir "$root"
python3 - "$root/intent.toml" <<'PY'
from pathlib import Path
import re,secrets,sys
p=Path(sys.argv[1]);s=p.read_text()
s=s.replace('fundDevAccounts = false','fundDevAccounts = true')
# Values are the exact upstream v0.9.0 standard configuration, for local dev.
s=s.replace('eip1559DenominatorCanyon = 0','eip1559DenominatorCanyon = 250').replace('eip1559Denominator = 0','eip1559Denominator = 50').replace('eip1559Elasticity = 0','eip1559Elasticity = 6')
s=re.sub(r'^(\s*\w+ = )"0x0{40}"$',lambda m:m[1]+'"0x'+secrets.token_hex(20)+'"',s,flags=re.M)
s=re.sub(r'(liquidityControllerOwner = )"0x[0-9a-fA-F]{40}"',r'\1"0x0000000000000000000000000000000000000000"',s)
p.write_text(s)
PY
"${clean[@]}" "$deployer" --cache-dir "$root/cache" apply --workdir "$root" --deployment-target genesis --no-verify
"${clean[@]}" "$deployer" inspect genesis --workdir "$root" --outfile "$root/l2-genesis.json" "$l2"
"${clean[@]}" "$deployer" inspect rollup --workdir "$root" --outfile "$root/rollup.json" "$l2"
sha256sum "$root/l2-genesis.json" "$root/rollup.json"
