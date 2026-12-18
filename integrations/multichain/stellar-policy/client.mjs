// Unsigned Soroban operations for the native policy; RPC simulation, auth
// signatures, fee payment and submission remain explicit caller responsibilities.
import {Address,Contract,nativeToScVal,StrKey} from '@stellar/stellar-sdk';
const address=value=>{if(typeof value!=='string'||(!StrKey.isValidEd25519PublicKey(value)&&!StrKey.isValidContract(value)))throw Error('Expected Stellar account or contract address');return Address.fromString(value).toScVal()};
const u64=(value,min=0n)=>{if(typeof value!=='bigint'||value<min||value>=2n**64n)throw Error('Expected u64 bigint');return nativeToScVal(value,{type:'u64'})};
const i128=value=>{if(typeof value!=='bigint'||value<=0n||value>=2n**127n)throw Error('Expected positive i128 bigint');return nativeToScVal(value,{type:'i128'})};
export function policyClient(contractId){
 if(!StrKey.isValidContract(contractId))throw Error('Expected contract address');
 const contract=new Contract(contractId);
 return Object.freeze({
  enrollment(owner,{destination,guardians,threshold,delaySeconds,principalStroops}){
   if(!Array.isArray(guardians)||guardians.length>32||new Set(guardians).size!==guardians.length||guardians.includes(owner)||guardians.includes(contractId)||owner===contractId||destination===contractId||owner===destination||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length)throw Error('Invalid policy scope');
   return contract.call('enroll',address(owner),address(destination),nativeToScVal(guardians.map(address)),nativeToScVal(threshold,{type:'u32'}),u64(delaySeconds,1n),i128(principalStroops));
  },
  action(actor,{kind,round}){
   if(!['heartbeat','approve','recover','cancel'].includes(kind))throw Error('Unsupported action');
   return contract.call(kind,address(actor),u64(round));
  },
  state(){return contract.call('state')},
 });
}
