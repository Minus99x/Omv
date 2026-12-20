#!/usr/bin/env bash
# Disposable Phase A fixtures only. Requires exact-tag built source and verified binaries.
set -euo pipefail
[[ $# == 5 || ($# == 6 && "$6" == phase-b) ]] || { echo 'usage: run-arbitrum-paired.sh BUILT_CONTRACT_SOURCE VERIFIED_NITRO VERIFIED_ANVIL VERIFIED_MACHINES NEW_WORK_DIR' >&2; exit 2; }
source=$(realpath "$1"); nitro=$(realpath "$2"); anvil=$(realpath "$3"); machines=$(realpath "$4"); w=$(realpath -m "$5")
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
test "$(awk -F: 'NR>2{gsub(/ /,"",$1);print $1}' /proc/net/dev)" = lo
awk 'NR>1 && $1!="lo"{exit 1}' /proc/net/route
awk 'NF && $NF!="lo"{exit 1}' /proc/net/ipv6_route
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
mkdir -m700 "$w"
"$anvil" --host 127.0.0.1 --port 28560 --chain-id 19885 --hardfork cancun --gas-limit 60000000 --block-time 1 --accounts 1 --silent > "$w/anvil.log" 2>&1 &
l1=$!
trap 'kill "$l1" 2>/dev/null || true; wait "$l1" 2>/dev/null || true' EXIT
# Standard publicly documented Anvil development fixture; not a real key.
export DEPLOYER_PRIVKEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
export OWNER_ADDRESS=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
export SEQUENCER_ADDRESS="$OWNER_ADDRESS"
export PARENT_CHAIN_RPC=http://127.0.0.1:28560 PARENT_CHAIN_ID=19885 CHILD_CHAIN_NAME=omega-arb-local
export CHILD_CHAIN_CONFIG_PATH="$w/chain-config.json" CHILD_CHAIN_INFO="$w/chain-info.json" CHAIN_DEPLOYMENT_INFO="$w/deploy.json"
# exact Nitro OCI machines/latest module root, verified in pinned image.
export WASM_MODULE_ROOT=0xc10cd7ec6acaf1c441a3f6bd0900ad20f15855ba775a96f1939118cbc629dc97
# Values from exact nitro-testnode scripts/config.ts writeL2ChainConfig:
# rollup calldata (not AnyTrust), non-txfiltering testnode ArbOS 40.
python3 - <<'PY'
import json, os
conf=dict(chainId=412346,homesteadBlock=0,daoForkSupport=True,eip150Block=0,eip150Hash='0x'+'00'*32,eip155Block=0,eip158Block=0,byzantiumBlock=0,constantinopleBlock=0,petersburgBlock=0,istanbulBlock=0,muirGlacierBlock=0,berlinBlock=0,londonBlock=0,clique=dict(period=0,epoch=0),arbitrum=dict(EnableArbOS=True,AllowDebugPrecompiles=True,DataAvailabilityCommittee=False,InitialArbOSVersion=40,InitialChainOwner=os.environ['OWNER_ADDRESS'],GenesisBlockNum=0))
with open(os.environ['CHILD_CHAIN_CONFIG_PATH'],'x') as f: json.dump(conf,f)
PY
sleep 2
kill -0 "$l1"
cd "$source"
./node_modules/.bin/hardhat run --no-compile scripts/local-deployment/deployCreatorAndCreateRollup.ts > "$w/deploy.log" 2>&1
node "$here/arbitrum-paired-transfer.mjs" "$nitro" "$w" "$source" "$machines" "${6:-}"
