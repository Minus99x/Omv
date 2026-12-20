#!/usr/bin/env bash
# Acquisition only. Exact complete official source and compiler packages.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 NEW_PRIVATE_DIR" >&2; exit 2; }
script="$(realpath "$(dirname "$0")")"
mkdir "$1"; root="$(realpath "$1")"; cd "$root"
fetch() {
 local repo="$1" commit="$2" sha="$3" archive="$4" dest="$5"
 curl --fail --location --max-time 180 "https://codeload.github.com/$repo/tar.gz/$commit" -o "$archive"
 printf '%s  %s\n' "$sha" "$archive" | sha256sum -c
 mkdir -p "$dest"; tar -xzf "$archive" --strip-components=1 -C "$dest"
}
fetch 0xPolygon/genesis-contracts 5c006e2bbf2252523b4d0fdac5e1f1e13759950f 5c9e6c4050d6c07a991acbde5fb01125f156a56f6d6919b5b1b7228454c388e5 genesis.tar.gz genesis
fetch maticnetwork/contracts 50db5e7c5a4149712ffae46219b18aeaa3ad3e66 0afdc486b15d084a310364473a8bf195eb2112dc577eb23fc1ed7493e8962fde matic.tar.gz genesis/matic-contracts
fetch foundry-rs/forge-std 58d30519826c313ce47345abedfdc07679e944d1 9d28f0faa4e33257870a944ea3f89f4e695b3aa0f43d1c1b623aea44a5047eb5 forge.tar.gz genesis/lib/forge-std
fetch OpenZeppelin/openzeppelin-contracts-upgradeable 7bf4727aacdbfaa0f36cbd664654d0c9e1dc52bf dfcfbbd457cf68f1da611df22732e190fb80c9dffce33e45eb50abe192bea0eb oz.tar.gz genesis/lib/openzeppelin-contracts-upgradeable
printf '%s\n' 'a1e1055c2a4dc8f9be7411c92a1667eb77cf8bbe6e624955bcd8f1a09867c786  genesis/package-lock.json' 'd60ede05b2c1cbcc444c331e26fbf9eb6e30b245549eb306d9f6e8bbf03fc271  genesis/matic-contracts/package-lock.json' | sha256sum -c
(cd genesis && npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=25000)
(cd genesis/matic-contracts && npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=25000)
uv venv --python 3.13.5 "$root/solc-venv"
uv pip sync --python "$root/solc-venv/bin/python" --require-hashes "$script/polygon-solc-select.lock"
mkdir "$root/solc-home"
HOME="$root/solc-home" "$root/solc-venv/bin/solc-select" install 0.5.17 0.6.12
printf '%s\n' 'c35ce7a4d3ffa5747c178b1e24c8541b2e5d8a82c1db3719eb4433a1f19e16f3  solc-home/.solc-select/artifacts/solc-0.5.17/solc-0.5.17' 'f6cb519b01dabc61cab4c184a3db11aa591d18151e362fcae850e42cffdfb09a  solc-home/.solc-select/artifacts/solc-0.6.12/solc-0.6.12' | sha256sum -c
