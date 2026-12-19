import {SUI_TYPE,coinType,vaultCoinType,coinObjectType} from './coin-type.mjs';
import {GrpcTypes} from '@mysten/sui/grpc';
import {isValidSuiAddress,isValidTransactionDigest,normalizeStructTag,normalizeSuiAddress} from '@mysten/sui/utils';
import {vaultLayout,coinLayout} from './vault-state.mjs';

const ownerKind=GrpcTypes.Owner_OwnerKind;
async function historicalObject(client,id,version,digest){
  if(!version||!isValidTransactionDigest(digest??''))throw Error('Missing object version or digest');
  const {response}=await client.ledgerService.getObject({objectId:id,version:BigInt(version),
    readMask:{paths:['object_id','version','digest','owner','object_type','contents','previous_transaction']}});
  const object=response.object;
  if(!object||object.objectId!==id||object.version?.toString()!==version||object.digest!==digest||
     !object.contents?.value)throw Error('Historical object mismatch');
  return object;
}

// Recover the receipt even after reload/disconnect, without a cached snapshot
// or a signing wallet. Query the exact object versions referenced by successful
// ledger effects; never substitute the latest object for the historical one.
export async function readHistoricalClosure(client,chainIdentifier,packageId,vaultId,digest){
  if(client.network!=='localnet'||!chainIdentifier||![packageId,vaultId].every(isValidSuiAddress)||
     !isValidTransactionDigest(digest))throw Error('Invalid receipt scope');
  const id=normalizeSuiAddress(vaultId),pkg=normalizeSuiAddress(packageId);
  if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)throw Error('Ledger mismatch');
  const result=await client.getTransaction({digest,include:{effects:true}});
  const tx=result.Transaction,effects=tx?.effects;
  if(result.$kind!=='Transaction'||tx.digest!==digest||!tx.status?.success||
     effects?.transactionDigest!==digest||!effects.status?.success)throw Error('Unconfirmed transaction');
  const deleted=effects.changedObjects.find(c=>c.objectId===id);
  if(deleted?.idOperation!=='Deleted'||deleted.inputState!=='Exists'||deleted.outputState!=='DoesNotExist'||
     deleted.inputOwner?.$kind!=='Shared')throw Error('No consumed vault in transaction');
  const prior=await historicalObject(client,id,deleted.inputVersion,deleted.inputDigest);
  const asset=vaultCoinType(pkg,prior.objectType);
  if(prior.owner?.kind!==ownerKind.SHARED)
    throw Error('Unexpected historical vault type or owner');
  const state=vaultLayout.parse(prior.contents.value);
  if(state.id!==id||state.owner===state.destination||BigInt(state.funds.balance)<=0n)throw Error('Invalid historical vault');
  const payout=effects.changedObjects.find(c=>c.objectId===state.funds.id);
  if(payout?.outputState!=='ObjectWrite'||payout.outputOwner?.$kind!=='AddressOwner')throw Error('No vault payout');
  const recipient=payout.outputOwner.AddressOwner;
  const kind=recipient===state.destination?'recover':recipient===state.owner?'cancel':null;
  if(!kind)throw Error('Vault payout mismatch');
  const coin=await historicalObject(client,state.funds.id,payout.outputVersion,payout.outputDigest);
  if(normalizeStructTag(coin.objectType)!==coinObjectType(asset)||
     coin.owner?.kind!==ownerKind.ADDRESS||coin.owner.address!==recipient||coin.previousTransaction!==digest)
    throw Error('Payout object mismatch');
  const funds=coinLayout.parse(coin.contents.value);
  if(funds.id!==state.funds.id||funds.balance!==state.funds.balance||
     (await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)throw Error('Payout amount or ledger mismatch');
  return Object.freeze({kind,chainIdentifier,digest,vault:id,coin:funds.id,recipient,coinType:asset,enrolledBaseUnits:funds.balance,...(asset===SUI_TYPE?{enrolledMist:funds.balance}:{}),
    vaultVersion:deleted.inputVersion,coinVersion:payout.outputVersion});
}

// Supply the trusted pre-execution readVault snapshot and reviewed transaction digest.
export async function readClosure(client,chainIdentifier,digest,state,kind){
  if(client.network!=='localnet'||!chainIdentifier||!digest||!['recover','cancel'].includes(kind))
    throw Error('Missing local review');
  const {id,owner,destination,funds:{id:coin,balance}}=state;
  const recipient=kind==='recover'?destination:owner;
  if(!id||!coin||!recipient||BigInt(balance)<=0n) throw Error('Invalid vault snapshot');
  const response=await client.getTransaction({digest,include:{effects:true}});
  const tx=response.Transaction;
  const effects=tx?.effects;
  if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier ||
    response.$kind!=='Transaction'||tx?.digest!==digest||!tx.status?.success||
    effects?.transactionDigest!==digest||!effects.status?.success)
    throw Error('Unconfirmed transaction');
  const changes=effects.changedObjects;
  if(!changes.some(c=>c.objectId===id && c.idOperation==='Deleted') ||
     !changes.some(c=>c.objectId===coin && c.outputOwner?.$kind==='AddressOwner' &&
       c.outputOwner.AddressOwner===recipient))
    throw Error('Vault or payout mismatch');
  const asset=coinType(state.coinType);
  return Object.freeze({kind,chainIdentifier,digest,vault:id,coin,recipient,coinType:asset,enrolledBaseUnits:String(balance),...(asset===SUI_TYPE?{enrolledMist:String(balance)}:{})});
}

// Only present a successful closure after reading effects from the selected ledger.
export async function showClosure(host,...args){
  const view=document.createElement('section');
  view.setAttribute('role','status');
  view.textContent='Checking the local ledger…';
  host.replaceChildren(view);
  try {
    const result=await readClosure(...args);
    renderClosure(view,result);
    return result;
  }catch(error){
    view.textContent='Could not confirm the vault closure. Check the transaction before retrying.';
    throw error;
  }
}

export function renderClosure(view,result){
  const title=document.createElement('strong');
    title.textContent=result.kind==='recover'?'Recovery confirmed':'Cancellation confirmed';
    const list=document.createElement('dl');
    const asset=coinType(result.coinType);
  for(const [label,key] of [[asset===SUI_TYPE?'Enrolled MIST':'Enrolled base units','enrolledBaseUnits'],['Coin type','coinType'],['Recipient','recipient'],['Vault','vault'],
      ['Coin','coin'],['Transaction','digest'],['Local ledger','chainIdentifier']]){
      const term=document.createElement('dt'), value=document.createElement('dd');
      term.textContent=label;
      value.textContent=result[key]??(key==='enrolledBaseUnits'?result.enrolledMist:asset);
      value.style.cssText='margin:0 0 12px;overflow-wrap:anywhere;font-family:monospace';
      list.append(term,value);
    }
    if(result.vaultVersion){
      const historical=document.createElement('p');historical.textContent='Historical ledger receipt — not the current coin balance or ownership.';
      view.replaceChildren(title,historical,list);
    }else view.replaceChildren(title,list);
}
