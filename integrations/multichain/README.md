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

## Bitcoin and Cardano enrollment

The local enrollment session also supports **Bitcoin mainnet P2WPKH** BIP-322
simple signatures and **Cardano mainnet payment-key** CIP-30 signData responses.
These are offline wallet ownership checks; no mainnet transaction is created
or broadcast. Bitcoin accepts canonical base64 witness signatures using
SIGHASH_ALL, not legacy BIP-137 signatures. Cardano accepts hex COSE_Sign1 and
COSE_Key in the `{signature,key}` shape; the signed protected address, raw
challenge, EdDSA algorithm and payment key hash must match. Multiple Cardano
base addresses sharing the same payment key cannot satisfy distinct guardian
positions. Script-controlled enrollment addresses, other Bitcoin script
types, and testnet formats are unsupported by this slice. Native recovery
policy, wallet-provider interoperability and ledger execution remain separate.

- [Bitcoin BIP-322](https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki);
  [bip322-js 4.0.1](https://www.npmjs.com/package/bip322-js/v/4.0.1), MIT,
  community implementation (not Bitcoin Core).
- [Cardano CIP-30](https://cips.cardano.org/cip/CIP-0030) and
  [CIP-8](https://cips.cardano.org/cip/CIP-0008);
  [EMURGO message signing 1.1.0](https://www.npmjs.com/package/@emurgo/cardano-message-signing-nodejs/v/1.1.0), MIT;
  reuse the already pinned serialization library 17.0.0, MIT.
- Disposable signing fixtures use [ecpair 3.0.2](https://www.npmjs.com/package/ecpair/v/3.0.2)
  and [@bitcoinerlab/secp256k1 1.2.0](https://www.npmjs.com/package/@bitcoinerlab/secp256k1/v/1.2.0), both MIT.
  All installed dependencies retain upstream notices and registry integrity in
  package-lock.json. No independent security audit of this integration is claimed.

Run `node --test utxo-proof.test.mjs enrollment.test.mjs policy-session.test.mjs`
from this directory. Uses fresh disposable keys, including alias, tamper,
wrong signer, network mismatch and single-consumption denial cases.
