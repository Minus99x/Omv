// Reuse the native SDK's Move type parsing/normalization; deliberately support
// simple struct coin types (framework SUI and ordinary non-generic currencies).
import {parseStructTag,normalizeStructTag,normalizeSuiAddress,isValidSuiAddress} from '@mysten/sui/utils';
export const SUI_TYPE=normalizeStructTag('0x2::sui::SUI');
export function coinType(type=SUI_TYPE){
  if(typeof type!=='string'||type.length>256||!/^0x[0-9a-fA-F]{1,64}::[A-Za-z_][A-Za-z_0-9]*::[A-Za-z_][A-Za-z_0-9]*$/.test(type))
    throw Error('Expected simple Move coin type');
  return normalizeStructTag(type);
}
export function vaultCoinType(packageId,type){
  if(!isValidSuiAddress(packageId)||typeof type!=='string')throw Error('Unexpected vault type');
  const tag=parseStructTag(type);
  if(tag.address!==normalizeSuiAddress(packageId)||tag.module!=='omega_policy'||tag.name!=='Vault'||tag.typeParams.length!==1)
    throw Error('Unexpected vault type');
  const parameter=tag.typeParams[0];
  if(typeof parameter!=='object'||parameter.typeParams.length!==0)throw Error('Unsupported vault coin type');
  return coinType(normalizeStructTag(parameter));
}
export const coinObjectType=type=>normalizeStructTag('0x2::coin::Coin<'+coinType(type)+'>');
export const amountLabel=(amount,type=SUI_TYPE)=>coinType(type)===SUI_TYPE?amount+' MIST':amount+' base units of '+coinType(type);
