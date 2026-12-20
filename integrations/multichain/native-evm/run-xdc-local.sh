#!/usr/bin/env bash
# Official XDC puppeth XDPoS v2 genesis and native node, disposable chain only.
set -euo pipefail
umask 077
[[ $# == 2 || ($# == 3 && "$3" == phase-b) ]] || { echo "usage: $0 XDC_BIN PUPPETH_BIN"; exit 2; }
bin="$(realpath "$1")"; puppeth="$(realpath "$2")"; dir="$(cd "$(dirname "$0")" && pwd)"
[[ "$(sha256sum "$bin" | cut -d' ' -f1)" =~ ^(f5d0af3b23bac565a7cde255764f22a970ae24622986f0e300fcd3f2431d9161|8fd468da3de62a2e8e2c5ed2b2e35be739a5dc1282daf33f865f2c770c80b883)$ ]]
[[ "$(sha256sum "$puppeth" | cut -d' ' -f1)" =~ ^(9e5a497a9240f9ff05e6cb72b9d313655761f2253aa4f589623e46ba491e03ec|129c9ff834122ee65e5554628cf76f6cbb9af3ed05500724a6239d324a71657f)$ ]]
[[ "$(awk -F: 'NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" == lo ]]
[[ "$(wc -l </proc/net/route)" == 1 ]]
awk '$NF!="lo"{exit 1}' /proc/net/ipv6_route
if [[ -d /sys/class/net ]]; then [[ "$(ls /sys/class/net)" == lo ]]; fi
tmp="$(mktemp -d)"; pid=
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
mkdir "$tmp/home"
cd "$dir/.."
env -i PATH="$PATH" HOME="$tmp/home" node --input-type=module -e 'import {Wallet} from "ethers"; import {writeFileSync} from "node:fs"; const w=Wallet.createRandom(); writeFileSync(process.argv[1],w.privateKey.slice(2),{mode:0o600}); console.log(w.address.slice(2))' "$tmp/key" > "$tmp/address"
a="$(cat "$tmp/address")"
# Configure only genesis. EOF is expected after puppeth writes genesis; never
# select its SSH/deploy menus. No live keys or external peers.
printf '%s\n' 2 3 2 0 0 10 3 0.667 "$a" "$a" "" 900 450 "" "$a" "" 1 "$a" "" 1 "$a" "$a" "" 19880 >"$tmp/input"
if ! env -i HOME="$tmp/home" PATH=/usr/bin:/bin timeout 30 "$puppeth" --network omegaXdc <"$tmp/input" >"$tmp/wizard.log" 2>&1; then
 grep -q 'Configured new genesis block' "$tmp/wizard.log" || { echo "upstream genesis generation failed" >&2; exit 1; }
 grep -q 'Failed to read user input.*EOF' "$tmp/wizard.log" || exit 1
fi
genesis="$tmp/home/.puppeth/omegaXdc"; [[ -s "$genesis" ]]
printf '\n' >"$tmp/password"
env -i HOME="$tmp/home" PATH=/usr/bin:/bin "$bin" version
env -i HOME="$tmp/home" PATH=/usr/bin:/bin "$bin" --datadir "$tmp/data" init "$genesis" >"$tmp/init.log" 2>&1
env -i HOME="$tmp/home" PATH=/usr/bin:/bin "$bin" --datadir "$tmp/data" --password "$tmp/password" account import "$tmp/key" >"$tmp/import.log" 2>&1
env -i HOME="$tmp/home" PATH=/usr/bin:/bin "$bin" --datadir "$tmp/data" --networkid 19880 --http --http-addr 127.0.0.1 --http-port 18547 --http-api eth,net,web3 --ws=false --ipcdisable --nodiscover --maxpeers 0 --bootnodes "" --nat none --port 0 --syncmode full --mine --unlock "0x$a" --miner-etherbase "0x$a" --password "$tmp/password" --miner-gasprice 1 --miner-gaslimit 4700000 >"$tmp/node.log" 2>&1 &
pid=$!
ready=0
for _ in $(seq 1 30); do
 if curl -fsS --max-time 2 -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' http://127.0.0.1:18547 2>/dev/null | grep -Eq '"result":"0x[1-9a-f][0-9a-f]*"'; then ready=1; break; fi
 kill -0 "$pid" 2>/dev/null || break
 sleep 1
done
[[ "$ready" == 1 ]] || { echo "XDC native block production not ready" >&2; tail -n 12 "$tmp/node.log" >&2; exit 1; }
if [[ "${3:-}" == phase-b ]]; then
 if ! env -i PATH="$PATH" HOME="$tmp/home" node "$dir/../evm-policy/native-ledger.mjs" xdc "$tmp/key" "$genesis"; then tail -n 12 "$tmp/node.log" >&2; exit 1; fi
else
 if ! env -i PATH="$PATH" HOME="$tmp/home" node "$dir/xdc-transfer.mjs" "$tmp/key" "$genesis"; then tail -n 12 "$tmp/node.log" >&2; exit 1; fi
fi
grep 'Successfully commit and confirm block from continuous 3 blocks' "$tmp/node.log" | tail -3
