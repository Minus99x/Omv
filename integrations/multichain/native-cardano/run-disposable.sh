#!/usr/bin/env bash
# Run only against a newly generated loopback-only Conway ledger.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")" && pwd)
bin=$(realpath "${1:?usage: bash run-disposable.sh PINNED_CARDANO_BIN_DIR EVIDENCE_OUTPUT.json}")
out=$(realpath -m "${2:?evidence output path required}")
work=$(mktemp -d)
p1= p2=
cleanup() {
  for pid in "$p1" "$p2"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export CARDANO_CLI="$bin/cardano-cli" CARDANO_NODE="$bin/cardano-node" GOTOOLCHAIN=local
"$CARDANO_NODE" --version | grep -F '11.2.4'
"$CARDANO_CLI" --version | grep -F '11.7.0.0'
go version | grep -F 'go1.26.12'
(cd "$root/peer" && go mod verify && go build -mod=readonly -buildvcs=false -o "$work/peer" .)
"$bin/cardano-testnet" create-env --nodes spo,relay --testnet-magic 424242 --slot-length 0.2 --epoch-length 500 --active-slots-coeff 0.5 --output "$work/env" > "$work/create.log" 2>&1
cd "$work/env"
python3 - <<'PY'
import pathlib, yaml, json
p=yaml.safe_load(open('configuration.yaml'))
c=p['Configuration']
c.pop('LocalConnections',None)
c['Testing'].pop('TestDijkstraHardForkAtEpoch',None)
# Official node's ordinary 60s inbound initiation delay is unsuitable for
# this short, isolated test, not a consensus or transaction validation rule.
c['Network']['TxSubmissionInitDelay']=0
c['HermodTracing']['TraceOptions']['TxSubmission.TxInbound']={'severity':'Debug'}
c['HermodTracing']['TraceOptions']['TxSubmission.Remote']={'severity':'Debug'}
c['HermodTracing']['TraceOptions']['Mempool']={'severity':'Debug'}
json.dump(p,open('configuration-tcp.json','w'))
for path in pathlib.Path('node-data').glob('*/topology.json'):
    t=json.loads(path.read_text())
    assert not t.get('bootstrapPeers') and t['useLedgerAfterSlot']==-1
    for group in t['localRoots']+t['publicRoots']:
        assert all(a['address']=='127.0.0.1' for a in group['accessPoints'])
PY
port1=$(cat node-data/node1/port); port2=$(cat node-data/node2/port)
echo "producer=$port1 follower=$port2"
"$CARDANO_NODE" run --config configuration-tcp.json --topology node-data/node1/topology.json --database-path node-data/node1/db --host-addr 127.0.0.1 --port "$port1" --byron-delegation-certificate pools-keys/pool1/byron-delegation.cert --byron-signing-key pools-keys/pool1/byron-delegate.key --shelley-kes-key pools-keys/pool1/kes.skey --shelley-vrf-key pools-keys/pool1/vrf.skey --shelley-operational-certificate pools-keys/pool1/opcert.cert +RTS -N2 -RTS > "$work/node1.log" 2>&1 & p1=$!
"$CARDANO_NODE" run --config configuration-tcp.json --topology node-data/node2/topology.json --database-path node-data/node2/db --host-addr 127.0.0.1 --port "$port2" +RTS -N2 -RTS > "$work/node2.log" 2>&1 & p2=$!
for i in {1..50}; do grep -q '"ns":"ChainDB.AddBlockEvent.AddedToCurrentChain"' "$work/node2.log" && break; sleep 1; done
grep -m1 '"ns":"ChainDB.AddBlockEvent.AddedToCurrentChain"' "$work/node2.log"
txin=$("$CARDANO_CLI" conway genesis initial-txin --verification-key-file utxo-keys/utxo1/utxo.vkey --testnet-magic 424242)
mkdir "$work/tx"
node "$root/build-transfer.mjs" "$work/env" "$txin" "$work/tx" | tee "$work/build.json"
good=$(jq -r .good "$work/build.json"); bad=$(jq -r .bad "$work/build.json")
"$work/peer" submit "127.0.0.1:$port1" "$work/tx/bad.cbor" | tee "$work/submit-bad.json"
"$work/peer" submit "127.0.0.1:$port1" "$work/tx/good.cbor" | tee "$work/submit-good.json"
sleep 7
grep -E '"ns":"Mempool\.(RejectedTx|AddedTx)"' "$work/node1.log"
"$work/peer" scan "127.0.0.1:$port2" "$good" "$bad" | tee "$work/scan.jsonl"
python3 "$root/verify-receipt.py" "$work" > "$out"
jq '{verified,receipt,scan}' "$out"
