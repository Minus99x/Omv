#!/usr/bin/env bash
# Gaia v29.2.1 Linux amd64 official release: verify exact bytes before executing.
# No downloads, deployed services, or customer keys. Loopback-only validator;
# run in an offline namespace when available. All keys/state destroyed on exit.
set -euo pipefail
umask 077
# Require actual kernel isolation before executing any native node command.
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]];then [[ "$(ls /sys/class/net)" == lo ]];fi
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
export NO_PROXY=127.0.0.1,localhost
if [[ $# -lt 2 || $# -gt 3 ]]; then echo 'Usage: run-policy-disposable.sh /path/to/gaiad-v29.2.1-linux-amd64 /path/to/policy.wasm [phase-b-gaps]' >&2; exit 2; fi
GAIAD=$(realpath "$1")
WASM=$(realpath "$2")
case "${3:-lifecycle}" in lifecycle) check=local-policy.mjs;; phase-b-gaps) check=phase-b-gaps.mjs;; *) exit 2;; esac
echo "ba91427613508982fd1360b83f35192f68c9656669a5c1693ee5a540bba8a461  $GAIAD" | sha256sum -c
temp=$(mktemp -d)
GAIA_HOME=$temp/chain
pid=
cleanup(){ if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$temp"; }
trap cleanup EXIT
cd "$(dirname "$0")"
"$GAIAD" init ov-disposable --chain-id ov-cosmos-policy-local-1 --home "$GAIA_HOME" >"$temp/init.log" 2>&1
"$GAIAD" keys add validator --keyring-backend test --output json --home "$GAIA_HOME" >"$temp/key.json" 2>&1
"$GAIAD" genesis add-genesis-account validator 1000000000000stake --keyring-backend test --home "$GAIA_HOME" >/dev/null
"$GAIAD" genesis gentx validator 100000000stake --chain-id ov-cosmos-policy-local-1 --keyring-backend test --home "$GAIA_HOME" --ip 127.0.0.1 >/dev/null
"$GAIAD" genesis collect-gentxs --home "$GAIA_HOME" >"$temp/genesis.log" 2>&1
"$GAIAD" genesis validate --home "$GAIA_HOME" >/dev/null
sed -i 's/^timeout_commit = .*/timeout_commit = "1s"/' "$GAIA_HOME/config/config.toml"
"$GAIAD" start --home "$GAIA_HOME" --minimum-gas-prices 0stake \
  --p2p.laddr tcp://127.0.0.1:27756 --p2p.pex=false --p2p.seeds='' --p2p.persistent_peers='' \
  --rpc.laddr tcp://127.0.0.1:27757 --grpc.address 127.0.0.1:19190 --api.enable=false >"$temp/node.log" 2>&1 &
pid=$!
ready=false
for i in {1..45}; do
  kill -0 "$pid" || { tail -15 "$temp/node.log" >&2; exit 1; }
  if curl -fsS http://127.0.0.1:27757/status >"$temp/status.json" 2>/dev/null &&
    python3 -c 'import json,sys; s=json.load(open(sys.argv[1]))["result"]["sync_info"]; assert int(s["latest_block_height"])>=2 and s["latest_app_hash"]' "$temp/status.json" 2>/dev/null; then ready=true; break; fi
  sleep 1
done
[[ $ready == true ]] || { echo "Validator readiness timeout" >&2; exit 1; }
python3 - "$temp/key.json" <<'PY' | node "$check" http://127.0.0.1:27757 ov-cosmos-policy-local-1 "$WASM"
import json,sys
print(json.load(open(sys.argv[1]))['mnemonic'])
PY

