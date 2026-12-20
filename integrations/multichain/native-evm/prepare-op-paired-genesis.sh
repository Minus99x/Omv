#!/usr/bin/env bash
# Generate exact upstream L1/L2 local genesis with disposable sequencer/batcher roles.
set -euo pipefail
umask 077
[[ $# == 4 && ( "$1" == optimism || "$1" == base ) ]] || { echo "usage: $0 optimism|base VERIFIED_OP_DEPLOYER VERIFIED_OP_NODE NEW_PRIVATE_DIR" >&2; exit 2; }
kind="$1"; deployer=$(realpath "$2"); opnode=$(realpath "$3"); here=$(realpath "$(dirname "$0")")
case "$kind" in
 optimism) l1=19880; l2=19881; [[ "$("$deployer" --version)" == *0.9.0-28dcc630* ]]; verify=(--no-verify);;
 base) l1=19882; l2=19883; [[ "$("$deployer" --version)" == *0.6.0-rc.3-28a63ff7* ]]; verify=(--verify=false);;
esac
[[ "$(sha256sum "$opnode" | cut -d' ' -f1)" == 7e51211cbc767f1aefb1ca94502ed1445edc9f824185156efa6edc874e00a701 ]]
python3 - <<'PY'
from pathlib import Path
assert {s.split(":")[0].strip() for s in Path("/proc/net/dev").read_text().splitlines()[2:]}=={"lo"}
assert all(s.split()[0]=="lo" for s in Path("/proc/net/route").read_text().splitlines()[1:])
assert all(s.split()[-1]=="lo" for s in Path("/proc/net/ipv6_route").read_text().splitlines())
PY
mkdir "$4"; root=$(realpath "$4"); clean=(env -i "PATH=$PATH" "HOME=$root")
"${clean[@]}" "$deployer" init --l1-chain-id "$l1" --l2-chain-ids "$l2" --intent-type custom --workdir "$root"
# Official SDK creates the disposable signer keys; never publish this directory.
(cd "$here"; "${clean[@]}" node --input-type=module - "$root" <<'JS'
import {Wallet} from 'ethers';
import {readFileSync,writeFileSync} from 'node:fs';
const root=process.argv[2], signer=Wallet.createRandom(),batcher=Wallet.createRandom();
let s=readFileSync(root+'/intent.toml','utf8');
s=s.replace('fundDevAccounts = false','fundDevAccounts = true')
.replace('eip1559DenominatorCanyon = 0','eip1559DenominatorCanyon = 250')
.replace('eip1559Denominator = 0','eip1559Denominator = 50')
.replace('eip1559Elasticity = 0','eip1559Elasticity = 6');
s=s.replace(/^(\s*)(\w+) = "0x0{40}"$/gm,(all,space,name)=>{
 const addr=name==='unsafeBlockSigner'?signer.address:name==='batcher'?batcher.address:name==='liquidityControllerOwner'?'0x'+'0'.repeat(40):Wallet.createRandom().address;
 return space+name+' = "'+addr+'"';
});
writeFileSync(root+'/intent.toml',s,{mode:0o600});
writeFileSync(root+'/sequencer-key',signer.privateKey.slice(2)+'\n',{mode:0o600});
writeFileSync(root+'/batcher-key',batcher.privateKey+'\n',{mode:0o600});
JS
)
"${clean[@]}" "$deployer" --cache-dir "$root/cache" apply --workdir "$root" --deployment-target genesis "${verify[@]}" > "$root/apply.log" 2>&1
for entry in 'genesis:l2-genesis' 'rollup:rollup' 'deploy-config:deploy-config' 'l1:l1-deployments'; do
  "${clean[@]}" "$deployer" inspect "${entry%:*}" --workdir "$root" --outfile "$root/${entry#*:}.json" "$l2"
done
python3 - "$root" "$kind" <<'PY'
import base64,gzip,json,sys
from pathlib import Path
r=Path(sys.argv[1]);kind=sys.argv[2]; rollup=json.loads((r/'rollup.json').read_text())
s=json.loads((r/'state.json').read_text())
dump=json.loads(gzip.decompress(base64.b64decode(s['l1StateDump'])))
# Upstream SealL1DevGenesis uses exactly dump.Accounts, not additional prefunds.
accounts=dump.get('accounts',dump.get('Accounts',dump))
assert isinstance(accounts,dict) and accounts
(r/'l1-allocs.json').write_text(json.dumps(accounts))
p=r/'deploy-config.json';d=json.loads(p.read_text())
d.update(l1CancunTimeOffset='0x0',l1GenesisBlockTimestamp=hex(rollup['genesis']['l2_time']),l1GenesisBlockGasLimit=hex(30000000),l1GenesisBlockBaseFeePerGas=hex(1000000000),l1GenesisBlockDifficulty='0x0',l1GenesisBlockExcessBlobGas='0x0')
if kind=='base':
 # Old deployment-only config keys are not accepted by newer header generator.
 # No fork activation or rollup consensus field is removed.
 for k in ('useRevenueShare','chainFeesRecipient','requiredProtocolVersion','recommendedProtocolVersion','protocolVersionsProxy'):d.pop(k,None)
p.write_text(json.dumps(d))
PY
"${clean[@]}" "$opnode" genesis l1 --deploy-config "$root/deploy-config.json" --l1-allocs "$root/l1-allocs.json" --l1-deployments "$root/l1-deployments.json" --outfile.l1 "$root/l1-genesis.json" > "$root/l1-genesis.log" 2>&1
python3 - "$root" <<'PY'
import json,sys
from pathlib import Path
r=Path(sys.argv[1]);p=r/'l1-genesis.json';g=json.loads(p.read_text());g['alloc']=json.loads((r/'l1-allocs.json').read_text());p.write_text(json.dumps(g))
PY
sha256sum "$root/l1-genesis.json" "$root/l2-genesis.json" "$root/rollup.json"
