#!/usr/bin/env bash
# Native Core validator plus RPC, no public network, no novel policy.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 VERIFIED_PACKAGE_DIRECTORY" >&2; exit 2; }
pkg="$(realpath "$1")"; dir="$(cd "$(dirname "$0")" && pwd)"
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
d="$(mktemp -d)"; pids=()
cleanup(){ if (( ${#pids[@]} )); then kill "${pids[@]}" 2>/dev/null || true; wait || true; fi; rm -rf "$d"; }
trap cleanup EXIT
(cd "$pkg"; sha256sum -c <<'SUM'
90357f663df3b79ac267de4b3070b78a8cc9c2b60083e0dba241f464dca98ef7  core.deb
66fa27758067b6517dc684a0dc8ce05ccff63027866d2e3fe144ced962c1d7ed  rpc.deb
57296cd604d7951b503b25648c0776d8282d646b850b7a6439fecfadbc76e598  utils.deb
02caf4050500bee68288172433d639986ae9ec609a30fc1cf53e0e25eea0dcdf  libc++1-19.deb
586dfba17aa2d5722d1b60b4beafa987b02441905cbb1bc1a3548651062854e8  libc++abi1-19.deb
8473b38395b7e2d754146750a9ad71a699bb09e1f958f06a7e6804eda37f45c6  libunwind-19.deb
SUM
)
mkdir "$d/runtime" "$d/home" "$d/archive" "$d/buckets" "$d/captive"
for p in core rpc utils libc++1-19 libc++abi1-19 libunwind-19; do dpkg-deb -x "$pkg/$p.deb" "$d/runtime"; done
for p in stellar-core stellar-rpc stellar-core-utils libc++1-19 libc++abi1-19 libunwind-19; do [[ -r "$d/runtime/usr/share/doc/$p/copyright" ]]; done
core="$d/runtime/usr/bin/stellar-core"; rpc="$d/runtime/usr/bin/stellar-rpc"; lib="$d/runtime/usr/lib/x86_64-linux-gnu"
env -i PATH="$PATH" HOME="$d/home" LD_LIBRARY_PATH="$lib" "$core" version
env -i PATH="$PATH" HOME="$d/home" "$rpc" version
# Derived from official Stellar local quickstart config, single disposable validator.
(cd "$dir/.."; env -i PATH="$PATH" HOME="$d/home" node --input-type=module - "$d" <<'NODE'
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
)
cd "$d"
env -i PATH="$PATH" HOME="$d/home" LD_LIBRARY_PATH="$lib" "$core" new-db --conf "$d/core.cfg" >"$d/init.log" 2>&1
env -i PATH="$PATH" HOME="$d/home" LD_LIBRARY_PATH="$lib" "$core" new-hist local --conf "$d/core.cfg" >>"$d/init.log" 2>&1
env -i PATH="$PATH" HOME="$d/home" LD_LIBRARY_PATH="$lib" "$core" run --conf "$d/core.cfg" >"$d/core.log" 2>&1 & pids+=($!)
env -i PATH="$PATH" HOME="$d/home" python -m http.server 1570 --bind 127.0.0.1 --directory "$d/archive" >"$d/archive.log" 2>&1 & pids+=($!)
ready=0
for i in $(seq 1 30); do if curl --noproxy '*' -fsS http://127.0.0.1:11626/info >"$d/info.json" 2>/dev/null; then ready=1; break; fi; kill -0 "${pids[0]}" || break; sleep 1; done
[[ "$ready" == 1 ]] || { grep -Ei 'error|fatal|exception' "$d/core.log" | tail -5 >&2; exit 1; }
curl --noproxy '*' -fsS 'http://127.0.0.1:11626/upgrades?mode=set&upgradetime=1970-01-01T00:00:00Z&protocolversion=23'
env -i PATH="$PATH" HOME="$d/home" LD_LIBRARY_PATH="$lib" NO_PROXY=127.0.0.1,localhost "$rpc" --network-passphrase 'Standalone Network ; February 2017' --endpoint 127.0.0.1:18003 --stellar-core-url http://127.0.0.1:11626 --stellar-core-binary-path "$core" --captive-core-config-path "$d/captive.cfg" --captive-core-storage-path "$d/captive" --history-archive-urls http://127.0.0.1:1570 --db-path "$d/rpc.sqlite" --checkpoint-frequency 8 --stellar-captive-core-http-port 11826 --stellar-captive-core-http-query-port 11828 --ingestion-timeout 2m >"$d/rpc.log" 2>&1 & pids+=($!)
ready=0
for i in $(seq 1 120); do
 reply=$(curl --noproxy '*' -fsS -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:18003 2>/dev/null || true)
 if [[ "$reply" == *'"status":"healthy"'* ]]; then echo "$reply"; ready=1; break; fi
 kill -0 "${pids[2]}" || break
 sleep 1
done
[[ "$ready" == 1 ]] || { grep -Ei 'error|fatal|exception|panic' "$d/core.log" "$d/rpc.log" | tail -10 >&2; exit 1; }
env -i PATH="$PATH" HOME="$d/home" NO_PROXY=127.0.0.1,localhost node "$dir/transfer.mjs"
