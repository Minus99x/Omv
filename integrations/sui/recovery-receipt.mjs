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
  return Object.freeze({kind,chainIdentifier,digest,vault:id,coin,recipient,enrolledMist:String(balance)});
}

// Only present a successful closure after reading effects from the selected ledger.
export async function showClosure(host,...args){
  const view=document.createElement('section');
  view.setAttribute('role','status');
  view.textContent='Checking the local ledger…';
  host.replaceChildren(view);
  try {
    const result=await readClosure(...args);
    const title=document.createElement('strong');
    title.textContent=result.kind==='recover'?'Recovery confirmed':'Cancellation confirmed';
    const list=document.createElement('dl');
    for(const [label,key] of [['Enrolled MIST','enrolledMist'],['Recipient','recipient'],['Vault','vault'],
      ['Coin','coin'],['Transaction','digest'],['Local ledger','chainIdentifier']]){
      const term=document.createElement('dt'), value=document.createElement('dd');
      term.textContent=label;
      value.textContent=result[key];
      value.style.cssText='margin:0 0 12px;overflow-wrap:anywhere;font-family:monospace';
      list.append(term,value);
    }
    view.replaceChildren(title,list);
    return result;
  }catch(error){
    view.textContent='Could not confirm the vault closure. Check the transaction before retrying.';
    throw error;
  }
}
