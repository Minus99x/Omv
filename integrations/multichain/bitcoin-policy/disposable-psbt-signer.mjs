// Test-only independent SDK signer. Random keys stay in a separate process.
// No private descriptors, private keys or wallet files cross the review boundary.
import {createInterface} from 'node:readline';
import {Psbt,networks,Transaction,payments} from 'bitcoinjs-lib';
import {ECPairFactory} from 'ecpair';
import * as ecc from '@bitcoinerlab/secp256k1';
import {REGTEST_GENESIS} from './psbt-review.mjs';
const ECPair=ECPairFactory(ecc),keys=Array.from({length:4},()=>ECPair.makeRandom({network:networks.regtest}));
const hex=x=>Buffer.from(x).toString('hex');
console.log(JSON.stringify({keys:keys.map(k=>hex(k.publicKey)),ownerAddress:payments.p2wpkh({pubkey:keys[0].publicKey,network:networks.regtest}).address}));
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  try{
    const {index,request}=JSON.parse(line),key=keys[index];
    if(!key||request.genesis!==REGTEST_GENESIS||request.publicKey!==hex(key.publicKey))throw Error('Unknown signer or chain');
    const p=Psbt.fromBase64(request.psbt,{network:networks.regtest});
    p.signInput(0,key,[Transaction.SIGHASH_ALL]);
    const sig=p.data.inputs[0].partialSig[0];
    console.log(JSON.stringify({psbt:request.psbt,publicKey:hex(sig.pubkey),signature:hex(sig.signature)}));
  }catch(error){console.log(JSON.stringify({error:String(error.message).slice(0,200)}));}
}
