import { buildSignatureBytes, EthSafeSignature } from '@safe-global/protocol-kit';
import { Interface, getAddress, isHexString, ZeroAddress } from 'ethers';
import erc1271 from '@openzeppelin/contracts/build/contracts/IERC1271.json' with {type:'json'};

const abi = new Interface(erc1271.abi);
// Prepare an eth_call for a deployed ERC-1271 Safe. No signing or submission.
// Inputs must already be Safe message signatures for this account and chain.
export function safeSignatureQuery(safe, digest, signatures) {
  const to = getAddress(safe);
  if (to === ZeroAddress || !isHexString(digest, 32) || !Array.isArray(signatures) || !signatures.length)
    throw new Error('Invalid Safe signature query');
  const owners = new Set();
  const parts = signatures.map(({owner, signature}) => {
    const signer = getAddress(owner);
    if (owners.has(signer) || signer === ZeroAddress || !isHexString(signature, 65) ||
        !/1[bBcC]$/.test(signature)) throw new Error('Expected distinct owners and ECDSA signatures');
    owners.add(signer);
    return new EthSafeSignature(signer, signature);
  });
  return {to, data:abi.encodeFunctionData('isValidSignature', [digest, buildSignatureBytes(parts)])};
}
