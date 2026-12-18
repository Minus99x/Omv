# Native FRAME inheritance — deliberately reduced OmegaVault semantics

The existing native pallet was reused rather than rebuilding recovery authorization.
Official source: [FRAME Recovery v51.0.0](https://github.com/paritytech/polkadot-sdk/blob/polkadot-stable2611/substrate/frame/recovery/src/lib.rs) (Apache-2.0, as declared in the pinned Cargo.toml). Official release [polkadot-stable2611](https://github.com/paritytech/polkadot-sdk/releases/tag/polkadot-stable2611), node 1.26.0-ab6dc25243a (GPL-3.0-only, pinned polkadot/Cargo.toml); use all three official x86_64 release executables with the SHA-256 digests enforced in run-disposable.sh. No upstream executables or source are redistributed here. Existing workspace locks @polkadot/api 17.0.2, @polkadot/keyring and @polkadot/util-crypto 14.0.3, Apache-2.0. No new dependencies or reimplementation of crypto.

From repository root, with the shared multichain lockfile installed:
```sh
bash integrations/multichain/polkadot-policy/run-disposable.sh /path/to/verified/release
```
The wrapper refuses a network interface other than loopback or an external route;
uses a fresh temporary home and ledger, no telemetry or network peers, and tears down
the node. Only dev genesis Alice funds disposable random accounts. The API builds
unsigned extrinsics after checking exact dev genesis and recovery runtime;
it does not sign or provide keys to an external service.

Actual run 2026-12-18: 12 successful included extrinsics, 10 included native
dispatch denials, one exact signed finish replay rejected by the native transaction
pool. All included results reached finalized height 31 (see evidence JSON).
Recovery authorization switched the designated inheritor into control of the original
account; that inheritor submitted a native balances transfer of 1,000,000,000,000
planck, independently checked against the block event and sender debit; receiver
net increase 999,914,887,389 planck, after the inheritor's own transaction fee.
Cancellation, duplication, insufficient quorum, early inheritance, unauthorized
control, replay, revocation and policy removal were exercised, not mocked.

**Important boundary:** Only attempt-relative delay and owner cancellation are
enforced by this pallet. Ordinary owner activity did not reset the attempt;
the actual test demonstrates this. The configured inheritor receives arbitrary
native call authority (including transfers to other recipients, explicitly tested)
while the owner retains its original key and can revoke. A fixed recipient in
the adapter is not a chain-enforced fixed payout. This is a real native recovery
mechanism on the isolated Rococo development runtime, not the canonical OmegaVault
inactivity vault, not proof of a Polkadot relay mainnet deployment, and not a
production security review. A constrained native runtime/program enforcing the
missing heartbeat, approval invalidation and payout limitations is still needed.
