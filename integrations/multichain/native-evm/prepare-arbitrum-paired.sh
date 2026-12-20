#!/usr/bin/env bash
# Phase A only; stage pinned complete source archives without launching a chain.
set -euo pipefail
[[ $# == 3 ]] || { echo 'usage: prepare-arbitrum-paired.sh ARCHIVES_DIRECTORY VERIFIED_FORGE NEW_BUILD_DIRECTORY' >&2; exit 2; }
archives=$(realpath "$1"); forge=$(realpath "$2"); out=$(realpath -m "$3")
mkdir -m700 "$out"
(cd "$archives"; sha256sum -c <<'HASHES'
5a8f74307fd15c6f82f951f4476a57e170e127af61978036c4d48d1b5d32670a  nitro-contracts.tar.gz
c3ed5f9b7fa1d8919c915fba98690598d182fce31e507730d2db25ea5fc13f33  nitro-testnode.tar.gz
b6a00c72abb2a9083378844b52829d49ba04ac09ed6bb1f2eb2d8bac7af3da1d  arb-forge-std.tar.gz
3359013880a2ed997c229e33842514f77dbf860a1f557d960ffb9ad00305ab57  arb-precompiles.tar.gz
HASHES
)
mkdir -p "$out/nitro-contracts" "$out/nitro-testnode"
tar -xzf "$archives/nitro-contracts.tar.gz" --strip-components=1 -C "$out/nitro-contracts"
tar -xzf "$archives/nitro-testnode.tar.gz" --strip-components=1 -C "$out/nitro-testnode"
cd "$out/nitro-contracts"
mkdir -p lib/forge-std src/precompiles
tar -xzf "$archives/arb-forge-std.tar.gz" --strip-components=1 -C lib/forge-std
tar -xzf "$archives/arb-precompiles.tar.gz" --strip-components=1 -C src/precompiles
echo '1dd529e8e28909e23c789b300e68e2d290277c27767ff8477e8c7b16d1f26d02  yarn.lock' | sha256sum -c
corepack yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive
./node_modules/.bin/patch-package
./node_modules/.bin/hardhat compile
FOUNDRY_PROFILE=yul "$forge" build
# Official Hardhat version-list SHA256 for native Solidity v0.8.17.
echo "99f2070b776e9714f1f76c43c229cf99b8978a92938ee8d2364c6de11c1a03d4  ${XDG_CACHE_HOME:-$HOME/.cache}/hardhat-nodejs/compilers-v2/linux-amd64/solc-linux-amd64-v0.8.17+commit.8df45f5f" | sha256sum -c
echo "99f2070b776e9714f1f76c43c229cf99b8978a92938ee8d2364c6de11c1a03d4  ${XDG_DATA_HOME:-$HOME/.local/share}/svm/0.8.17/solc-0.8.17" | sha256sum -c
# Upstream local-deployment entrypoint imports this configuration module even
# though child-chain parameters are supplied separately through the environment.
cp scripts/config.example.ts scripts/config.ts
