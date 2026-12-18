#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 VERIFIED_RELEASE_DIRECTORY" >&2; exit 2; }
release="$(realpath "$1")"; here="$(cd "$(dirname "$0")" && pwd)"
(cd "$release"; sha256sum -c <<'SUM'
5a37c2fd8f5183a1ce450dd972622d1eefe0d2424c86e2cfc42a84f5c7751df8  polkadot
66f7e93a9556e2c97c00fa8aedbbba3baa50a9027024d3059b693b03821170d4  polkadot-prepare-worker
c13404c56157f68a1c544dfe556e0e92affb597ab664237df41f590d57cd507c  polkadot-execute-worker
SUM
)
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
for port in 9944 30334; do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then exit 2; fi; done
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home"
clean=(env -i PATH="$PATH" HOME="$tmp/home" NO_PROXY=127.0.0.1,localhost)
"${clean[@]}" "$release/polkadot" --dev --no-telemetry --no-mdns --no-prometheus --no-hardware-benchmarks --listen-addr /ip4/127.0.0.1/tcp/30334 --rpc-port 9944 --base-path "$tmp/ledger" >"$tmp/node.log" 2>&1 &
pid=$!
for i in {1..90}; do
  kill -0 "$pid" || { tail -40 "$tmp/node.log"; exit 1; }
  if curl --noproxy '*' -fsS -H 'content-type:application/json' -d '{"jsonrpc":"2.0","id":1,"method":"chain_getHeader","params":[]}' http://127.0.0.1:9944 >/dev/null 2>&1; then
    "${clean[@]}" node "$here/local-quorum.mjs"; exit
  fi
  sleep 1
done
tail -40 "$tmp/node.log"; exit 1
