// One-time wallet key proof for one local enrollment session. Never authorizes a transfer.
// The relying application supplies a trusted origin, network and canonical policy digest.
import {createHash,randomBytes} from 'node:crypto';
import {deriveAddress,verifyKeypairSignature} from 'xrpl';
import {utils as tron} from 'tronweb';
import {verifyMessage} from 'ethers';
import {Keypair} from '@stellar/stellar-sdk';
import {verifySignature,getPublicKeyFromAddress,signatureBytes} from '@solana/kit';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {checkDestinations} from './destinations.mjs';
import {supportsUtxoProof,verifyBitcoinProof,verifyCardanoProof} from './utxo-proof.mjs';

export function requestProof({origin, chain, network, address, policyHash, policy}) {
  if (typeof origin !== 'string' || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      typeof network !== 'string' || !/^[a-zA-Z0-9:._-]{1,96}$/.test(network) ||
      typeof policyHash !== 'string' || !/^[a-f0-9]{64}$/.test(policyHash))
    throw new TypeError('Require HTTPS origin, network and 32-byte policy hash');
  const [{canonical}] = checkDestinations([{chain,address}]);
  if (!canonical || (!['ethereum','solana','stellar','sui','xrpl','tron','xdc'].includes(chain) &&
      !supportsUtxoProof(chain,network,canonical)))
    throw new Error('Unsupported account');
  const review = [];
  if (policy !== undefined) {
    const serialized = JSON.stringify(policy);
    const hash = createHash('sha256').update('OmegaVault enrollment v1\n').update(serialized).digest('hex');
    if (hash !== policyHash) throw Error('Policy digest mismatch');
    const bound = JSON.parse(serialized);
    const role = canonical === bound.owner ? 'owner' : 'guardian';
    if (bound.chain !== chain || bound.network !== network ||
        (role === 'guardian' && !bound.guardians.includes(canonical)))
      throw Error('Policy participant mismatch');
    review.push('Signing role ' + role, 'Enrollment policy ' + serialized);
  }
  const expires = Date.now()+300000;
  const message = ['OmegaVault enrollment key proof v1', 'No transfer or recovery authorization',
    origin, chain, network, canonical, ...review, policyHash, randomBytes(32).toString('hex'), String(expires)].join('\n');
  const bytes = Buffer.from(message);
  let consumed = false;
  return Object.freeze({message,expires,async consume(signature) {
    if (consumed || Date.now() >= expires) return false;
    let valid = false;
    try {
      switch (chain) {
        case 'bitcoin':
          valid=verifyBitcoinProof(canonical,message,signature);
          break;
        case 'cardano':
          valid=verifyCardanoProof(canonical,bytes,signature);
          break;
        case 'xrpl': {
          const {publicKey,signature:hex}=signature;
          valid = typeof publicKey === 'string' && typeof hex === 'string' &&
            /^(ED|02|03)[0-9A-F]{64}$/i.test(publicKey) &&
            /^(?:[0-9A-F]{2}){64,72}$/i.test(hex) &&
            deriveAddress(publicKey) === canonical &&
            verifyKeypairSignature(bytes.toString('hex'),hex,publicKey);
          break;
        }
        case 'tron':
          valid = tron.message.verifyMessage(message,signature) === canonical;
          break;
        case 'xdc':
          valid = verifyMessage(message,signature).slice(2).toLowerCase() === canonical.slice(3);
          break;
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
