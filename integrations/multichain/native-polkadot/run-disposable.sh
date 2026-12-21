#!/usr/bin/env bash
# Official relay WASM preset; no Rococo substitution or live network.
set -euo pipefail
umask 077
[[ $# == 3 || ($# == 4 && "$4" == proxy-policy) ]] || { echo "usage: $0 VERIFIED_RELEASE_DIRECTORY CHAIN_SPEC_BUILDER POLKADOT_RUNTIME_WASM [proxy-policy]" >&2; exit 2; }
release="$(realpath "$1")"; builder="$(realpath "$2")"; runtime="$(realpath "$3")"; here="$(cd "$(dirname "$0")" && pwd)"
(cd "$release"; sha256sum -c <<'SUM'
5a37c2fd8f5183a1ce450dd972622d1eefe0d2424c86e2cfc42a84f5c7751df8  polkadot
66f7e93a9556e2c97c00fa8aedbbba3baa50a9027024d3059b693b03821170d4  polkadot-prepare-worker
c13404c56157f68a1c544dfe556e0e92affb597ab664237df41f590d57cd507c  polkadot-execute-worker
SUM
)
[[ "$(sha256sum "$builder" | cut -d' ' -f1)" == 75437af445d34a6e0193013816f73dbeac3c4dc9c363a0272bc971f7e66df302 ]]
[[ "$(sha256sum "$runtime" | cut -d' ' -f1)" == b8b17f8acd1dbd26658ed723f6bc61beedac5bbb88d2ee58199787a8c862b8a5 ]]
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
for port in 9945 30335; do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then exit 2; fi; done
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home"
clean=(env -i PATH="$PATH" HOME="$tmp/home" NO_PROXY=127.0.0.1,localhost)
"${clean[@]}" "$release/polkadot" --version
"${clean[@]}" "$builder" -c "$tmp/omega-polkadot-local.json" create --chain-name OmegaPolkadotLocal --chain-id omega-polkadot-local -t development --runtime "$runtime" --properties tokenSymbol=DOT,tokenDecimals=10,ss58Format=0 --raw-storage --verify named-preset development
"${clean[@]}" "$release/polkadot" key generate-node-key --file "$tmp/node.key" >/dev/null 2>&1
"${clean[@]}" "$release/polkadot" --chain "$tmp/omega-polkadot-local.json" --alice --validator --force-authoring --node-key-file "$tmp/node.key" --no-telemetry --no-mdns --no-prometheus --no-hardware-benchmarks --listen-addr /ip4/127.0.0.1/tcp/30335 --rpc-port 9945 --base-path "$tmp/ledger" >"$tmp/node.log" 2>&1 &
pid=$!
for _ in $(seq 1 90); do
  kill -0 "$pid" || { tail -25 "$tmp/node.log" >&2; exit 1; }
  if curl --noproxy '*' -fsS -H 'content-type:application/json' -d '{"jsonrpc":"2.0","id":1,"method":"chain_getHeader","params":[]}' http://127.0.0.1:9945 | grep -Eq '"number":"0x[1-9a-f][0-9a-f]*"'; then
    test_file=transfer.mjs
    if [[ "${4:-}" == proxy-policy ]]; then test_file=proxy-policy.mjs; fi
    if ! "${clean[@]}" node "$here/$test_file"; then tail -25 "$tmp/node.log" >&2; exit 1; fi
    exit 0
  fi
  sleep 1
done
tail -25 "$tmp/node.log" >&2; exit 1
