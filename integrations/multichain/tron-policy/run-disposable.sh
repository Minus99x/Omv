#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 1 || ($# == 2 && ("$2" == proof || "$2" == status || "$2" == status-ows || "$2" == phase-b-gaps)) ]] || { echo "usage: $0 VERIFIED_RELEASE_DIRECTORY [proof|status|status-ows|phase-b-gaps]" >&2; exit 2; }
test_file=local-ledger.mjs
if [[ "${2:-}" == proof ]];then test_file=proof-ledger.mjs;fi
if [[ "${2:-}" == status || "${2:-}" == status-ows ]];then test_file=status-ledger.mjs;fi
if [[ "${2:-}" == phase-b-gaps ]];then test_file=phase-b-gaps.mjs;fi
release="$(realpath "$1")";here="$(cd "$(dirname "$0")" && pwd)"
(cd "$release"; sha256sum -c <<'SUM'
709423e8d14ccba391daeef7aa78bb5f41a1b69559cc867346beacbd6aae39c9  FullNode-x64.jar
d0f2092759c99c3e983cf3dce38f75eb32377bf4cfc904cf34c2a6f8b04356b8  tron-soljson.cjs
b3e38dc60261a548fe83d297bf6faf7880f1b84f7d48e5741f3c6f3c3021cd4d  jre8.tar.gz
SUM
)
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]];then [[ "$(ls /sys/class/net)" == lo ]];fi
for port in 8090 8091 18889;do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null;then exit 2;fi;done
tmp="$(mktemp -d)";pid=
cleanup(){ if [[ -n "$pid" ]];then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true;fi;rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home" "$tmp/java"
tar -xzf "$release/jre8.tar.gz" -C "$tmp/java" --strip-components=1
clean=(env -i PATH="$PATH" HOME="$tmp/home" NO_PROXY=127.0.0.1,localhost)
"${clean[@]}" node "$here/genesis.mjs" "$tmp"
(cd "$tmp";exec "${clean[@]}" "$tmp/java/bin/java" -Xmx2g -XX:ActiveProcessorCount=4 -jar "$release/FullNode-x64.jar" -c "$tmp/config.conf" -w --output-directory "$tmp/ledger") >"$tmp/node.log" 2>&1 &
pid=$!
for i in {1..90};do
 kill -0 "$pid" || { tail -35 "$tmp/node.log" | sed -E 's/[0-9a-fA-F]{64}/[redacted]/g';exit 1; }
 if curl --noproxy '*' -fsS -X POST -H 'content-type:application/json' -d '{}' http://127.0.0.1:8090/wallet/getnowblock 2>/dev/null | node -e 'let b="";process.stdin.on("data",x=>b+=x);process.stdin.on("end",()=>{try{if(JSON.parse(b).block_header.raw_data.number>=2)process.exit(0)}catch{}process.exit(1)})';then
  "${clean[@]}" node "$here/$test_file" "$tmp/accounts.json" "$release/tron-soljson.cjs" "${2:-}";exit
 fi
 sleep 1
done
tail -40 "$tmp/node.log" | sed -E 's/[0-9a-fA-F]{64}/[redacted]/g';exit 1
