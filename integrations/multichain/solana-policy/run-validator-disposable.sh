#!/usr/bin/env bash
set -euo pipefail
[[ $# == 2 || ( $# == 3 && "$3" == --ows ) ]] || { echo "usage: $0 VERIFIED_AGAVE_ARCHIVE COMPILED_ELF [--ows]" >&2; exit 2; }
archive="$(realpath "$1")"; elf="$(realpath "$2")"; dir="$(cd "$(dirname "$0")" && pwd)"
[[ "$(sha256sum "$archive" | cut -d' ' -f1)" == c43539ebdf6942472e8b87635d6ea55f428a51e3d0219f7b6f720fc6b19fade0 ]] || exit 2
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]] || exit 2
[[ "$(wc -l </proc/net/route)" == 1 ]] || exit 2
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]] || exit 2; fi
for port in 8899 8900 9900; do if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then exit 2; fi; done
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; };trap cleanup EXIT
mkdir -p "$tmp/home"; tar -xjf "$archive" -C "$tmp"
bin="$tmp/solana-release/bin"; program=Av46UMxYwkZQjBAorWZXDKbU1YhfpxW3FrWKKkALn4ub
env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp/home" SOLANA_METRICS_CONFIG='' "$bin/solana-keygen" new --no-bip39-passphrase --silent -o "$tmp/mint.json" >/dev/null
mint="$(env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp/home" "$bin/solana-keygen" pubkey "$tmp/mint.json")"
env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp/home" SOLANA_METRICS_CONFIG='' RUST_LOG='warn' "$bin/solana-test-validator" --url http://127.0.0.1:8899 --bind-address 127.0.0.1 --ledger "$tmp/ledger" --rpc-port 8899 --faucet-port 9900 --mint "$mint" --upgradeable-program "$program" "$elf" "$mint" --quiet >"$tmp/validator.log" 2>&1 &
pid=$!
# Agave's --bpf-program/--upgradeable-program ... none actually initializes
# Some(default pubkey), not None. Use the upstream CLI to remove the real
# disposable upgrade authority on-chain, then review the exact ProgramData.
for n in $(seq 1 80); do
  if env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp/home" "$bin/solana" --url http://127.0.0.1:8899 --keypair "$tmp/mint.json" cluster-version >/dev/null 2>&1; then break; fi
  sleep 1
done
env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp/home" "$bin/solana" --url http://127.0.0.1:8899 --keypair "$tmp/mint.json" program set-upgrade-authority "$program" --final
if ! env -i PATH="$PATH" HOME="$tmp/home" NO_PROXY=127.0.0.1 node "$dir/validator-check.mjs" "$program" "$elf" "${@:3}"; then tail -50 "$tmp/validator.log" >&2; find "$tmp/ledger" -name 'validator*.log' -exec tail -50 {} \; >&2; exit 1; fi
