#!/usr/bin/env bash
# Complete upstream TON wallet SDK environment, separate from native node lock.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo "usage: $0 NEW_PRIVATE_VENV" >&2; exit 2; }
here="$(realpath "$(dirname "$0")")"
[[ ! -e "$1" ]]
[[ "$(uv --version)" == "uv 0.13.15 "* ]]
uv python install 3.14.2
python="$(uv python find 3.14.2 --managed-python)"
test "$("$python" -c 'import sys; print(".".join(map(str,sys.version_info[:3])))')" = 3.14.2
uv venv --python "$python" "$1"
uv pip sync --require-hashes --python "$1/bin/python" "$here/wallet-requirements.lock"
