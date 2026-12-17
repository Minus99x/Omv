import { bcs } from '@mysten/sui/bcs';
import { isValidSuiAddress,normalizeSuiAddress } from '@mysten/sui/utils';

// Move UID and Balance are single-field structs. VecSet preserves vector order.
export const vaultLayout = bcs.struct('Vault', {
  id:bcs.Address, funds:bcs.struct('Coin',{id:bcs.Address, balance:bcs.u64()}),
  owner:bcs.Address, destination:bcs.Address, guardians:bcs.vector(bcs.Address),
  threshold:bcs.u64(), delay_ms:bcs.u64(), eligible_ms:bcs.u64(), round:bcs.u64(),
  approvals:bcs.vector(bcs.Address)
});

// The expected package must come from the application's trusted deployment record.
export async function readVault(client, packageId, id) {
  if (![packageId,id].every(v=>typeof v==='string' && isValidSuiAddress(v))) throw Error('Invalid ID');
  const {object}=await client.getObject({objectId:id, include:{content:true}});
  if (object.type!==normalizeSuiAddress(packageId)+'::omega_policy::Vault' ||
      object.owner.$kind!=='Shared') throw Error('Unexpected vault type or owner');
  const state=vaultLayout.parse(object.content);
  if (state.id!==normalizeSuiAddress(id)) throw Error('Vault ID mismatch');
  return {...state,version:object.version,digest:object.digest};
}
