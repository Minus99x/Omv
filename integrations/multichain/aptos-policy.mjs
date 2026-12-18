// Application adapter over the existing Aptos SDK/Move client. Never deploy,
// sign or submit; the trusted deployment record originates from reviewed code
// and a confirmed publish transaction, not an arbitrary module address.
import {createHash} from 'node:crypto';
import {prepareAptosSignatureReview} from '../aptos/omega_policy/detached-signing.mjs';
import {localPolicyClient,parseLedgerAddress} from '../aptos/omega_policy/client.mjs';
const addr=value=>{
 if(typeof value!=='string'||!/^0x[0-9a-f]{64}$/i.test(value)||/^0x0+$/i.test(value))throw Error('Expected full Aptos address');
 return value.toLowerCase();
};
const hash=value=>typeof value==='string'&&/^0x[0-9a-f]{64}$/.test(value);
const bytecodeSha=value=>{
 if(typeof value!=='string'||!/^0x(?:[0-9a-f]{2})+$/i.test(value))throw Error('Invalid Move bytecode');
 return createHash('sha256').update(Buffer.from(value.slice(2),'hex')).digest('hex');
};
const uint=value=>{
 if(typeof value!=='string'||!/^\d+$/.test(value)||BigInt(value)>=2n**64n)throw Error('Invalid native u64');
 return BigInt(value);
};
export async function openVerifiedAptosPolicy({aptos,moduleAddress,genesisHash,publishHash,moduleSha256}){
 moduleAddress=addr(moduleAddress);
 if(!hash(genesisHash)||!hash(publishHash)||!/^[0-9a-f]{64}$/.test(moduleSha256))throw Error('Invalid deployment scope');
 const low=await localPolicyClient(aptos,moduleAddress);
 const scope=async()=>{
  if(aptos.config?.network!=='local'||aptos.config?.fullnode!=='http://127.0.0.1:8080/v1')
   throw Error('Unexpected isolated endpoint');
  const [ledger,genesis]=await Promise.all([aptos.getLedgerInfo(),aptos.getTransactionByVersion({ledgerVersion:0})]);
  if(ledger.chain_id!==4||genesis.type!=='genesis_transaction'||genesis.hash!==genesisHash)
   throw Error('Unexpected isolated ledger');
  return ledger;
 };
 const verify=async()=>{
  const ledger=await scope(),options={ledgerVersion:ledger.ledger_version};
  const [module,registry,publish]=await Promise.all([
   aptos.getAccountModule({accountAddress:moduleAddress,moduleName:'vault',options}),
   aptos.getAccountResource({accountAddress:moduleAddress,resourceType:'0x1::code::PackageRegistry',options}),
   aptos.getTransactionByHash({transactionHash:publishHash})]);
  const owned=registry.packages?.filter(p=>p.name==='OmegaVaultPolicy')??[];
  if(owned.length!==1||Number(owned[0].upgrade_policy?.policy)!==2||owned[0].modules?.length!==1||
     owned[0].modules[0].name!=='vault'||bytecodeSha(module.bytecode)!==moduleSha256)
    throw Error('Unexpected immutable module');
  if(publish.type!=='user_transaction'||publish.hash!==publishHash||publish.success!==true||parseLedgerAddress(publish.sender)!==moduleAddress||
     !publish.changes?.some(c=>c.type==='write_module'&&parseLedgerAddress(c.address)===moduleAddress&&
      c.data?.abi?.name==='vault'&&bytecodeSha(c.data.bytecode)===moduleSha256))
    throw Error('Publication receipt mismatch');
  await scope();return ledger;
 };
 await verify();
 const status=async(owner,actor)=>{
  owner=addr(owner);actor=addr(actor);
  const ledger=await scope();
  const v=await aptos.view({payload:{function:low.module+'::state',functionArguments:[owner]},options:{ledgerVersion:ledger.ledger_version}});
  if(!Array.isArray(v)||v.length!==9||!Array.isArray(v[1])||!Array.isArray(v[6])||typeof v[8]!=='boolean')
   throw Error('Unexpected vault state');
  const [destination,guardians,threshold,delay,eligibleAt,round,approvals,amount,closed]=[
    parseLedgerAddress(v[0]),v[1].map(parseLedgerAddress),uint(v[2]),uint(v[3]),uint(v[4]),uint(v[5]),v[6].map(parseLedgerAddress),uint(v[7]),v[8]];
  if(destination===owner||guardians.includes(owner)||new Set(guardians).size!==guardians.length||
     threshold<1n||threshold>BigInt(guardians.length)||delay<1n||
     new Set(approvals).size!==approvals.length||approvals.some(a=>!guardians.includes(a))||closed&&amount!==0n)
   throw Error('Invalid native vault state');
  const ledgerSeconds=uint(ledger.ledger_timestamp)/1000000n,eligible=ledgerSeconds>=eligibleAt;
  const role=actor===owner?'owner':guardians.includes(actor)?'guardian':'observer';
  await scope();
  return Object.freeze({owner,destination,guardians:Object.freeze(guardians),threshold,delay,eligibleAt,round,
   approvals:Object.freeze(approvals),amount,closed,eligible,role,approved:approvals.includes(actor),
   recoveryConditionsMet:!closed&&eligible&&BigInt(approvals.length)>=threshold&&amount>0n,
   ledgerVersion:ledger.ledger_version,ledgerSeconds});
 };
 const enrollment=async(owner,policy)=>{await verify();return low.enrollment(owner,policy)};
 const prepare=async(actor,{kind,owner})=>{
   await verify();
   const s=await status(owner,actor);
   if(s.closed)throw Error('Vault closed');
   if(['heartbeat','cancel'].includes(kind)){if(s.role!=='owner')throw Error('Owner required')}
   else if(kind==='approve'){if(s.role!=='guardian'||s.approved||!s.eligible)throw Error('Guardian approval not eligible')}
   else if(kind==='recover'){if(s.role!=='guardian'||!s.recoveryConditionsMet)throw Error('Recovery conditions not met')}
   else throw Error('Unsupported vault action');
   return low.action(actor,{kind,owner,round:s.round});
 };
 const fingerprint=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v)).digest('hex');
 return Object.freeze({module:low.module,status,enrollment,prepare,
   async review(actor,{kind,owner,policy,maxFeeOctas}){
     actor=addr(actor);owner=addr(owner);
     if(kind==='enroll'&&owner!==actor)throw Error('Owner required');
     const scopeId=fingerprint([genesisHash,moduleAddress,publishHash,moduleSha256]);
     // Capture independent policy values; later caller mutation cannot change
     // the exact BCS reviewed or the account whose key is required.
     const config=kind==='enroll'?Object.freeze({...policy,guardians:Object.freeze([...policy.guardians])}):undefined;
     const readState=async()=>{
       const ledger=await verify();
       const account=await aptos.getAccountInfo({accountAddress:actor,options:{ledgerVersion:ledger.ledger_version}});
       let policyState=config;
       if(kind!=='enroll'){
         const s=await status(owner,actor);
         policyState={owner:s.owner,destination:s.destination,guardians:s.guardians,threshold:s.threshold,delay:s.delay,
           eligibleAt:s.eligibleAt,round:s.round,approvals:s.approvals,amount:s.amount,closed:s.closed,role:s.role};
       }
       await scope();
       return {scope:scopeId,authenticationKey:addr(account.authentication_key),sequence:uint(account.sequence_number),
         ledgerSeconds:uint(ledger.ledger_timestamp)/1000000n,policyFingerprint:fingerprint([kind,owner,policyState])};
     };
     const state=await readState();
     const transaction=kind==='enroll'?await enrollment(actor,config):await prepare(actor,{kind,owner});
     return prepareAptosSignatureReview({transaction,actor,state,readState,maxFeeOctas});
   }
 });
}
