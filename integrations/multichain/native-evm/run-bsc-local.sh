#!/usr/bin/env bash
# Native Parlia BSC official upstream local truffle genesis. Disposable only.
set -euo pipefail
umask 077
[[ $# == 4 || ($# == 5 && "$5" == phase-b) ]] || { echo "usage: $0 BSC_GET_H GENESIS_JSON VALIDATOR_FIXTURE FUNDER_FIXTURE [phase-b]" >&2; exit 2; }
bin="$(realpath "$1")"; genesis="$(realpath "$2")"; validator="$(realpath "$3")"; funder="$(realpath "$4")"; dir="$(cd "$(dirname "$0")" && pwd)"
verify(){ [[ "$(sha256sum "$1" | cut -d' ' -f1)" == "$2" ]]; }
verify "$bin" d00197e25c924fe4f5a472e36b4e903d98c9fc427624f248de66c683abbd6195
verify "$genesis" b1c12045497e2b183cfc99f2c0cfa3395834503ef9d0336f3be7e56f651ec096
verify "$validator" 14a4ab34776aa33195327fd9872c371b146b682a55e3db4e92c8d997b8291a0f
verify "$funder" 13f34e0902be658622eaad6bb7f3a7c53b33ebbec37b2dcba5eb56ea47028d6f
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir -p "$tmp/home" "$tmp/data/keystore"
cp "$validator" "$tmp/data/keystore/validator.json"
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$bin" version
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$bin" --datadir "$tmp/data" init "$genesis" >"$tmp/init.log" 2>&1
# The sole unlocked account is the upstream public fixture validator, not a
# user key. Only loopback, no personal/admin namespaces, no connected peers.
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$bin" --datadir "$tmp/data" --networkid 714 --http --http.addr 127.0.0.1 --http.port 18546 --http.api eth,net,web3 --ipcdisable --nodiscover --maxpeers 0 --netrestrict 127.0.0.0/8 --port 0 --syncmode full --mine --unlock 0x03735c2ED70a56CD221e0024eB4bF90243C9d6E9 --miner.etherbase 0x03735c2ED70a56CD221e0024eB4bF90243C9d6E9 --password /dev/null --allow-insecure-unlock >"$tmp/node.log" 2>&1 &
pid=$!
ready=0
for _ in $(seq 1 30); do
 if curl -fsS --max-time 2 -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' http://127.0.0.1:18546 2>/dev/null | grep -q '"result":"0x2ca"'; then ready=1; break; fi
 kill -0 "$pid" 2>/dev/null || { tail -n 12 "$tmp/node.log" >&2; exit 1; }
 sleep 1
done
[[ "$ready" == 1 ]] || { echo "BSC RPC not ready" >&2; tail -n 12 "$tmp/node.log" >&2; exit 1; }
if [[ "${5:-}" == phase-b ]]; then
  check=("$dir/../evm-policy/native-ledger.mjs" bsc "$funder")
else
  check=("$dir/bsc-transfer.mjs" "$funder")
fi
if ! env -i PATH="$PATH" HOME="$tmp/home" node "${check[@]}"; then tail -n 12 "$tmp/node.log" >&2; exit 1; fi
