#!/usr/bin/env bash
# Extract only the official pinned OCI image's required userspace libraries.
# No host library replacement, container privileges, or runtime startup.
set -euo pipefail
umask 077
[[ $# == 2 ]] || { echo "usage: $0 VERIFIED_OP_RETH_OCI_LAYOUT NEW_RUNTIME_DIRECTORY" >&2; exit 2; }
digest=2326e596460727013baf4739b600a915047a90381849a31072602b124e9887fc
layer="$1/blobs/sha256/$digest"
echo "$digest  $layer" | sha256sum -c -
mkdir "$2"
tar xzf "$layer" --no-same-owner --no-same-permissions -C "$2" \
  usr/lib/ld-linux-x86-64.so.2 usr/lib/libc.so.6 usr/lib/libm.so.6 \
  usr/lib/libgcc_s.so.1 usr/lib/libstdc++.so.6 usr/lib/libstdc++.so.6.0.36
(cd "$2/usr/lib"; sha256sum -c <<'SUMS'
fbae7062d29f7ed8740f21682d5f4423fe0b56f47d656e10136b6e90b7566bfd  ld-linux-x86-64.so.2
5ff3601b3c2290715c09b6eb51515b2ef5de686282260e7a1de57de5ea3383af  libc.so.6
c7cd4d655186f07f6fe9ab5da3a3de32297f7ae3b877ec2bc716f873792aedb0  libm.so.6
f9ab645251259f033e385bf75ff3ed914ad36aeed38a77479dc584820337a696  libgcc_s.so.1
00eee42c1b7be4529a56e3fada65ca0ca93f0ef29b076fe54051c51e36197c72  libstdc++.so.6.0.36
SUMS
test "$(readlink libstdc++.so.6)" = libstdc++.so.6.0.36)
