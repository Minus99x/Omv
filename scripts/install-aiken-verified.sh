#!/usr/bin/env bash
# Aiken 1.1.24: pinned upstream prebuilt executable, not the vulnerable npm installer.
# Release assets and SHA256 digests: https://github.com/aiken-lang/aiken/releases/tag/v1.1.24
set -euo pipefail

if [[ $# -ne 1 || -z "$1" ]]; then
  echo "Usage: bash scripts/install-aiken-verified.sh OUTPUT_DIRECTORY" >&2
  exit 2
fi
case "$(uname -s)/$(uname -m)" in
  Linux/x86_64)
    asset='aiken-x86_64-unknown-linux-musl.tar.gz'
    expected='c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13'
    ;;
  Linux/aarch64|Linux/arm64)
    asset='aiken-aarch64-unknown-linux-musl.tar.gz'
    expected='faea24b60ca753c3efe65ff1bd1db62622088575e1702349c5b84a75ab26b4bc'
    ;;
  *)
    echo "Unsupported Aiken binary platform. Obtain the upstream release and verify its checksum manually." >&2
    exit 3
    ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
archive="$work/$asset"
url="https://github.com/aiken-lang/aiken/releases/download/v1.1.24/$asset"
curl --fail --silent --show-error --location --retry 3 \
  --proto '=https' --proto-redir '=https' --tlsv1.2 "$url" --output "$archive"
printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --status || {
  echo 'SECURITY FAILURE: Aiken official release SHA-256 mismatch.' >&2
  exit 1
}

# Extract only a single plain executable file, never archive paths or links.
python3 - "$archive" "$work/aiken" <<'PY'
import shutil
import sys
import tarfile

archive, destination = sys.argv[1:]
with tarfile.open(archive, "r:gz") as tar:
    files = [m for m in tar.getmembers()
             if m.isfile() and m.name.rstrip("/").split("/")[-1] == "aiken"]
    if len(files) != 1:
        raise SystemExit("Expected exactly one regular Aiken binary in signed-release asset.")
    source = tar.extractfile(files[0])
    if source is None:
        raise SystemExit("Cannot read verified Aiken binary.")
    with source, open(destination, "wb") as output:
        shutil.copyfileobj(source, output)
PY

install -d -m 0700 "$1"
install -m 0700 "$work/aiken" "$1/aiken"
"$1/aiken" --version
