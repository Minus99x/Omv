// Local regtest only. Reuse bitcoinjs-lib PSBT and native secp256k1 verification.
// The wallet's reviewed destination is NOT a Bitcoin consensus covenant.
import {Psbt,Transaction,networks,payments,address,script} from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';
const regtest=networks.regtest;
const bytes=s=>Buffer.from(s,'hex');
const hex=b=>Buffer.from(b).toString('hex');
const same=(a,b)=>Buffer.from(a).equals(Buffer.from(b));
const exact=(x,n)=>typeof x==='string'&&x.length===n*2&&/^[0-9a-f]+$/.test(x);
export const REGTEST_GENESIS='0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206';
export function prepareBitcoinPsbtReview({psbt,genesis,txid,vout,valueSatoshis,inputScript,target,feeSatoshis,sequence,publicKey}){
  if(genesis!==REGTEST_GENESIS||!exact(txid,32)||!exact(publicKey,33)||!ecc.isPoint(bytes(publicKey))||
    !Number.isSafeInteger(vout)||vout<0||!Number.isSafeInteger(sequence)||sequence<0||sequence>0xffffffff||
    typeof valueSatoshis!=='bigint'||typeof feeSatoshis!=='bigint'||feeSatoshis<1n||feeSatoshis>=valueSatoshis||
    typeof inputScript!=='string'||!exact(inputScript,34)||!inputScript.startsWith('0020')||
    typeof psbt!=='string'||psbt.length>200000)throw Error('Invalid reviewed Bitcoin policy scope');
  const original=Psbt.fromBase64(psbt,{network:regtest});
  const [i]=original.txInputs,[o]=original.txOutputs,[metadata]=original.data.inputs;
  const targetScript=address.toOutputScript(target,regtest);
  if(original.version!==2||original.locktime!==0||original.txInputs.length!==1||original.txOutputs.length!==1||
    hex(Buffer.from(i.hash).reverse())!==txid||i.index!==vout||i.sequence!==sequence||
    !same(o.script,targetScript)||o.value!==valueSatoshis-feeSatoshis||
    !metadata.witnessScript||!metadata.witnessUtxo||metadata.witnessUtxo.value!==valueSatoshis||
    !same(metadata.witnessUtxo.script,bytes(inputScript))||
    !same(payments.p2wsh({redeem:{output:metadata.witnessScript},network:regtest}).output,bytes(inputScript))||
    !script.decompile(metadata.witnessScript)?.some(x=>typeof x!=='number'&&same(x,bytes(publicKey)))||
    metadata.partialSig?.length||metadata.finalScriptSig||metadata.finalScriptWitness||
    (metadata.sighashType!==undefined&&metadata.sighashType!==Transaction.SIGHASH_ALL))
    throw Error('PSBT differs from reviewed outpoint, policy or payout');
  if(metadata.nonWitnessUtxo){
    const previous=Transaction.fromBuffer(metadata.nonWitnessUtxo),out=previous.outs[vout];
    if(previous.getId()!==txid||!out||out.value!==valueSatoshis||!same(out.script,bytes(inputScript)))
      throw Error('Previous transaction mismatch');
  }
  // Rebuild only the reviewed fields. No outside global xpub, proprietary data,
  // extra input authority or preexisting signatures may influence the signer.
  const clean=new Psbt({network:regtest});
  clean.setVersion(2);clean.setLocktime(0);
  clean.addInput({hash:txid,index:vout,sequence,witnessUtxo:{script:bytes(inputScript),value:valueSatoshis},
    witnessScript:metadata.witnessScript,sighashType:Transaction.SIGHASH_ALL});
  clean.addOutput({script:targetScript,value:valueSatoshis-feeSatoshis});
  const request=Object.freeze({genesis,psbt:clean.toBase64(),txid,vout,sequence,publicKey,target,
    valueSatoshis:String(valueSatoshis),feeSatoshis:String(feeSatoshis)});
  let active=true;
  return Object.freeze({request,cancel(){active=false;},accept(response){
    if(!active||response?.psbt!==request.psbt||response.publicKey!==publicKey||
      typeof response.signature!=='string'||! /^[0-9a-f]{18,146}$/.test(response.signature)||response.signature.length%2)
      throw Error('Changed, closed or wrong-signer Bitcoin review');
    const signature=bytes(response.signature);
    if(script.signature.decode(signature).hashType!==Transaction.SIGHASH_ALL)throw Error('Unexpected signature hash mode');
    const signed=Psbt.fromBase64(request.psbt,{network:regtest});
    signed.updateInput(0,{partialSig:[{pubkey:bytes(publicKey),signature}]});
    if(!signed.validateSignaturesOfInput(0,(pubkey,hash,sig)=>ecc.verify(hash,pubkey,sig),bytes(publicKey)))
      throw Error('Invalid native Bitcoin signature');
    active=false;return signed.toBase64();
  }});
}
