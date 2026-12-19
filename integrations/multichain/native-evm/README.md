# Phase A — Ethereum native Geth developer ledger

This is Ethereum infrastructure only. No assumption of compatibility with any
other EVM network. Reuses the already locked ethers 6.17.0 (MIT, full npm
package with upstream notice), official complete Go Ethereum alltools 1.16.5
(737ffd1bf0cbee378d0111a5b17ae4724fb2216c) Linux amd64 archive:
https://gethstore.blob.core.windows.net/builds/geth-alltools-linux-amd64-1.16.5-737ffd1b.tar.gz

- SHA256: b01d53b69edb258b2a59c7558724fd0360d44348a22779b3acb012056156965b
- Published MD5 matched dfd90bc9bc90a97054021e97f220288e, from
  https://geth.ethereum.org/downloads/.
- Detached archive signature verified by GPG against the published official
  Linux builder fingerprint FDE5A1A044FA13D2F7ADA019A61A13569BA28146
  (VALIDSIG; key imported from Ubuntu OpenPGP keyserver after comparing full
  fingerprint, not a web-of-trust certification).
- Executables are GPL-3.0; library code LGPL-3.0, as specified by upstream.
  Exact source tag COPYING and COPYING.LESSER preserved; no upstream binary
  or implementation source redistributed.
- Complete ethers integrity and transitive dependency pins in ../package-lock.json.

From the root, using the already installed exact shared lock and only a
loopback-only kernel environment:
```sh
bash integrations/multichain/native-evm/run-ethereum-dev.sh /path/to/geth-alltools-linux-amd64-1.16.5-737ffd1b.tar.gz
```
Actual Dec 19 run succeeded: native Geth developer chain 1337, distinct random
accounts, exact EIP-191 challenge proof, incorrect owner and altered challenge
denied; fixture dev signer funded only the disposable owner. SDK constructed,
signed, decoded and submitted an ordinary 1 ETH value transaction; Geth
rejected wrong-chain signature, unfunded wrong signer and confirmed replay.
Receipt status 1 at block 7; exact transaction and block hash, independent
recipient balance delta of 1e18 wei and zero peers retained in
ethereum-evidence-20261219.log. No key or signed bytes in evidence.

This is real native execution on Geth's isolated developer ledger, not public
Ethereum consensus/finality, a Safe proof, a new recovery proof, or a
production wallet integration. Prior actual archived OmegaVault v0.4.3 Sepolia
native test ETH recovery evidence remains separate and unchanged.
