// Bounded read-only discovery through the pinned SDK; no signer or write access.
import {coinType,coinObjectType,SUI_TYPE} from './coin-type.mjs';
import {isValidSuiAddress,normalizeSuiAddress,normalizeStructTag,isValidTransactionDigest} from '@mysten/sui/utils';

export async function listOwnedAssetCoins(client,{chainIdentifier,owner,type}){
  if(client.network!=='localnet'||!chainIdentifier||!isValidSuiAddress(owner))
    throw Error('Unexpected discovery scope');
  type=coinType(type);owner=normalizeSuiAddress(owner);
  if(type===SUI_TYPE)throw Error('Use the SUI gas-split path');
  const scope=async()=>{if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)throw Error('Unexpected ledger');};
  await scope();
  const limit=20,page=await client.listCoins({owner,coinType:type,limit});
  if(!Array.isArray(page.objects)||page.objects.length>limit||typeof page.hasNextPage!=='boolean')throw Error('Invalid coin page');
  const seen=new Set(),coins=[];
  for(const c of page.objects){
    if(!isValidSuiAddress(c.objectId)||normalizeSuiAddress(c.objectId)!==c.objectId||
      seen.has(c.objectId)||c.owner?.$kind!=='AddressOwner'||c.owner.AddressOwner!==owner||
      normalizeStructTag(c.type)!==coinObjectType(type)||!isValidTransactionDigest(c.digest)||
      !/^[1-9][0-9]*$/.test(c.version)||!/^(0|[1-9][0-9]*)$/.test(c.balance)||BigInt(c.balance)>=2n**64n)
      throw Error('Invalid coin result');
    seen.add(c.objectId);
    if(BigInt(c.balance)>0n)coins.push(Object.freeze({id:c.objectId,amount:c.balance,type}));
  }
  await scope();
  return Object.freeze({coins:Object.freeze(coins),more:page.hasNextPage});
}
