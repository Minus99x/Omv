#!/usr/bin/env bash
# Native AvalancheGo C-Chain local genesis; only a disposable loopback environment.
set -euo pipefail
umask 077
[[ $# == 2 || ($# == 3 && "$3" == phase-b) ]] || { echo "usage: $0 AVALANCHEGO_ARCHIVE OFFICIAL_GENESIS_LOCAL_GO [phase-b]" >&2; exit 2; }
archive="$(realpath "$1")"; fixture="$(realpath "$2")"; dir="$(cd "$(dirname "$0")" && pwd)"
[[ "$(sha256sum "$archive" | cut -d' ' -f1)" == b67bc99020a6de331b3d715f811e8b98685d619eefa05f1d3e27928841cc9dc6 ]]
[[ "$(sha256sum "$fixture" | cut -d' ' -f1)" == a5555e32462952e1e3efd1bdc48ec8beb3ca78dbd7cc577f6c01c43b36e38dea ]]
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home"
tar xzf "$archive" -C "$tmp"
nodebin="$tmp/avalanchego-v1.15.4/avalanchego"
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$nodebin" --version
# Single-node local genesis, native C-Chain VM and single-validator consensus.
# These explicitly reduced local test parameters are NOT production tuning.
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$nodebin" --network-id=local --data-dir="$tmp/data" --http-host=127.0.0.1 --http-port=19650 --staking-port=19651 --public-ip=127.0.0.1 --bootstrap-ips="" --bootstrap-ids="" --sybil-protection-enabled=false --snow-sample-size=1 --snow-quorum-size=1 --snow-commit-threshold=1 --snow-concurrent-repolls=1 --network-health-min-conn-peers=0 --fd-limit=16384 --log-level=info >"$tmp/node.log" 2>&1 &
pid=$!
ready=0
for _ in $(seq 1 60); do
 if curl -fsS --max-time 2 -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","method":"info.isBootstrapped","params":{"chain":"C"},"id":1}' http://127.0.0.1:19650/ext/info 2>/dev/null | grep -q '"isBootstrapped":true'; then ready=1; break; fi
 kill -0 "$pid" 2>/dev/null || { tail -n 10 "$tmp/node.log" >&2; exit 1; }
 sleep 1
done
[[ "$ready" == 1 ]] || { echo "C-Chain did not bootstrap" >&2; exit 1; }
if [[ "${3:-}" == phase-b ]]; then
  check=("$dir/../evm-policy/native-ledger.mjs" avalanche "$fixture")
else
  check=("$dir/avalanche-transfer.mjs" "$fixture")
fi
env -i PATH="$PATH" HOME="$tmp/home" node "${check[@]}"
