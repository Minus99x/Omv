import {vaultCoinType,coinType,coinObjectType} from './coin-type.mjs';
import { bcs } from '@mysten/sui/bcs';
import { isValidSuiAddress,normalizeSuiAddress,normalizeStructTag,isValidTransactionDigest } from '@mysten/sui/utils';

// Move UID and Balance are single-field structs. VecSet preserves vector order.
export const coinLayout=bcs.struct('Coin',{id:bcs.Address,balance:bcs.u64()});
export const vaultLayout = bcs.struct('Vault', {
  id:bcs.Address, funds:coinLayout,
  owner:bcs.Address, destination:bcs.Address, guardians:bcs.vector(bcs.Address),
  threshold:bcs.u64(), delay_ms:bcs.u64(), eligible_ms:bcs.u64(), round:bcs.u64(),
  approvals:bcs.vector(bcs.Address)
});

// The expected package must come from the application's trusted deployment record.
export async function readVault(client, packageId, id) {
  if (![packageId,id].every(v=>typeof v==='string' && isValidSuiAddress(v))) throw Error('Invalid ID');
  const {object}=await client.getObject({objectId:id, include:{content:true}});
  const asset=vaultCoinType(packageId,object.type);
  if(object.owner.$kind!=='Shared')throw Error('Unexpected vault type or owner');
  const state=vaultLayout.parse(object.content);
  if (state.id!==normalizeSuiAddress(id)) throw Error('Vault ID mismatch');
  return {...state,coinType:asset,version:object.version,digest:object.digest};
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

// Whole-coin enrollment: independently read the exact owned object/version
// and native type/amount. Its ref is embedded in the signed transaction;
// a mutation after review invalidates the native input version.
export async function readOwnedAssetCoin(client,{chainIdentifier,owner,id,type,amount}){
  if(client.network!=='localnet'||!chainIdentifier||![owner,id].every(isValidSuiAddress)||typeof amount!=='bigint'||amount<1n)
    throw Error('Invalid owned coin scope');
  type=coinType(type);owner=normalizeSuiAddress(owner);id=normalizeSuiAddress(id);
  const scope=async()=>{
    if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)throw Error('Unexpected ledger');
  };
  await scope();
  const {object}=await client.getObject({objectId:id,include:{content:true}});
  if(normalizeStructTag(object.type)!==coinObjectType(type)||
     object.owner?.$kind!=='AddressOwner'||object.owner.AddressOwner!==owner||
     !isValidTransactionDigest(object.digest)||!/^\d+$/.test(String(object.version)))
    throw Error('Unexpected owned coin type, owner or version');
  const parsed=coinLayout.parse(object.content);
  if(parsed.id!==id||BigInt(parsed.balance)!==amount)throw Error('Owned coin ID or amount changed');
  await scope();
  return Object.freeze({objectId:id,version:object.version,digest:object.digest});
}
