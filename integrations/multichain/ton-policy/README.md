# TON — existing Tolk recovery on actual isolated validators

This is a new native ledger integration for the unchanged reviewed
`integrations/ton/contracts/omega_vault.tolk` and `tolk-vault.mjs`.
No copy of the policy or upstream VM/wallet is introduced. It verifies
the same Tolk 1.5.0 compiled code cell hash
ca1a2317a128a4ae3db20e4867a89e5ed45a1d3173bc4f8928a7e0c4b81a90cb.
The native validator releases, exact helper pins and corrected helper
dependency notices are in ../native-ton; the actual native wallet route
uses tonsdk 1.0.15 (Apache-2.0) as in the verified Phase A transfer,
not @ton/ton. Tolk 1.5.0 and @ton/core 0.63.1 MIT are already pinned
in integrations/ton/package-lock.json. The compiler's exact license is
retained. The compiler/StateInit bridge deliberately uses the same
SDK instance as the existing serializer because two separately installed
Address classes were incompatible on the initial integration attempt.

Prerequisites: already acquired TON v2026.11 validator and source archives
and prepared native helper environment from ../native-ton/prepare.sh, the
locked tonsdk wallet environment from ../native-ton/prepare-wallet.sh and
the existing integrations/ton locked compiler/SDK dependencies. No upstream
suite is run. The separate historical @ton/ton client dependency and its
zod compatibility/release issue remain outside this path and unresolved;
do not infer production readiness.

Actual command, from repository root in loopback-only environment:

    export OMEGA_TON_PYTHON=/private/tonsdk-venv/bin/python
    /private/ton/ton-src/.venv/bin/python integrations/multichain/ton-policy/ledger.py /private/ton/ton-build /private/ton/ton-src /private/new-disposable-ledger
    # Remove only the generated disposable ledger directory afterward.

Executed using two independent v2026.11 validators, private DHT and native
wallet external-message sequence numbers; fresh ephemeral actors and
contracts. The second liteserver provided transaction BOCs; the test decoded
the chain transaction, recomputed the cell digest, checked sender, exact
message body, TVM exit/abort, immutable config hash, native state, outbound
message and recipient receipt. 8 successful and 15 aborted contract
transactions, plus native exact message replay rejection. The fixed rescue
received exactly 1,000,000,000 nanoton and the owner cancellation received
the same principal, with matching outbound and inbound message hashes.
The vault is not an existing-wallet ownership transition; only enrolled TON
principal is covered; attached message/gas reserve and residual balances
are not principal and can remain stranded after closure. Explicit heartbeats
only. Guardian approvals may be entered before inactivity, but native
recovery cannot execute before both conditions, and heartbeat clears them.
No public chain, live funds, UI qualification or independent security audit.

Actual receipt JSON: evidence-20261220.json. Disposable validator state was
deleted; no generated keys are included.
