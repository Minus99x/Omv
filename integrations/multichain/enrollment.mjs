// One-time wallet key proof for one local enrollment session. Never authorizes a transfer.
// The relying application supplies a trusted origin, network and canonical policy digest.
import {randomBytes} from 'node:crypto';
import {verifyMessage} from 'ethers';
import {Keypair} from '@stellar/stellar-sdk';
import {verifySignature,getPublicKeyFromAddress,signatureBytes} from '@solana/kit';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {checkDestinations} from './destinations.mjs';

export function requestProof({origin, chain, network, address, policyHash}) {
  if (typeof origin !== 'string' || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      typeof network !== 'string' || !/^[a-zA-Z0-9:._-]{1,96}$/.test(network) ||
      typeof policyHash !== 'string' || !/^[a-f0-9]{64}$/.test(policyHash))
    throw new TypeError('Require HTTPS origin, network and 32-byte policy hash');
  const [{canonical}] = checkDestinations([{chain,address}]);
  if (!canonical || !['ethereum','solana','stellar','sui'].includes(chain))
    throw new Error('Unsupported account');
  const expires = Date.now()+300000;
  const message = ['OmegaVault enrollment key proof v1', 'No transfer or recovery authorization',
    origin, chain, network, canonical, policyHash, randomBytes(32).toString('hex'), String(expires)].join('\n');
  const bytes = Buffer.from(message);
  let consumed = false;
  return Object.freeze({message,expires,async consume(signature) {
    if (consumed || Date.now() >= expires) return false;
    let valid = false;
    try {
      switch (chain) {
        case 'ethereum':
          valid = verifyMessage(message,signature) === canonical;
          break;
        case 'solana':
          valid = await verifySignature(await getPublicKeyFromAddress(canonical),signatureBytes(signature),bytes);
          break;
        case 'stellar':
          valid = Keypair.fromPublicKey(canonical).verify(bytes,Buffer.from(signature));
          break;
        case 'sui': {
          const key = await verifyPersonalMessageSignature(bytes,signature,{address:canonical,offline:true});
          valid = key.toSuiAddress() === canonical;
          break;
        }
      }
    } catch { return false; }
    if (!valid || consumed || Date.now() >= expires) return false;
    consumed = true;
    return true;
  }});
}
