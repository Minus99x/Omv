#!/usr/bin/env bash
# Local-only upstream Gaia CLI experiment. No player keys, no hosted services.
# Run against the disposable validator started by run-disposable.sh.
set -euo pipefail
umask 077
: "${GAIAD:?verified Gaia binary required}" "${GAIA_HOME:?disposable local keyring required}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
chain=ov-cosmos-local-1
node=tcp://127.0.0.1:27657
key(){ "$GAIAD" keys "$@" --home "$GAIA_HOME" --keyring-backend test; }
tx(){ "$GAIAD" tx "$@" --home "$GAIA_HOME" --keyring-backend test --node "$node" --chain-id "$chain" --fees 1000000stake --gas 300000 --output json; }
query(){ "$GAIAD" query "$@" --home "$GAIA_HOME" --node "$node" --output json; }
j(){ python -c "import json,sys; d=json.load(sys.stdin); print(d$1)"; }
[[ $(curl -fsS http://127.0.0.1:27657/status | j "['result']['node_info']['network']") == "$chain" ]]
for k in guardian-a guardian-b rescue; do key add "$k" --no-backup >/dev/null 2>&1; done
key add guardians --multisig guardian-a,guardian-b --multisig-threshold 2 >/dev/null 2>&1
owner=$(key show validator -a); group=$(key show guardians -a); dest=$(key show rescue -a)
guardian=$(key show guardian-a -a)
balance(){ query bank balances "$1" | python -c 'import json,sys; print(next((x["amount"] for x in json.load(sys.stdin)["balances"] if x["denom"]=="stake"),"0"))'; }
receipt(){
  local label=$1 result=$2 expected=$3 hash code indexed raw
  hash=$(j "['txhash']" <<<"$result"); code=$(j "['code']" <<<"$result")
  if [[ "$code" != 0 ]]; then
    [[ "$expected" != success && "$label" == insufficient ]] || { echo "$result" >&2; return 1; }
    raw=$(j "['raw_log']" <<<"$result"); [[ "$raw" == *"signature verification failed"* ]]
    echo "COSMOS_QUORUM_REJECTED $label $hash $code $(j "['raw_log']" <<<"$result")"
    return
  fi
  for i in {1..30}; do
    if indexed=$(query tx "$hash" 2>/dev/null); then break; fi
    sleep 1
  done
  code=$(j "['code']" <<<"$indexed")
  if [[ "$expected" == success ]]; then
    [[ "$code" == 0 ]] || { echo "$indexed" >&2; return 1; }
  else
    [[ "$code" != 0 ]]
    raw=$(j "['raw_log']" <<<"$indexed")
    case "$label" in
      wrongDestination) [[ "$raw" == *"cannot send to"* && "$raw" == *"unauthorized"* ]];;
      revoked) [[ "$raw" == *"authorization not found"* ]];;
      insufficient) [[ "$raw" == *"signature verification failed"* ]];;
      *) return 1;;
    esac
  fi
  echo "COSMOS_QUORUM_RECEIPT $label $hash $(j "['height']" <<<"$indexed") $code $(j "['raw_log']" <<<"$indexed")"
}
receipt funded "$(tx bank send "$owner" "$group" 20000000stake --from validator -y)" success
expiry=$(($(date +%s)+3600))
receipt grant "$(tx authz grant "$group" send --spend-limit 1000000stake --allow-list "$dest" --expiration "$expiry" --from validator -y)" success
prepare(){
  local to=$1 amount=$2
  tx bank send "$owner" "$to" "${amount}stake" --from validator --generate-only >"$tmp/send.json"
  tx authz exec "$tmp/send.json" --from guardians --generate-only >"$tmp/exec.json"
  tx sign "$tmp/exec.json" --from guardian-a --multisig guardians --sign-mode amino-json >"$tmp/a.json"
  tx sign "$tmp/exec.json" --from guardian-b --multisig guardians --sign-mode amino-json >"$tmp/b.json"
}
prepare "$dest" 1000000
# Assemble with the official CLI. If the CLI refuses inadequate signatures,
# report this as a client-side denial, not a validator result.
if tx multisign "$tmp/exec.json" guardians "$tmp/a.json" --skip-signature-verification >"$tmp/one.json" 2>"$tmp/one.err"; then
  out=$(tx broadcast "$tmp/one.json")
  receipt insufficient "$out" denied
else
  cat "$tmp/one.err" >&2
  echo "Validator rejection not tested: CLI refused incomplete quorum" >&2; exit 1
fi
[[ $(balance "$dest") == 0 ]]
prepare "$guardian" 1000000
tx multisign "$tmp/exec.json" guardians "$tmp/a.json" "$tmp/b.json" >"$tmp/two.json"
receipt wrongDestination "$(tx broadcast "$tmp/two.json")" denied
[[ $(balance "$dest") == 0 && $(balance "$guardian") == 0 ]]
prepare "$dest" 1000000
tx multisign "$tmp/exec.json" guardians "$tmp/a.json" "$tmp/b.json" >"$tmp/two.json"
receipt fixedDestination "$(tx broadcast "$tmp/two.json")" success
[[ $(balance "$dest") == 1000000 ]]
receipt grantAgain "$(tx authz grant "$group" send --spend-limit 1000000stake --allow-list "$dest" --expiration "$expiry" --from validator -y)" success
receipt revoke "$(tx authz revoke "$group" /cosmos.bank.v1beta1.MsgSend --from validator -y)" success
prepare "$dest" 1000000
tx multisign "$tmp/exec.json" guardians "$tmp/a.json" "$tmp/b.json" >"$tmp/two.json"
receipt revoked "$(tx broadcast "$tmp/two.json")" denied
[[ $(balance "$dest") == 1000000 ]]
echo "OMEGAVAULT_COSMOS_QUORUM owner=$owner guardians=$group destination=$dest recipientDelta=1000000"
