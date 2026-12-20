#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 2 ]] || { echo "usage: $0 VERIFIED_PACKAGE_DIRECTORY COMPILED_WASM" >&2; exit 2; }
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
for port in 11625 11626 11825 11826 11828 1570 8003; do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then exit 2; fi; done
dir="$(cd "$(dirname "$0")" && pwd)"; pkg="$(realpath "$1")"; wasm="$(realpath "$2")"
[[ "$(sha256sum "$wasm" | cut -d' ' -f1)" == 9ce961c37cfd69681efd1ef64e758abf8a5567e1335de60564baee2ca60b4359 ]]
d=$(mktemp -d); pids=(); root=
cleanup(){ if (( ${#pids[@]} )); then kill "${pids[@]}" 2>/dev/null || true; wait || true; fi; rm -rf "$d"; [[ -z "$root" ]] || rm -rf "$root"; }
trap cleanup EXIT
bash "$dir/core-runtime.sh" "$pkg" > "$d/runtime.log" 2>&1
cat "$d/runtime.log"
root=$(sed -n 's/^STELLAR_CORE_RUNTIME=//p' "$d/runtime.log"); [[ "$root" == "$pkg"/core-runtime.* && -d "$root" ]]
mkdir -p "$d/archive" "$d/buckets" "$d/captive" "$d/home"
export LD_LIBRARY_PATH="$root/usr/lib/x86_64-linux-gnu" HOME="$d/home" NO_PROXY=127.0.0.1,localhost
core="$root/usr/bin/stellar-core"; rpc="$root/usr/bin/stellar-rpc"
# Minimal private-network configuration based on the official local quickstart:
# https://github.com/stellar/quickstart/tree/7d97eb9c6312bb276d2b61bc3aebb820ae664e72/local
cd "$dir/.."
node --input-type=module - "$d" <<'NODE'
import {Keypair,Networks} from '@stellar/stellar-sdk';
import {writeFileSync} from 'node:fs';
const d=process.argv[2],key=Keypair.random();
writeFileSync(d+'/core.cfg',`HTTP_PORT=11626
PUBLIC_HTTP_PORT=false
PEER_PORT=11625
ARTIFICIALLY_ACCELERATE_TIME_FOR_TESTING=true
NETWORK_PASSPHRASE="${Networks.STANDALONE}"
NODE_SEED="${key.secret()} self"
NODE_IS_VALIDATOR=true
DATABASE="sqlite3://${d}/core.db"
BUCKET_DIR_PATH="${d}/buckets"
FAILURE_SAFETY=0
UNSAFE_QUORUM=true
[QUORUM_SET]
THRESHOLD_PERCENT=100
VALIDATORS=["$self"]
[HISTORY.local]
get="cp ${d}/archive/{0} {1}"
put="cp {0} ${d}/archive/{1}"
mkdir="mkdir -p ${d}/archive/{0}"
`,{mode:0o600});
writeFileSync(d+'/captive.cfg',`NETWORK_PASSPHRASE="${Networks.STANDALONE}"
ARTIFICIALLY_ACCELERATE_TIME_FOR_TESTING=true
UNSAFE_QUORUM=true
FAILURE_SAFETY=0
PEER_PORT=11825
[[VALIDATORS]]
NAME="local_core"
HOME_DOMAIN="core.local"
PUBLIC_KEY="${key.publicKey()}"
ADDRESS="127.0.0.1:11625"
QUALITY="MEDIUM"
HISTORY="curl -sf http://127.0.0.1:1570/{0} -o {1}"
`);
NODE
cd "$d"
"$core" new-db --conf "$d/core.cfg" > "$d/init.log" 2>&1
"$core" new-hist local --conf "$d/core.cfg" >> "$d/init.log" 2>&1
env -i PATH="$PATH" HOME="$HOME" LD_LIBRARY_PATH="$LD_LIBRARY_PATH" "$core" run --conf "$d/core.cfg" > "$d/core.log" 2>&1 & pids+=($!)
env -i PATH="$PATH" HOME="$HOME" python -m http.server 1570 --bind 127.0.0.1 --directory "$d/archive" > "$d/archive.log" 2>&1 & pids+=($!)
for i in $(seq 1 30); do curl --noproxy '*' -fsS 'http://127.0.0.1:11626/info' > "$d/info.json" && break || sleep 1; done
curl --noproxy '*' -fsS 'http://127.0.0.1:11626/upgrades?mode=set&upgradetime=1970-01-01T00:00:00Z&protocolversion=23'
env -i PATH="$PATH" HOME="$HOME" LD_LIBRARY_PATH="$LD_LIBRARY_PATH" NO_PROXY="$NO_PROXY" "$rpc" --network-passphrase 'Standalone Network ; February 2017' --endpoint 127.0.0.1:8003 --stellar-core-url http://127.0.0.1:11626 --stellar-core-binary-path "$core" --captive-core-config-path "$d/captive.cfg" --captive-core-storage-path "$d/captive" --history-archive-urls http://127.0.0.1:1570 --db-path "$d/rpc.sqlite" --checkpoint-frequency 8 --stellar-captive-core-http-port 11826 --stellar-captive-core-http-query-port 11828 --ingestion-timeout 3m > "$d/rpc.log" 2>&1 & pids+=($!)
for i in $(seq 1 180); do
 reply=$(curl --noproxy '*' -fsS -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8003 2>/dev/null || true)
 if [[ "$reply" == *'"status":"healthy"'* ]]; then echo "$reply"; touch "$d/ready"; break; fi
 sleep 1
done
if [[ ! -f "$d/ready" ]]; then tail -n 30 "$d/core.log" "$d/rpc.log"; exit 1; fi
env -i PATH="$PATH" HOME="$HOME" LD_LIBRARY_PATH="$LD_LIBRARY_PATH" NO_PROXY="$NO_PROXY" node "$dir/local-protocol-config.mjs" "$core" "$pkg/stellar-xdr" "$pkg/enable.json" "$pkg/p23-testnet.json"
if ! env -i PATH="$PATH" HOME="$HOME" NO_PROXY="$NO_PROXY" node "$dir/validator-check.mjs" "$wasm"; then tail -n 20 "$d/core.log" "$d/rpc.log"; exit 1; fi
