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

// A read-only snapshot of the on-chain Clock and actual approvals. Never use
// browser wall-clock time to declare an inactivity threshold satisfied.
const clockId=normalizeSuiAddress('0x6');
const clockLayout=bcs.struct('Clock',{id:bcs.Address,timestamp_ms:bcs.u64()});
export async function readVaultStatus(client,packageId,id,account,chainIdentifier){
  if(client.network!=='localnet'||!chainIdentifier||!isValidSuiAddress(account)||
    (await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)
    throw Error('Unexpected ledger or account');
  const state=await readVault(client,packageId,id);
  const {object}=await client.getObject({objectId:clockId,include:{content:true}});
  const [clockPackage,module,name]=object.type.split('::');
  if(normalizeSuiAddress(clockPackage)!==normalizeSuiAddress('0x2')||module!=='clock'||name!=='Clock'||
     object.owner.$kind!=='Shared')throw Error('Unexpected Clock');
  const clock=clockLayout.parse(object.content);
  if(clock.id!==clockId||(await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)
    throw Error('Clock or ledger mismatch');
  const actor=normalizeSuiAddress(account);
  const eligible=BigInt(clock.timestamp_ms)>=BigInt(state.eligible_ms);
  const quorum=BigInt(state.approvals.length)>=BigInt(state.threshold);
  const role=state.owner===actor?'Owner':state.guardians.includes(actor)?'Guardian':'Observer';
  return Object.freeze({state,clockMs:clock.timestamp_ms,eligible,quorum,role,approved:state.approvals.includes(actor),
    recoverable:eligible&&quorum});
}
