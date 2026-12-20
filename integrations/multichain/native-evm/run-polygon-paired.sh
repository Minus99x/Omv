#!/usr/bin/env bash
# Actual Bor/Heimdall local-only paired native ledger, with the same validator.
set -euo pipefail
umask 077
[[ $# == 4 || ($# == 5 && "$5" == phase-b) ]] || { echo "usage: $0 VERIFIED_GENESIS_ACQUISITION_DIR VERIFIED_BOR VERIFIED_HEIMDALLD NEW_PRIVATE_DIR [phase-b]" >&2; exit 2; }
acq="$(realpath "$1")"; bor="$(realpath "$2")"; heimdall="$(realpath "$3")"; script="$(realpath "$(dirname "$0")")"
[[ "$(sha256sum "$bor" | cut -d' ' -f1)" == f9fa1e039c9af48b1183ef6a4dda06fb0078be9ab7ef79e5e6d55631f99b905a ]]
[[ "$(sha256sum "$heimdall" | cut -d' ' -f1)" == 293462878daa91b1f47e79c684427e99109a29e397abac2ac881ce81d761441b ]]
python3 - <<'PY'
from pathlib import Path
assert {s.split(":")[0].strip() for s in Path("/proc/net/dev").read_text().splitlines()[2:]}=={"lo"}
assert all(s.split()[0]=="lo" for s in Path("/proc/net/route").read_text().splitlines()[1:])
assert all(s.split()[-1]=="lo" for s in Path("/proc/net/ipv6_route").read_text().splitlines())
PY
mkdir "$4"; root="$(realpath "$4")"; mkdir "$root/home"
clean=(env -i "PATH=$PATH" "HOME=$root/home")
"${clean[@]}" "$heimdall" create-testnet --v 1 --n 0 --chain-id omega-heimdall-local --output-dir "$root/net" --signer-dump=true --chain local >"$root/init.log" 2>&1
home="$root/net/node0/heimdalld"
# Native testnet generator deliberately defaults to chain 15001. Set BOTH
# the chain manager and initial span ID to the disposable Bor chain ID.
python3 - "$root" "$acq" <<'PY'
import json,re,sys
from pathlib import Path
root,acq=map(Path,sys.argv[1:])
signer=json.loads((root/'net/signer-dump.json').read_text())[0]
key=root/'bor-disposable-key';key.write_text(signer['priv_key']);key.chmod(0o600)
(acq/'genesis/validators.js').write_text('module.exports = '+json.dumps([dict(address=signer['address'],stake=40,balance=1000)])+'\n')
p=root/'net/node0/heimdalld/config/genesis.json';j=json.loads(p.read_text())
params=j['app_state']['chainmanager']['params']['chain_params'];params['bor_chain_id']='19884';params['heimdall_chain_id']='omega-heimdall-local'
for span in j['app_state']['bor']['spans']:span['bor_chain_id']='19884'
p.write_text(json.dumps(j,indent=2)+'\n')
p=p.parent/'config.toml';p.write_text(re.sub(r'^persistent_peers = .+$','persistent_peers = ""',p.read_text(),flags=re.M))
PY
(cd "$acq/genesis/matic-contracts" && node scripts/process-templates.js --bor-chain-id 19884) > "$root/compile.log" 2>&1
(cd "$acq/genesis" && env -i "PATH=$acq/solc-venv/bin:$PATH" "HOME=$acq/solc-home" node generate-genesis.js --bor-chain-id 19884 --heimdall-chain-id omega-heimdall-local) >> "$root/compile.log" 2>&1
cp "$acq/genesis/genesis.json" "$root/bor-genesis.json"
"${clean[@]}" "$heimdall" start --home "$home" --chain local --bridge=false --p2p.laddr tcp://127.0.0.1:26656 --p2p.persistent_peers '' --rpc.laddr tcp://127.0.0.1:26657 --eth_rpc_url http://127.0.0.1:18545 --bor_rpc_url http://127.0.0.1:28550 --bor_grpc_url 127.0.0.1:3131 --heimdall_rest_server http://127.0.0.1:1317 --comet_bft_rpc_url http://127.0.0.1:26657 --api.enable --api.address tcp://127.0.0.1:1317 --grpc.address 127.0.0.1:9090 >"$root/heimdall.log" 2>&1 &
pid=$!
cleanup(){ kill "$pid" 2>/dev/null || true; for _ in $(seq 1 5); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done; kill -KILL "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
trap cleanup EXIT
for i in $(seq 1 30); do
 if curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:1317/bor/spans/0 >"$root/span.json" 2>/dev/null && curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:26657/status >"$root/status.json" 2>/dev/null; then
  if python3 - "$root/status.json" <<'PY'
import json,sys
j=json.load(open(sys.argv[1]))['result'];h=j['sync_info'];assert j['node_info']['network']=='omega-heimdall-local'
assert int(h['latest_block_height'])>0
print('OMEGAVAULT_HEIMDALL_PAIR_STATUS '+json.dumps(dict(network=j['node_info']['network'],height=h['latest_block_height'],hash=h['latest_block_hash'])))
PY
  then break; fi
 fi
 kill -0 "$pid" || exit 1;sleep 1
done
mode=paired; [[ "${5:-}" != phase-b ]] || mode=paired-policy
"${clean[@]}" node "$script/polygon-bor-transfer.mjs" "$bor" "$root/bor-genesis.json" "$root/bor-disposable-key" "$root/bor" "$mode"
