# Bitcoin Cash native covenant — Phase B

Independent BCH-specific policy; not a Bitcoin/Litecoin/Dogecoin script
portability claim. BCHN 29.2.0 regtest consensus executes its native
transaction introspection opcodes, relative locktime and signature
validation. CashScript/cashc 0.14.1 and Libauth 3.1.0-next.8 (MIT; Libauth
is an exact pre-release dependency selected by upstream) supply the
compiler, addresses, transaction serialization and native signatures.
Full packages are pinned through package-lock.json. Acquired license and
notice texts and hashes are retained in NOTICE-upstream.txt and
upstream-notices.json. ANTLR's BSD-3-Clause text is from exact tag 4.13.2.
Three non-used Electrum transport packages declare MIT but have no notice
file in their npm distributions; exact gitHead LICENSE and LICENSE.md
requests on upstream GitLab returned HTTP 404:
socket 4.2.0 (20048ac3d148aaec88d9cdfd0a82971e4307a8c7),
debug-logs 1.0.0 (b2780d5ebbc208561ea7994f0af10e2d1176114f),
web-socket 4.2.0 (8c3c9f73761e20cb87cc0af34f08728ef5b9971d).
No transport is used or redistributed. Release attribution checks remain
open for these dependencies; no production package qualification inferred.

The owner signs the exact P2SH32 covenant funding transaction from the
owner's native P2PKH outpoint. A 2-of-3 quorum signs a recovery spend
of that exact outpoint, after five native relative blocks. A heartbeat
can only replace the outpoint with a single identical covenant output,
less the fixed 1,000-satoshi fee. All prior recovery signatures refer
to the spent outpoint; they cannot be reused after renewal. A distinct
quorum on the new mature outpoint is required. Recovery can only pay
the immutable P2PKH rescue script, with one input and one output and
exact bounded fee. Owner cancellation pays only the owner's P2PKH script.
Bad signatures, extra/redirected outputs, token-bearing inputs and outputs
are not authorized by the contract. No external signing service or
off-chain key-erasure assumption. The contract is original OmegaVault
glue; native primitive implementations remain upstream.

Scope: a single explicitly enrolled BCH tranche, fixed 2-of-3 policy,
block-depth inactivity instead of wall-clock seconds, no account-wide
activity monitor, no CashTokens. Independent UTXOs at the same covenant
address are distinct tranches; an unrelated deposit cannot change the
enrolled outpoint. Guardian authorization consists of signatures for the
exact transaction, not a separate on-chain approval log. The constant fee
decreases the output on each heartbeat and recovery/cancellation; excessive
renewals can reach dust, and fee selection/dust limits require independent
release qualification. No permissionless fee drain: only the owner can
renew or cancel and an actual quorum can recover. This is not a claim
for existing wallet balances, other Core networks or production security.

Reproduce (install exact packages before isolation):
    npm ci --prefix integrations/multichain/bch-policy --ignore-scripts --no-audit --no-fund
    bash integrations/multichain/bch-policy/run-disposable.sh /path/bitcoin-cash-node-29.2.0-x86_64-linux-gnu.tar.gz

Native BCHN 29.2.0 complete release SHA256
23bbe9ff749136a9b832a2a59023ce76a5391322c1ea2f4f24b5b91f035081bc,
MIT, previously acquired Phase A notice preserved in ../native-utxo.
The new runner requires loopback-only kernel isolation and zero peers,
generates disposable wallet/node state, and deletes it at exit.

Actual 2026-12-20 execution (exit 0): 5 confirmed native covenant/funding
transactions, 14 explicit native mempool/broadcast denials. Owner-signed
enrollment mined at height 103, heartbeat at 109, mature new-quorum recovery
at 115. Exact fixed receipt 99,997,000 satoshis, after three 1,000-satoshi
fees from the owner-funded 100,000,000 sats. Independent cancellation
returned 99,998,000 sats after two fees. An old valid signed recovery
transaction was rejected as missing inputs after heartbeat; early and
reset-early denied non-BIP68-final. Wrong owner signature, outsider
guardian, single guardian, redirect, unauthorized cancel, canceled
recovery and exact replay rejected by the native node. The inspector
independently checks confirmed block membership and exact output/spent
outpoint. Invalid spends cannot be mined, so these negatives are native
admission/broadcast rejections, not failed mined transactions.
See evidence-20261220.json for exact transaction/block hashes and errors.
