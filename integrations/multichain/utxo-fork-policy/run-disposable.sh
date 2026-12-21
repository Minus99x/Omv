#!/usr/bin/env bash
# Reduced-policy counterexample only. Never operate on live chains or keys.
set -euo pipefail
umask 077
[[ $# == 2 ]] || { echo "usage: $0 litecoin|dogecoin OFFICIAL_ARCHIVE" >&2; exit 2; }
chain="$1"; archive="$(realpath "$2")"; dir="$(cd "$(dirname "$0")" && pwd)"
case "$chain" in
 litecoin) version=0.21.4; hash=857fc41091f2bae65c3bf0fd4d388fca915fc93a03f16dd2578ac3cc92898390; genesis=530827f38f93b43ed12af0b3ad25a288dc02ed74d6d7857862df51fc56c416f9;;
 dogecoin) version=1.14.9; hash=4f227117b411a7c98622c970986e27bcfc3f547a72bef65e7d9e82989175d4f8; genesis=3d2160a3b5dc4a9d62e7e66a295f70313ac808440ef7400d6c0772171ce973a5;;
 *) exit 2;;
esac
[[ "$(sha256sum "$archive" | cut -d' ' -f1)" == "$hash" ]] || { echo "archive hash mismatch" >&2; exit 2; }
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home" "$tmp/data"
tar xzf "$archive" -C "$tmp"
bin="$tmp/$chain-$version/bin"; cli="$bin/$chain-cli"; daemon="$bin/${chain}d"
env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$daemon" -regtest -datadir="$tmp/data" -server -listen=0 -connect=0 -dnsseed=0 -discover=0 -upnp=0 -rpcbind=127.0.0.1 -txindex=1 -fallbackfee=0.01 -printtoconsole >"$tmp/node.log" 2>&1 &
pid=$!
for _ in $(seq 1 40); do
 if env -i PATH="/usr/bin:/bin" HOME="$tmp/home" "$cli" -regtest -datadir="$tmp/data" getblockchaininfo >/dev/null 2>&1; then break; fi
 if ! kill -0 "$pid" 2>/dev/null; then tail -n 15 "$tmp/node.log"; exit 1; fi
 sleep 1
done
env -i PATH="$PATH" HOME="$tmp/home" node "$dir/ledger.mjs" "$chain" "$cli" "$tmp/data" "$genesis" "$hash"
