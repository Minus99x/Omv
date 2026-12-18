// One-time wallet key proof for one local enrollment session. Never authorizes a transfer.
// The relying application supplies a trusted origin, network and canonical policy digest.
import {requestProofCore} from '../sui/enrollment-core.mjs';
import {deriveAddress,verifyKeypairSignature} from 'xrpl';
import {utils as tron} from 'tronweb';
import {verifyMessage} from 'ethers';
import {Keypair} from '@stellar/stellar-sdk';
import {verifySignature,getPublicKeyFromAddress,signatureBytes} from '@solana/kit';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {checkDestinations} from './destinations.mjs';
import {verifyAptosProof} from './aptos-native.mjs';
import {verifyPolkadotProof} from './substrate-native.mjs';
import {supportsUtxoProof,verifyBitcoinProof,verifyCardanoProof} from './utxo-proof.mjs';

export function requestProof({origin, chain, network, address, policyHash, policy}) {
  const [{canonical}] = checkDestinations([{chain,address}]);
  if (!canonical || (!['ethereum','solana','stellar','sui','xrpl','tron','xdc','aptos','polkadot'].includes(chain) &&
      !supportsUtxoProof(chain,network,canonical)))
    throw new Error('Unsupported account');
  return requestProofCore({origin,chain,network,canonical,policyHash,policy},async({bytes,message,signature})=>{
    let valid=false;
      switch (chain) {
        case 'aptos':
          valid=verifyAptosProof(canonical,bytes,signature);
          break;
        case 'polkadot':
          valid=await verifyPolkadotProof(canonical,bytes,signature);
          break;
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
    return valid;
  });
}
