#!/usr/bin/env bash
# Run only on a disposable local machine; never connect an existing wallet.
set -euo pipefail
umask 077
# The CLI enables telemetry by default. Require actual network isolation,
# not just a localhost REST bind, before invoking any CLI command.
# /proc/net/dev is a kernel network-namespace view, also available in
# minimized containers without sysfs. Reject both extra interfaces and routes.
interfaces=$(awk 'NR>2 {sub(/:.*/, "", $1); print $1}' /proc/net/dev)
[[ "$interfaces" == lo ]] && ! awk 'NR>1 && $1!="lo"{found=1} END{exit !found}' /proc/net/route &&
  ! awk '$NF!="lo"{found=1} END{exit !found}' /proc/net/ipv6_route ||
  { echo 'Run inside a network-disabled container with loopback only' >&2; exit 1; }
if [[ -d /sys/class/net ]]; then
  [[ "$(ls -1 /sys/class/net)" == lo ]] || { echo 'Non-loopback interface' >&2; exit 1; }
fi
export APTOS_DISABLE_TELEMETRY=1
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
export NO_PROXY=127.0.0.1,localhost
here=$(cd "$(dirname "$0")" && pwd)
case "${3:-}" in "") test_file=local-policy.mjs;; phase-b-gaps) test_file=phase-b-gaps.mjs;; *) exit 2;; esac
cli_archive=$(realpath "${1:?Supply official aptos-cli-v7.8.1 Linux x86_64 zip}")
framework_archive=$(realpath "${2:?Supply official aptos-cli-v7.8.1 source tar.gz}")
printf '%s  %s\n' 0aeb90d54bb5df0d458c609323463bc1d5db6dae5e83ae64f6fe86dc14e1fda4 "$cli_archive" | sha256sum -c -
printf '%s  %s\n' 42d94e3e40654a1bb43399f75ea5c9a5f99d4b920b5fae20a46d085b548c4916 "$framework_archive" | sha256sum -c -
tmp=$(mktemp -d)
pid=
mkdir "$tmp/home"
# Child processes receive no ambient credentials or proxy configuration.
clean=(env -i PATH="$PATH" HOME="$tmp/home" APTOS_DISABLE_TELEMETRY=1 NO_PROXY=127.0.0.1,localhost)
trap 'if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
unzip -q "$cli_archive" aptos -d "$tmp"
mkdir -p "$tmp/framework" "$tmp/policy/sources"
tar -xzf "$framework_archive" -C "$tmp/framework" --strip-components=2 --wildcards '*/aptos-move/framework/*'
cp "$here/Move.toml" "$tmp/policy/"
cp "$here"/sources/*.move "$tmp/policy/sources/"
sed -i '/^git = /,$d' "$tmp/policy/Move.toml"
printf 'local = "%s/framework/framework/aptos-framework"\n' "$tmp" >> "$tmp/policy/Move.toml"
# Refuse an existing local endpoint before starting disposable state.
for port in 8070 8080 8081; do
  if curl --max-time 1 -s "http://127.0.0.1:$port/" >/dev/null 2>&1; then
    echo "Local port $port already in use; refusing to target an existing node" >&2; exit 1
  fi
done
"${clean[@]}" "$tmp/aptos" node run-localnet --test-dir "$tmp/node" --no-txn-stream --bind-to 127.0.0.1 --assume-yes >"$tmp/node.log" 2>&1 &
pid=$!
for i in {1..90}; do
  kill -0 "$pid" || { tail -40 "$tmp/node.log"; exit 1; }
  if curl -fsS http://127.0.0.1:8070/ >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8080/v1 >/dev/null 2>&1; then
    "${clean[@]}" node "$here/$test_file" "$tmp/aptos" "$tmp/policy"
    exit
  fi
  sleep 1
done
tail -30 "$tmp/node.log"; echo 'Local node readiness timeout' >&2; exit 1
