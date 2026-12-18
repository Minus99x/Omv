// SDK-native transaction instructions for the OmegaVault SBF ABI.
// No keys are stored and nothing is signed or broadcast by this module.
import {AccountRole,getAddressEncoder} from '@solana/kit';
import {getCreateAccountInstruction} from '@solana-program/system';
export const VAULT_SIZE=614n;
const addr=x=>Buffer.from(getAddressEncoder().encode(x));
const u64=v=>{const a=Buffer.alloc(8);a.writeBigUInt64LE(BigInt(v));return a};
const u32=v=>{const a=Buffer.alloc(4);a.writeUInt32LE(v);return a};
export function encodeEnrollment({destination,guardians,threshold,delaySeconds,principal}){
  if(!Array.isArray(guardians)||guardians.length>16||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length||
    BigInt(delaySeconds)<1n||BigInt(principal)<1n)throw Error('Invalid policy');
  return Buffer.concat([Buffer.from([0]),addr(destination),u32(guardians.length),...guardians.map(addr),Buffer.from([threshold]),u64(delaySeconds),u64(principal)]);
}
export function encodeAction(kind,round){
  if(!Number.isInteger(kind)||kind<1||kind>4)throw Error('Invalid policy action');
  return Buffer.concat([Buffer.from([kind]),u64(round)]);
}
export function policyInstruction({programAddress,vault,actor,data,destination,initial=false}){
  const vaultAddress=typeof vault==='string'?vault:vault.address;
  if(initial&&typeof vault==='string')throw Error('Enrollment vault signer required');
  return {programAddress,accounts:[
    initial?{address:vaultAddress,role:AccountRole.WRITABLE_SIGNER,signer:vault}:{address:vaultAddress,role:AccountRole.WRITABLE},
    {address:actor.address,role:AccountRole.READONLY_SIGNER,signer:actor},
    ...(destination?[{address:destination,role:AccountRole.WRITABLE}]:[])],data};
}
export function prepareEnrollment({programAddress,owner,vault,destination,guardians,threshold,delaySeconds,principal,rentReserve}){
  if(new Set(guardians).size!==guardians.length||guardians.includes(owner.address)||destination===owner.address||
     destination===vault.address||guardians.includes(vault.address)||BigInt(rentReserve)<1n)throw Error('Invalid policy scope');
  const data=encodeEnrollment({destination,guardians,threshold,delaySeconds,principal});
  return [
    getCreateAccountInstruction({payer:owner,newAccount:vault,space:VAULT_SIZE,lamports:BigInt(rentReserve)+BigInt(principal),programAddress}),
    policyInstruction({programAddress,vault,actor:owner,data,initial:true})];
}
