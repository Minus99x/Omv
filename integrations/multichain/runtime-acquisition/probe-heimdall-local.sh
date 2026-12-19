#!/usr/bin/env bash
# Partial Polygon Phase A: native Heimdall standalone consensus probe, not Bor
# compatibility or Polygon transaction validation.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 VERIFIED_HEIMDALLD" >&2; exit 2; }
bin="$(realpath "$1")"
[[ "$(sha256sum "$bin" | cut -d' ' -f1)" == "293462878daa91b1f47e79c684427e99109a29e397abac2ac881ce81d761441b" ]]
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){
 if [[ -n "$pid" ]]; then
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 5); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  kill -KILL "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
 fi
 rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/home"
clean=(env -i PATH="/usr/bin:/bin" HOME="$tmp/home")
"${clean[@]}" "$bin" version
"${clean[@]}" "$bin" create-testnet --v 1 --n 0 --chain-id omega-heimdall-local --output-dir "$tmp/net" --signer-dump=false --chain local >"$tmp/init.log" 2>&1
"${clean[@]}" "$bin" start --home "$tmp/net/node0/heimdalld" --chain local --bridge=false --p2p.laddr tcp://127.0.0.1:26656 --rpc.laddr tcp://127.0.0.1:26657 --eth_rpc_url http://127.0.0.1:18545 --bor_rpc_url http://127.0.0.1:18548 --bor_grpc_url 127.0.0.1:3131 --heimdall_rest_server http://127.0.0.1:1317 --comet_bft_rpc_url http://127.0.0.1:26657 --api.enable --api.address tcp://127.0.0.1:1317 --grpc.address 127.0.0.1:9090 >"$tmp/node.log" 2>&1 &
pid=$!
for _ in $(seq 1 30); do
 sleep 1
 kill -0 "$pid" 2>/dev/null || break
 result=$(curl -fsS --max-time 1 http://127.0.0.1:26657/status 2>/dev/null || true)
 [[ -n "$result" ]] || continue
 if RESULT="$result" python3 - <<'PY'
import json,os,sys
r=json.loads(os.environ['RESULT'])['result']; h=r['sync_info']
assert r['node_info']['network']=='omega-heimdall-local'
if int(h['latest_block_height'])<1:sys.exit(1)
print('OMEGAVAULT_HEIMDALL_PARTIAL '+json.dumps({'network':r['node_info']['network'],'height':h['latest_block_height'],'blockHash':h['latest_block_hash'],'appHash':h['latest_app_hash'],'borPaired':False,'scope':'standalone Heimdall consensus only'}))
PY
 then
  # The absent Bor endpoint is the expected remaining pairing prerequisite.
  grep -m1 'unable to connect to bor chain' "$tmp/node.log" | sed -r 's/\x1B\[[0-9;]*[mK]//g' || true
  exit 0
 fi
done
tail -10 "$tmp/node.log" >&2
exit 1
