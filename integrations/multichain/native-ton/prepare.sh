#!/usr/bin/env bash
# Official packages only; does not launch a node. Requires uv, curl, unzip,
# sha256sum and a compatible Linux x86_64 host. Use a fresh private directory.
set -euo pipefail
umask 077
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# == 1 ]] || { echo "usage: $0 NEW_DIRECTORY" >&2; exit 2; }
mkdir "$1"
root="$(realpath "$1")"
cd "$root"
curl -fsSL --max-time 180 https://github.com/ton-blockchain/ton/releases/download/v2026.11/ton-linux-x86_64.zip -o ton-linux-x86_64.zip
curl -fsSL --max-time 120 https://codeload.github.com/ton-blockchain/ton/tar.gz/refs/tags/v2026.11 -o ton-source.tar.gz
sha256sum -c <<'SUMS'
fe521e96f230132564032773f6aa6d07ad4cb333e527a186892c70cc931253b0  ton-linux-x86_64.zip
df442c26f256cffb1d07382483b72757145749d2bbf31c7f94a6defe7e4784a2  ton-source.tar.gz
SUMS
mkdir ton-bin ton-src ton-extracted ton-build
unzip -q ton-linux-x86_64.zip -d ton-bin
tar xzf ton-source.tar.gz -C ton-src --strip-components=1
(cd ton-src; echo "0f569f30dd6c477b94c55d4a6ca19652a1a957cf7362ed9980d576a9c88d9e8b  uv.lock" | sha256sum -c -)
export UV_CACHE_DIR="$root/uv-cache" UV_PYTHON_INSTALL_DIR="$root/uv-python"
uv python install 3.14.2
python="$(uv python find 3.14.2 --managed-python)"
test "$("$python" -c 'import sys; print(".".join(map(str,sys.version_info[:3])))')" = 3.14.2
# Preserve original upstream lock as evidence. The only local exclusion is the
# unknown-license x25519 package. Patch the exact helper distribution to reuse
# the already-locked PyNaCl/libsodium primitive at its single X25519 boundary.
(cd ton-src; uv sync --locked --no-dev --no-install-package x25519 --python "$python";  .venv/bin/python "$here/patch-pytoniq-x25519.py";  uv pip check --python .venv/bin/python;  uv run --locked --no-sync test/tontester/generate_tl.py)
for pair in validator-engine:validator-engine dht-server:dht-server create-state:crypto generate-random-id:utils validator-engine-console:validator-engine-console; do
  bin="${pair%:*}"; sub="${pair#*:}"
  mkdir -p "ton-extracted/$bin" "ton-build/$sub"
  (cd "ton-extracted/$bin"; "$root/ton-bin/$bin" --appimage-extract > extract.log)
  test -x "ton-extracted/$bin/squashfs-root/AppRun"
  printf '#!/bin/sh\nexec "%s" "$@"\n' "$root/ton-extracted/$bin/squashfs-root/AppRun" > "ton-build/$sub/$bin"
  chmod 700 "ton-build/$sub/$bin"
done
mkdir ton-build/tonlib
ln -s "$root/ton-bin/libtonlibjson.so" ton-build/tonlib/libtonlibjson.so
