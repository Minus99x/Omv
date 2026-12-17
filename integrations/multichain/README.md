# OmegaVault multichain enrollment tools

Use Node 24. Run npm ci --ignore-scripts, npm test and npm audit in this directory.
The lockfile pins registry artifacts and integrity hashes. The ethers ws and tronweb semver overrides address audit findings. Recheck advisories before release.

checkDestinations accepts an array of {chain, address} and returns one canonical address or error per input. Bitcoin and Cardano use mainnet formats. XRPL uses classic addresses, Stellar uses G accounts and TRON uses base58. Network selection, destination tags, memos, account control and spendability require separate verification. Never transfer on a format check alone.

safeSignatureQuery prepares ERC-1271 eth_call data for an existing compatible Safe using sorted ECDSA signatures. The caller must verify network, contract, digest binding and actual on-chain response. No transaction is submitted. Recovery policy remains chain-specific.

## Direct upstream dependencies

- [@emurgo/cardano-serialization-lib-nodejs 17.0.0](https://www.npmjs.com/package/@emurgo/cardano-serialization-lib-nodejs/v/17.0.0) MIT
- [@mysten/sui 3.1.1](https://www.npmjs.com/package/@mysten/sui/v/3.1.1) Apache-2.0
- [@openzeppelin/contracts 5.6.1](https://www.npmjs.com/package/@openzeppelin/contracts/v/5.6.1) MIT
- [@safe-global/protocol-kit 8.0.13](https://www.npmjs.com/package/@safe-global/protocol-kit/v/8.0.13) MIT
- [@solana/kit 8.6.0](https://www.npmjs.com/package/@solana/kit/v/8.6.0) MIT
- [@stellar/stellar-sdk 17.5.0](https://www.npmjs.com/package/@stellar/stellar-sdk/v/17.5.0) Apache-2.0
- [bitcoinjs-lib 7.0.5](https://www.npmjs.com/package/bitcoinjs-lib/v/7.0.5) MIT
- [ethers 6.17.0](https://www.npmjs.com/package/ethers/v/6.17.0) MIT
- [tronweb 6.5.2](https://www.npmjs.com/package/tronweb/v/6.5.2) MIT
- [xrpl 6.0.0](https://www.npmjs.com/package/xrpl/v/6.0.0) ISC

## Wallet key proof

Call requestProof from enrollment.mjs with a trusted HTTPS origin, chain, network,
address and policyHash (64 lowercase hex digits). Retain the challenge object at
the relying party. The wallet signs the returned exact UTF-8 message. Ethereum
EOAs use personal_sign, Sui uses signPersonalMessage, Solana and Stellar use
Ed25519 message signatures. Pass hex for Ethereum, the SDK serialized string for
Sui and raw signature bytes for Solana or Stellar to consume. Only one successful
call per challenge is allowed, including concurrent requests. Expires in five minutes.
This is an in-memory proof of one signing key, not authorization for a multisig
account, Safe, ledger action or recovery. Multi-process deployments require an
atomic shared challenge store and server-side policy canonicalization.

prepareEnrollment in policy-session.mjs normalizes the participants, sorts the
guardian set and hashes the versioned policy. Use the returned canonical addresses
for message and submit. The status shows which nominated keys have been verified.
This does not change the recovery threshold or authorize transactions.

Additional offline key formats include TRON signed messages (TronWeb 6.5.2),
XDC EIP-191 EOA signatures, and XRPL classic account proofs via xrpl 6.0.0.
For XRPL pass an object with publicKey and signature hex over the UTF-8 challenge.
This checks key derivation only. Account flags, disabled master keys, signer
lists, regular keys and contract ownership require separate ledger checks.
Disposable fixtures use [ripple-keypairs 4.0.0](https://www.npmjs.com/package/ripple-keypairs/v/4.0.0)
under ISC. The pinned TypeScript 6.0.3 peer uses Apache-2.0.
