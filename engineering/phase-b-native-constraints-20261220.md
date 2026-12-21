# Native constraints — Phase B (2026-12-20)
 
The inventory is unchanged. These target rows are **BLOCKED**, not complete;
previous native transaction/reduced recovery evidence remains valid within
its original scope. No downstream UI phase or alternative network is authorized
by a blocked target.

## Bitcoin, Litecoin, Dogecoin

Exact pinned upstream source checks (read-only, official repository tags):

| Target | Version | script.h Git blob | interpreter.cpp Git blob |
| --- | --- | --- | --- |
| [Bitcoin](https://github.com/bitcoin/bitcoin/blob/v28.0/src/script/interpreter.cpp) | 28.0 | 323411251c47761f89abc4fc0b8d1c8d6efec4b9 | 9d0e9b5e3cfb2289e7f42eaaf58ab180d6a8b6ab |
| [Litecoin](https://github.com/litecoin-project/litecoin/blob/v0.21.4/src/script/interpreter.cpp) | 0.21.4 | 243ffc77acaff1eaf3c5f3191a001f3a6ca2ebe8 | 5735e7df6669eb89e5af9d26633cd6ac5d93ec59 |
| [Dogecoin](https://github.com/dogecoin/dogecoin/blob/v1.14.9/src/script/interpreter.cpp) | 1.14.9 | 654dff4625ddc9dd57b8e97413dd6b2878656201 | f9b7835882833569e158c2e358c4e2ba779ba97e |

MIT licenses previously retained; these reads do not import or modify
upstream source. The exact interpreters list OP_CAT in disabled legacy
operations and reserve OP_NOP4 rather than implement template enforcement.
The target script mechanisms reviewed provide timing and signature
authorization, not the required arbitrary-guardian-resistant output
constraint. A PSBT review or an owner-signed template can constrain those
particular signed bytes, not all alternative spends allowed by the
enrolled script. A key-erasure-dependent design adds a trust assumption
instead of native enforcement. Bitcoin's actual prior regtest evidence
explicitly demonstrates successful mature alternate-recipient recovery.
Its renewal consumes the previous output and can invalidate stale signatures,
but does not make guardian destination selection immutable. Ordinary account
activity does not change UTxO age. Litecoin and Dogecoin retain their separate
ordinary-transfer evidence; neither has a canonical recovery test claim.

No hypothetical opcode or future consensus change is assumed. The required
next operation is a verified native destination constraint without added
erasure/custodial trust, on each target independently.

## XRP Ledger

Pinned rippled 3.1.3 and SDK 6.0.0, ISC. Actual previous 2-of-3 regular-key
recovery and new-key payout is preserved. The same ledger permits arbitrary
replacement-key rotation, so that route fails the destination constraint
and does not implement resettable inactivity.

Native escrow is an independent candidate considered against official
[EscrowCreate](https://xrpl.org/docs/references/protocol/transactions/types/escrowcreate),
[EscrowFinish](https://xrpl.org/docs/references/protocol/transactions/types/escrowfinish)
and [EscrowCancel](https://xrpl.org/docs/references/protocol/transactions/types/escrowcancel).
It fixes the recipient, but its timing fields are immutable, finish
accepts the specified hash-preimage fulfillment rather than a native
owner-enrolled distinct M-of-N identity quorum, and any account can submit
a finish or a cancellation once that operation's conditions allow it.
This cannot implement owner heartbeat/reset or immediate owner veto.
Threshold sharing of a preimage is off-chain coordination, not native
guardian-identity enforcement. Exact-tag escrow source reads on rippled
and its upstream renamed repository returned 404/action failed; the
official protocol documentation is evidence for the alternative's semantics,
not a newly executed pinned-node test. No mainnet Hooks assumption or
external deployment.

## Polkadot relay

The exact official Fellowship relay runtime v2.7.2
([relay/polkadot/src/lib.rs](https://github.com/polkadot-fellows/runtimes/blob/v2.7.2/relay/polkadot/src/lib.rs),
blob f6d53865f2de255ae2464cfbddf4a13c51c6c84b, GPL-3.0)
was fetched. Its runtime construction has Multisig, Proxy and Scheduler
but does not include Recovery, Contracts or Revive. Scheduler's configured
origins are Root, AuctionAdmin and Treasurer, not a user vault. Neither
the ordinary proxy type nor a generic multisig adds the required
stateful inactivity reset and fixed recipient. The earlier FRAME Recovery
proof is a different Rococo development runtime, with an attempt-relative
delay and arbitrary call authority, not proof of the Polkadot relay.

Prior exact native relay transfer/finality remains Phase A COMPLETE.
A native relay runtime extension capable of user enrollment and fixed
destination policy is required. Compiling a modified relay runtime or
deploying on Asset Hub is not proof of execution on the pinned existing
relay runtime. No runtime governance changes, unrelated parachain
substitution or external deployment performed.

## Subsequent exact Bitcoin upstream availability check — 2026-12-20

The previous Core 28.0 isolated evidence is retained. Official Bitcoin Core
[32.1 release notes](https://bitcoincore.org/en/releases/32.1/) identify
29.x and older as end-of-life; the historical 28.0 local artifact is not
a supported production pin. The exact
[32.1 script interpreter](https://github.com/bitcoin/bitcoin/blob/v32.1/src/script/interpreter.cpp)
(blob 98b16eca6bcdfb5c98b5f51f6afc42062efb5f01) still reserves OP_NOP4
and lists OP_CAT among disabled legacy operations. The official
[Bitcoin BIPs index](https://github.com/bitcoin/bips/blob/master/README.mediawiki)
(blob 1f67d8f7d24c41508966b0c1b99defef76eb2e7e) lists 118 (ANYPREVOUT),
119 (CTV), and 348 (CHECKSIGFROMSTACK) as Draft, 345 (OP_VAULT) as Closed,
and 347 (OP_CAT) as Complete, not Deployed. These are source reads,
not an execution claim for 32.1. Upgrading alone has not established a
native recipient restriction; no upstream suites or unchanged local
Bitcoin tests repeated. A version change for new production work would
need supported release qualification on changed OmegaVault paths;
nothing here authorizes production use.

The official release API also identifies Litecoin v0.21.5.8 (2026-09-12),
Dogecoin v1.14.9 (2024-12-01), and Polkadot Fellowship v2.7.2
(2026-12-10) as latest on the observation date. Litecoin's
[0.21.5.8 interpreter](https://github.com/litecoin-project/litecoin/blob/v0.21.5.8/src/script/interpreter.cpp)
has the identical blob 5735e7df6669eb89e5af9d26633cd6ac5d93ec59 to the
previous pinned 0.21.4 interpreter. No new native output restriction
established by that release comparison; do not rerun unchanged checks.
The official XRPL [amendment list](https://xrpl.org/resources/known-amendments#smartescrow)
lists SmartEscrow as In Development with default stable vote No.
No activation or executable canonical recovery is inferred from a draft.
