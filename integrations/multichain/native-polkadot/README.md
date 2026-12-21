# Polkadot relay-native infrastructure — Phase A

The previous Rococo development ledger result is preserved, but not used
as evidence for Polkadot. The SDK's `polkadot-dev` chain name is no longer
supported; the official polkadot-stable2611 CLI explicitly requires a JSON
chain specification for a custom Polkadot runtime. The official Fellowship
runtime exposes the `development` and `local_testnet` presets via
`sp-genesis-builder`. This integration uses the unmodified Polkadot relay
WASM development preset, not an emulator or a substitute chain.

| Official complete artifact | Pin | SHA256 |
|---|---|---|
| [Polkadot node](https://github.com/paritytech/polkadot-sdk/releases/tag/polkadot-stable2611) | 1.26.0-ab6dc25243a | 5a37c2fd8f5183a1ce450dd972622d1eefe0d2424c86e2cfc42a84f5c7751df8 |
| prepare worker | same release | 66f7e93a9556e2c97c00fa8aedbbba3baa50a9027024d3059b693b03821170d4 |
| execute worker | same release | c13404c56157f68a1c544dfe556e0e92affb597ab664237df41f590d57cd507c |
| chain-spec-builder | same release | 75437af445d34a6e0193013816f73dbeac3c4dc9c363a0272bc971f7e66df302 |
| [Fellowship polkadot_runtime-v2007002.compact.compressed.wasm](https://github.com/polkadot-fellows/runtimes/releases/tag/v2.7.2) | v2.7.2, runtime spec 2007002 | b8b17f8acd1dbd26658ed723f6bc61beedac5bbb88d2ee58199787a8c862b8a5 |

All downloaded artifacts matched the SHA256 published by their official
release APIs. No separate signature verification claimed. SDK node and
workers GPL-3.0-only as previously recorded, Fellowship exact tag LICENSE
GPL-3.0 retained in this directory (SHA256
d62f065830aa3739cc031156b9690805c7b2e811b4a178c8b4acd8725d561c94).
Reuses shared locked @polkadot/api 17.0.2, @polkadot/keyring 14.0.3,
@polkadot/types 17.0.2, @polkadot/util-crypto 14.0.3 (Apache-2.0)
and existing substrate-native ownership verification; no new dependencies,
upstream suites, or source redistribution.

Run with downloaded official artifacts inside a verified loopback-only
environment, from repository root:

```bash
bash integrations/multichain/native-polkadot/run-disposable.sh \
  /tmp/omega-phase-a/polkadot-release-bin \
  /tmp/omega-phase-a/polkadot-chain-spec-builder \
  /tmp/omega-phase-a/polkadot-runtime-v2007002.wasm
```

The first node launch requested a generated P2P identity and failed. The
official `key generate-node-key --file` command solved this, without
`--unsafe-force-node-key-generation`. The native node produces BABE
blocks and GRANDPA finality using the release's disposable, explicitly
public Alice development validator/funding preset. Fresh random owner,
recipient and outsider keys are generated in memory; no keys or genesis
state published. The runner starts zero external peers, checks the exact
runtime spec name/version from actual RPC, and cleans temporary state.
One local validator is used; no claim about production consensus security.

The integration funds a fresh owner, submits signed native
`balances.transferKeepAlive`, and independently reads GRANDPA-finalized
canonical blocks, the exact extrinsic, native success and transfer events,
and recipient free balance delta. The wrong genesis and unfunded signer
are rejected by author_submitExtrinsic. The first run denied exact bytes
replay with a native pool "temporarily banned" message (test expected
outdated); revised integration additionally checks that a *different*
signed payload with the consumed nonce is rejected as outdated by runtime
transaction validation. The final run establishes both. See
[evidence-20261219.log](evidence-20261219.log).

Scope: actual isolated Polkadot relay runtime transfer of 100 billion planck
(10 disposable DOT), not Asset Hub, remote mainnet, parachain interoperability,
or recovery. Existing recovery candidates are untouched. No novel policy
or UI work.

## Phase B: native relay multisig + delayed proxy boundary

This separate experiment uses the same exact official release, runtime
WASM, pinned Apache-2.0 SDK and GPL-3.0 upstream licenses listed above.
No new dependencies or modified consensus/runtime; no Rococo substitution
and no repeat of the Phase A transfer exercise.

```bash
bash integrations/multichain/native-polkadot/run-disposable.sh \
  /path/to/polkadot-release-bin \
  /path/to/chain-spec-builder \
  /path/to/polkadot_runtime-v2007002.compact.compressed.wasm proxy-policy
```

An owner grants a delayed Any proxy to the native 2-of-3 multisig account.
The guardian multisig authorizes specific announcement call hashes,
not an unrestricted off-chain coordinator. The test checks the native
threshold, announcement age, owner veto, replay and revoked proxy state
using the actual relay. The native proxy delay measures the announcement's
age, not the time since the owner was last active. The native Any proxy
can announce arbitrary destination calls. Native proxy-announced
execution itself is open to a signed caller after a valid announcement
and delay (see [exact upstream pallet source](https://github.com/paritytech/polkadot-sdk/blob/polkadot-stable2611/substrate/frame/proxy/src/lib.rs));
the experiment voluntarily uses the guardian multisig to submit those
executions. No assertion that two additional signatures are enforced at
execution. The positive intended payout and alternate-recipient
counterexample are checked separately.

**BLOCKED**: The mechanism does not enforce canonical owner inactivity
reset or a fixed rescue destination. It is not a deployable policy.

Actual December 20 Phoenix time: the new command exited 0 with finality
through block 35 and zero peers. The 24-block announcement delay was
registered at block 9; the payout was finalized at block 34. Nine
successful included extrinsics, five dispatch-denial assertions (one
canceled payout item in the successful payout batch), and an exact-byte
replay rejection (native pool "Transaction Already Imported") were
verified. Every included outcome was independently tied to its finalized
canonical block. The ledger rejected outsider and single-guardian
announcements, a duplicate first approval, early quorum execution and
one owner-vetoed matured proposal. A signed owner remark plus selective
veto does not change surviving announcement heights. Intended and
alternate recipients each received exactly 100,000,000,000 planck
(10 disposable DOT), owner debited exactly twice that amount, and both
individual native transfer events were checked. Owner then removed the
proxy. See [proxy-evidence-20261220.json](proxy-evidence-20261220.json).
The prior Rococo evidence remains separate; the new evidence is the
actual original Polkadot relay runtime development preset.
