#!/usr/bin/env bash
# Official immutable public OCI packages only, no Docker daemon, CI or live node.
set -euo pipefail
umask 077
[[ $# -ge 2 ]] || { echo "usage: $0 NEW_DOWNLOAD_DIRECTORY PIN_NAME [PIN_NAME...]" >&2; exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
mkdir "$1"; download="$(realpath "$1")"; shift
mkdir "$download/anonymous"
export DOCKER_CONFIG="$download/anonymous" HOME="$download/anonymous"
cd "$download"
curl -fsSL --max-time 120 https://github.com/google/go-containerregistry/releases/download/v0.22.1/go-containerregistry_Linux_x86_64.tar.gz -o crane.tar.gz
echo "0ab7a1d6932a213aed964ce97666c3077fe691c8606413674a8b3e0b9ec4cda0  crane.tar.gz" | sha256sum -c -
tar xzf crane.tar.gz crane
./crane version
for name in "$@"; do
  image="$(python3 - "$here/pins.json" "$name" <<'PY'
import json,sys
p=json.load(open(sys.argv[1]))["images"][sys.argv[2]]
print(p["repository"]+"@"+p["digest"])
PY
)"
  ./crane pull --platform linux/amd64 --format=oci "$image" "$name-oci-layout"
  python3 "$here/verify-image.py" "$name" "$name-oci-layout" "$name-bins"
done
