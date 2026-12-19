// Atomic immutable publication and independently read deployment evidence.
// The audited policy bytes/hash are selected by the trusted local host, not by a wallet.
import {createHash} from 'node:crypto';
import {Transaction} from '@mysten/sui/transactions';
import {fromBase64,toBase64,normalizeSuiAddress,isValidSuiAddress} from '@mysten/sui/utils';

const dependencies=['0x1','0x2'].map(s=>normalizeSuiAddress(s));
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export function immutablePublication(moduleBytes){
  if(!(moduleBytes instanceof Uint8Array)||!moduleBytes.length)throw Error('Reviewed module bytes required');
  const transaction=new Transaction();
  const [cap]=transaction.publish({modules:[toBase64(moduleBytes)],dependencies});
  // No UpgradeCap may leave this PTB; use Sui's native cap destruction.
  transaction.moveCall({target:'0x2::package::make_immutable',arguments:[cap]});
  return Object.freeze({transaction,moduleSha256:sha256(moduleBytes)});
}
export async function verifyImmutableDeployment(client,{chainIdentifier,packageId,publishDigest,moduleSha256}){
  if(client.network!=='localnet'||!chainIdentifier||!isValidSuiAddress(packageId)||
      typeof publishDigest!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{30,50}$/.test(publishDigest)||
      typeof moduleSha256!=='string'||!/^[0-9a-f]{64}$/.test(moduleSha256))
    throw Error('Invalid immutable deployment scope');
  const scope=async()=>{
    if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)throw Error('Unexpected ledger');
  };
  await scope();
  const result=await client.getTransaction({digest:publishDigest,include:{bcs:true,effects:true}});
  const receipt=result.Transaction;
  if(result.$kind!=='Transaction'||receipt?.digest!==publishDigest||
      receipt.effects?.transactionDigest!==publishDigest||receipt.status?.success!==true||
      receipt.effects.status?.success!==true||!(receipt.bcs instanceof Uint8Array))
    throw Error('Immutable publication receipt not confirmed');
  const transaction=Transaction.from(receipt.bcs);
  if(await transaction.getDigest()!==publishDigest)throw Error('Publication data digest mismatch');
  const {commands,inputs}=transaction.getData(),publish=commands[0]?.Publish,seal=commands[1]?.MoveCall;
  const cap=seal?.arguments?.[0];
  if(inputs.length!==0||commands.length!==2||!publish||publish.modules.length!==1||
      sha256(fromBase64(publish.modules[0]))!==moduleSha256||
      JSON.stringify(publish.dependencies)!==JSON.stringify(dependencies)||
      seal?.package!==normalizeSuiAddress('0x2')||seal.module!=='package'||seal.function!=='make_immutable'||
      seal.typeArguments.length!==0||seal.arguments.length!==1||
      !(cap?.$kind==='Result'&&cap.Result===0||cap?.$kind==='NestedResult'&&cap.NestedResult[0]===0&&cap.NestedResult[1]===0))
    throw Error('Expected reviewed atomic immutable publication');
  const writes=receipt.effects.changedObjects.filter(o=>o.outputState==='PackageWrite');
  if(writes.length!==1||writes[0].objectId!==normalizeSuiAddress(packageId))
    throw Error('Publication package mismatch');
  await scope();
  return Object.freeze({chainIdentifier,packageId:normalizeSuiAddress(packageId),publishDigest,moduleSha256,immutable:true});
}
