// Local-only unsigned TVM transaction adapter; TronWeb provides all encoding and signing.
import {TronWeb} from 'tronweb';
const url='http://127.0.0.1:8090';
export const localTron=()=>new TronWeb({fullNode:url,solidityNode:"http://127.0.0.1:8091"});
const normalized=a=>{
 if(typeof a!=='string'||!TronWeb.isAddress(a))throw Error('TRON address required');
 const hex=TronWeb.address.toHex(a).toLowerCase();
 if(hex==='41'+'0'.repeat(40))throw Error('Zero address');
 return TronWeb.address.fromHex(hex);
};
const uint=(a,min=0n,max=2n**64n-1n)=>{
 if(typeof a!=='bigint'||a<min||a>max)throw Error('Invalid integer');
 return a.toString();
};
const feeLimit=500_000_000;
export async function tronPolicyClient({tron,genesisId,artifact,owner,rescue,guardians,threshold,delaySeconds}){
 const guard=async()=>{
  if(tron.fullNode.host!==url||! /^[0-9a-f]{64}$/i.test(genesisId)||(await tron.trx.getBlockByNumber(0)).blockID!==genesisId)
   throw Error('Unexpected isolated ledger');
 };
 await guard();
 owner=normalized(owner);rescue=normalized(rescue);guardians=guardians.map(normalized);
 if(owner===rescue||guardians.includes(owner)||guardians.includes(rescue)||guardians.length>32||
    guardians.length!==new Set(guardians).size||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length)
    throw Error('Invalid policy');
 const delay=uint(delaySeconds,1n);
 const onlyOwner=actor=>{if(normalized(actor)!==owner)throw Error('Owner required')};
 const onlyGuardian=actor=>{if(!guardians.includes(normalized(actor)))throw Error('Guardian required')};
 const trigger=async(actor,vault,method,epoch)=>{
  await guard();const params=epoch===undefined?[]:[{type:'uint256',value:uint(epoch,1n,2n**256n-1n)}];
  const {result,transaction}=await tron.transactionBuilder.triggerSmartContract(normalized(vault),method,
    {feeLimit,callValue:0,txLocal:true},params,normalized(actor));
  if(!result?.result||!transaction)throw Error('Transaction preparation failed');
  return transaction;
 };
 return Object.freeze({
  async enroll(actor,amountSun){await guard();onlyOwner(actor);return tron.transactionBuilder.createSmartContract({
    abi:artifact.abi,bytecode:artifact.bytecode,name:'OmegaTronVault',feeLimit,callValue:Number(uint(amountSun,1n,BigInt(Number.MAX_SAFE_INTEGER))),
    parameters:[rescue,guardians,threshold,delay]},owner)},
  async heartbeat(actor,vault){onlyOwner(actor);return trigger(actor,vault,'heartbeat()')},
  async cancel(actor,vault){onlyOwner(actor);return trigger(actor,vault,'cancel()')},
  async approve(actor,vault,epoch){onlyGuardian(actor);return trigger(actor,vault,'approve(uint256)',epoch)},
  async recover(actor,vault,epoch){return trigger(actor,vault,'recover(uint256)',epoch)}
 });
}
