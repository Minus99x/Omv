#!/usr/bin/env bash
# Run only in a loopback-only disposable environment. No external network or user wallet.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 GET_H_ALLTOOLS_ARCHIVE" >&2; exit 2; }
archive="$(realpath "$1")"; dir="$(cd "$(dirname "$0")" && pwd)"
hash=b01d53b69edb258b2a59c7558724fd0360d44348a22779b3acb012056156965b
[[ "$(sha256sum "$archive" | cut -d' ' -f1)" == "$hash" ]]
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home" "$tmp/data"
tar xzf "$archive" -C "$tmp"
geth="$tmp/geth-alltools-linux-amd64-1.16.5-737ffd1b/geth"
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$geth" version
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$geth" --dev --dev.period 1 --datadir "$tmp/data" --http --http.addr 127.0.0.1 --http.port 18545 --http.api eth,net,web3 --ipcdisable --nodiscover --maxpeers 0 --port 0 --authrpc.port 0 >"$tmp/geth.log" 2>&1 &
pid=$!
for _ in $(seq 1 30); do
 if curl -fsS --max-time 2 -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' http://127.0.0.1:18545 | grep -q '"result":"0x539"'; then break; fi
 kill -0 "$pid" 2>/dev/null || { tail -n 10 "$tmp/geth.log"; exit 1; }
 sleep 1
done
env -i PATH="$PATH" HOME="$tmp/home" node "$dir/ethereum-transfer.mjs"
