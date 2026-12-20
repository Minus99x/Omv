#!/usr/bin/env bash
# Generate only a private, disposable native Bor genesis from acquired upstream tooling.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 VERIFIED_GENESIS_ACQUISITION_DIR" >&2; exit 2; }
root="$(realpath "$1")"
python3 - <<'PY'
from pathlib import Path
assert {s.split(":")[0].strip() for s in Path("/proc/net/dev").read_text().splitlines()[2:]}=={"lo"}
assert all(s.split()[0]=="lo" for s in Path("/proc/net/route").read_text().splitlines()[1:])
assert all(s.split()[-1]=="lo" for s in Path("/proc/net/ipv6_route").read_text().splitlines())
PY
# Generate the native validator using the upstream SDK installed by npm ci.
[[ ! -e "$root/bor-disposable-key" ]]
(cd "$root/genesis" && ROOT="$root" node --input-type=module <<'JS'
import {Wallet} from 'ethers';import {writeFileSync} from 'node:fs';
const wallet=Wallet.createRandom();
writeFileSync(process.env.ROOT+'/bor-disposable-key',wallet.privateKey,{mode:0o600,flag:'wx'});
writeFileSync('validators.js','module.exports = '+JSON.stringify([{address:wallet.address,stake:40,balance:1000}])+'\n');
JS
)
(cd "$root/genesis/matic-contracts" && node scripts/process-templates.js --bor-chain-id 19884)
(cd "$root/genesis" && env -i PATH="$root/solc-venv/bin:$PATH" HOME="$root/solc-home" node generate-genesis.js --bor-chain-id 19884 --heimdall-chain-id omega-heimdall-local)
python3 - "$root/genesis/genesis.json" <<'PY'
import json,hashlib,sys
from pathlib import Path
b=Path(sys.argv[1]).read_bytes();g=json.loads(b)
assert g['config']['chainId']==19884 and g['config']['bor'] and len(g['alloc'])==4
print('OMEGAVAULT_POLYGON_GENESIS '+json.dumps(dict(chainId=19884,borConfig=True,allocs=len(g['alloc']),sha256=hashlib.sha256(b).hexdigest(),nativeLedger=False)))
PY
