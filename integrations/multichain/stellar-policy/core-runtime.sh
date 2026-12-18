#!/usr/bin/env bash
# Official protocol 23 Core and Debian LLVM runtime. Local extraction only:
# never installs packages globally, starts a node or runs unverified release bytes.
set -euo pipefail
umask 077
[[ $# == 1 || ($# == 2 && "$2" == --fetch) ]] || { echo "usage: $0 PACKAGE_DIRECTORY [--fetch]" >&2; exit 2; }
mkdir -p "$1"
cd "$1"
get(){
  local name="$1" url="$2" hash="$3"
  if [[ ! -f "$name" ]]; then
    [[ "${2:-}" == https://* && "${FETCH:-}" == yes ]] || { echo "Missing $name" >&2; exit 2; }
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 90 "$url" -o "$name.part"
    echo "$hash  $name.part" | sha256sum -c -
    mv "$name.part" "$name"
  fi
  echo "$hash  $name" | sha256sum -c -
}
[[ "${2:-}" == --fetch ]] && FETCH=yes || FETCH=no
get core.deb https://apt.stellar.org/pool/noble/s/st/stellar-core_23.0.2-2778.ae0667f05.noble_amd64.deb 90357f663df3b79ac267de4b3070b78a8cc9c2b60083e0dba241f464dca98ef7
get utils.deb https://apt.stellar.org/pool/noble/s/st/stellar-core-utils_0.2-10_amd64.deb 57296cd604d7951b503b25648c0776d8282d646b850b7a6439fecfadbc76e598
get libc++1-19.deb 'https://deb.debian.org/debian/pool/main/l/llvm-toolchain-19/libc++1-19_19.1.7-3+b1_amd64.deb' 02caf4050500bee68288172433d639986ae9ec609a30fc1cf53e0e25eea0dcdf
get libc++abi1-19.deb 'https://deb.debian.org/debian/pool/main/l/llvm-toolchain-19/libc++abi1-19_19.1.7-3+b1_amd64.deb' 586dfba17aa2d5722d1b60b4beafa987b02441905cbb1bc1a3548651062854e8
get libunwind-19.deb 'https://deb.debian.org/debian/pool/main/l/llvm-toolchain-19/libunwind-19_19.1.7-3+b1_amd64.deb' 8473b38395b7e2d754146750a9ad71a699bb09e1f958f06a7e6804eda37f45c6
# Use a fresh extraction rather than trusting existing extracted executables.
root="$(mktemp -d "$PWD/core-runtime.XXXXXXXX")"
for pkg in core.deb utils.deb libc++1-19.deb libc++abi1-19.deb libunwind-19.deb; do dpkg-deb -x "$pkg" "$root"; done
for p in stellar-core stellar-core-utils libc++1-19 libc++abi1-19 libunwind-19; do
  [[ -r "$root/usr/share/doc/$p/copyright" ]] || { echo "Missing license notice $p" >&2; exit 1; }
done
# Offline version inspection only.
LD_LIBRARY_PATH="$root/usr/lib/x86_64-linux-gnu" "$root/usr/bin/stellar-core" version
echo "STELLAR_CORE_RUNTIME=$root"
