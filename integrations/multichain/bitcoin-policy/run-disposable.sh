#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo 'usage: run-disposable.sh VERIFIED_BITCOIN_ARCHIVE' >&2;exit 2; }
archive="$(realpath "$1")";here="$(cd "$(dirname "$0")" && pwd)"
echo "7fe294b02b25b51acb8e8e0a0eb5af6bbafa7cd0c5b0e5fcbb61263104a82fbc  $archive" | sha256sum -c -
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]];then [[ "$(ls /sys/class/net)" == lo ]];fi
if (echo >/dev/tcp/127.0.0.1/18443) 2>/dev/null;then exit 2;fi
tmp="$(mktemp -d)";trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/home"
tar -xzf "$archive" -C "$tmp"
env -i PATH="$tmp/bitcoin-28.0/bin:$PATH" HOME="$tmp/home" OMEGA_BTC_DETACHED="${OMEGA_BTC_DETACHED:-0}" python "$here/regtest-recovery.py"
