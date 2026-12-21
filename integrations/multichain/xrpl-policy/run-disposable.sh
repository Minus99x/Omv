#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 1 || ($# == 2 && ("$2" == ows || "$2" == escrow)) ]] || { echo 'usage: run-disposable.sh VERIFIED_RIPPLED_DEB [ows|escrow]' >&2;exit 2; }
deb="$(realpath "$1")";here="$(cd "$(dirname "$0")" && pwd)"
echo "2d7bcca6c8148c395d827681870a5e033521719c2d2c34b64d2cf923af3aa07c  $deb" | sha256sum -c -
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]];then [[ "$(ls /sys/class/net)" == lo ]];fi
for port in 5005 6006;do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null;then exit 2;fi;done
tmp="$(mktemp -d)";pid=
cleanup(){ if [[ -n "$pid" ]];then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true;fi;rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home" "$tmp/package" "$tmp/db"
dpkg-deb -x "$deb" "$tmp/package"
bin="$tmp/package/opt/ripple/bin/rippled"
"$bin" --version | grep -Fx 'rippled version 3.1.3'
cat >"$tmp/rippled.cfg" <<CONF
[server]
port_rpc_admin_local
port_ws_admin_local
[port_rpc_admin_local]
port = 5005
ip = 127.0.0.1
admin = 127.0.0.1
protocol = http
[port_ws_admin_local]
port = 6006
ip = 127.0.0.1
admin = 127.0.0.1
protocol = ws
[node_db]
type=NuDB
path=$tmp/db/nudb
[database_path]
$tmp/db
[debug_logfile]
$tmp/debug.log
[network_id]
0
CONF
clean=(env -i PATH="$PATH" HOME="$tmp/home" NO_PROXY=127.0.0.1,localhost)
"${clean[@]}" "$bin" --standalone --start --conf "$tmp/rippled.cfg" >"$tmp/node.log" 2>&1 & pid=$!
for i in {1..50};do
 kill -0 "$pid" || { tail -35 "$tmp/node.log";exit 1; }
 if curl --noproxy '*' -fsS -H 'content-type:application/json' -d '{"method":"server_info","params":[{}]}' http://127.0.0.1:5005 >/dev/null 2>&1;then
  if [[ "${2:-}" == escrow ]]; then
   "${clean[@]}" node "$here/escrow-ledger.mjs"
  else
   "${clean[@]}" node "$here/local-ledger.mjs" "${2:-}"
  fi
  exit
 fi
 sleep 1
done
tail -35 "$tmp/node.log";exit 1
