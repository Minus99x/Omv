# Litecoin and Dogecoin: native reduced-policy counterexamples

**BLOCKED — do not deploy or use this script with real assets.**
These are independent isolated regtest experiments, not canonical OmegaVault
vaults. Both show an actual mature guardian quorum can redirect the output to
a different recipient; this violates the fixed-destination guarantee.

Reuse pinned official [Litecoin Core 0.21.4](https://github.com/litecoin-project/litecoin/releases/tag/v0.21.4)
and [Dogecoin Core 1.14.9](https://github.com/dogecoin/dogecoin/releases/tag/v1.14.9),
both MIT. The complete archive hashes, exact tags, and license copies are
retained in [native-utxo](../native-utxo/README.md). No upstream binary is
redistributed. Reuse the existing shared lock's bitcoinjs-lib 7.0.5, ECPair
3.0.2 and @bitcoinerlab/secp256k1 1.2.0 (MIT; existing package lock records
integrity; upstream license notices retained in NOTICE-upstream.txt).
SDK handles script assembly, transaction encoding, hashing and signatures;
node makes the authorization and inclusion decisions. No custom crypto.

From repository root, with the existing pinned dependencies installed:
```sh
bash integrations/multichain/utxo-fork-policy/run-disposable.sh litecoin /path/to/litecoin-0.21.4-x86_64-linux-gnu.tar.gz
bash integrations/multichain/utxo-fork-policy/run-disposable.sh dogecoin /path/to/dogecoin-1.14.9-x86_64-linux-gnu.tar.gz
```

The runner verifies archive hashes and requires a kernel loopback-only network
with no external routes, uses fresh datadirs and disposable keys, and sets
P2P listening, peer discovery and seeding off. The independent ledgers check
genesis, version, activation, input/output and confirmation; they retain
actual block and transaction hashes. No upstream test suites are run.

* Litecoin native relative CSV (BIP68/112) activation is at regtest height
  432. At the current clock, stock Core mining initially failed with
  `CreateNewBlock: TestBlockValidity failed: bad-txns-vin-empty` at MWEB
  activation. The test uses a historical valid regtest clock (1590000000)
  before the MWEB BIP9 start; no activation parameter or consensus code
  is modified. CSV is checked on-ledger. This is not an MWEB test.
* Dogecoin's stock regtest did not activate CSV after mining 2,990 blocks;
  the exact [v1.14.9 miner source](https://github.com/dogecoin/dogecoin/blob/v1.14.9/src/miner.cpp)
  does not signal BIP9 version bits by default. Instead use its active
  native absolute CLTV (BIP65) at regtest height 1351, verified by node
  status. The absolute deadline is selected by the owner when renewing
  the output into a new script. It is not a chain-relative timelock.
  No artificial signalling or activation override is used. The result
  makes no claim of CSV activation on mainnet.

Actual December 20 Phoenix time: both commands exit 0, seven confirmed
transactions and ten distinct native admission denials on each, zero peers.
The owner authorizes enrollment by spending their own newly funded P2PKH
input; the script requires either owner signature or the distinct trusted
2-of-3 guardian signatures with the specified native lock. Premature
quorum, one signature, duplicate signature, outsider, disabled sequence,
unauthorized enrollment, stale approvals, replay and canceled approvals
are rejected. Owner renewal consumes the old outpoint and renews the
timelock, and owner cancellation consumes the enrolled outpoint even
when the old guardian transaction is mature. Both the intended recovery
transaction and the deliberately different mature guardian payout are
mined on each chain. Native receipt JSON records independently checked
outputs; no transaction signatures, private keys or live account data.

This is partial, not equivalent to the invention. Owner heartbeat here
means a confirmed renewal spend, not arbitrary wallet activity; timelock
and quorum cannot compel a native destination. Dogecoin additionally
needs owner-selected fresh CLTV deadline on renewal. An immutable native
recipient constraint (without extra trusted signer, key destruction,
or off-chain substitution) remains unresolved on each chain.
