// Application-facing, unsigned adapter. Never trust a user-entered contract
// address or rely on an unconfirmed RPC call to establish the enrolled policy.
import {TronWeb,utils} from 'tronweb';
import {tronPolicyClient} from './client.mjs';
import {prepareTronDetachedReview} from './detached-review.mjs';
const canon=address=>{
 if(typeof address!=='string'||!TronWeb.isAddress(address))throw Error('Invalid TRON address');
 return TronWeb.address.fromHex(TronWeb.address.toHex(address));
};
const hexAddress=a=>TronWeb.address.toHex(canon(a)).toLowerCase();
const hexWord=a=>BigInt('0x'+hexAddress(a).slice(2));
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const bytes=s=>typeof s==='string'&&/^(?:[a-fA-F0-9]{2})+$/.test(s);
const clean=s=>s.toLowerCase();
const atomic=n=>{if(typeof n==='number'&&!Number.isSafeInteger(n))throw Error('Unsafe ledger integer');return BigInt(n)};
function sameRuntime(artifact,actual){
 if(!bytes(artifact.runtimeBytecode)||!bytes(actual)||actual.length!==artifact.runtimeBytecode.length||
    !artifact.immutableReferences)throw Error('Unexpected runtime bytecode');
 const left=Buffer.from(artifact.runtimeBytecode,'hex'),right=Buffer.from(actual,'hex');
 for(const {start,length} of Object.values(artifact.immutableReferences).flat()){
   if(!Number.isInteger(start)||!Number.isInteger(length)||start<0||length<=0||start+length>left.length)
    throw Error('Invalid compiler immutable references');
   left.fill(0,start,start+length);right.fill(0,start,start+length);
 }
 if(!left.equals(right))throw Error('Unexpected runtime bytecode');
}

// Trusted input is a retained enrollment policy + transaction ID, not the
// contract's mutable RPC ABI. The exact constructor encodes *all* guardians.
export async function openVerifiedTronVault({tron,genesisId,artifact,owner,rescue,guardians,threshold,
  delaySeconds,amountSun,vault,deploymentTxID}){
 owner=canon(owner);rescue=canon(rescue);guardians=guardians.map(canon);vault=canon(vault);
 if(!digest(genesisId)||!digest(deploymentTxID)||!bytes(artifact?.bytecode)||
    typeof amountSun!=='bigint'||amountSun<=0n||amountSun>BigInt(Number.MAX_SAFE_INTEGER)||
    typeof delaySeconds!=='bigint'||delaySeconds<1n)throw Error('Invalid trusted enrollment');
 const low=await tronPolicyClient({tron,genesisId,artifact,owner,rescue,guardians,threshold,delaySeconds});
 const expectedArgs=utils.abi.encodeParamsV2ByABI(artifact.abi.find(x=>x.type==='constructor'),
   [rescue,[...guardians],threshold,delaySeconds.toString()]).replace(/^0x/,'');
 const creation=clean(artifact.bytecode+expectedArgs);
 const guard=async()=>{
  if(tron.fullNode.host!=='http://127.0.0.1:8090'||tron.solidityNode.host!=='http://127.0.0.1:8091'||
     (await tron.trx.getBlockByNumber(0)).blockID!==genesisId)
    throw Error('Unexpected isolated ledger');
 };
 const constant=async(method,parameters=[])=>{
  const r=await tron.transactionBuilder.triggerConfirmedConstantContract(vault,method,{},parameters,owner);
  if(r.result?.result!==true||r.constant_result?.length!==1||!/^[a-fA-F0-9]{64}$/.test(r.constant_result[0]))
    throw Error('Cannot read confirmed vault state: '+method);
  return BigInt('0x'+r.constant_result[0]);
 };
 const hasGuardian=actor=>constant('guardian(address)',[{type:'address',value:actor}]);
 const checkedDeployment=async()=>{
  await guard();
  const [info,tx,contract]=await Promise.all([tron.trx.getTransactionInfo(deploymentTxID),
    tron.trx.getConfirmedTransaction(deploymentTxID),tron.trx.getContractInfo(vault)]);
  if(info.id!==deploymentTxID||info.receipt?.result!=='SUCCESS'||tx.txID!==deploymentTxID||
     tx.ret?.[0]?.contractRet!=='SUCCESS'||canon(info.contract_address)!==vault||
     tx.raw_data?.contract?.length!==1)throw Error('Deployment receipt mismatch');
  const block=await tron.trx.getBlockByNumber(info.blockNumber);
  if(!block.transactions?.some(t=>t.txID===deploymentTxID))throw Error('Deployment inclusion missing');
  const entry=tx.raw_data.contract[0],value=entry.parameter?.value,newContract=value?.new_contract;
  if(entry.type!=='CreateSmartContract'||canon(value.owner_address)!==owner||
     canon(newContract.origin_address)!==owner||atomic(newContract.call_value??0)!==amountSun||
     clean(newContract.bytecode??'')!==creation)throw Error('Deployment policy mismatch');
  sameRuntime(artifact,contract.runtimecode);
  const [o,d,q,delay,...members]=await Promise.all([
   constant('owner()'),constant('rescue()'),constant('threshold()'),constant('inactivity()'),
   ...guardians.map(hasGuardian)]);
  if(o!==hexWord(owner)||d!==hexWord(rescue)||q!==BigInt(threshold)||delay!==delaySeconds||
     members.some(m=>m!==1n))throw Error('Native policy mismatch');
  await guard();return {blockID:block.blockID,blockNumber:info.blockNumber};
 };
 await checkedDeployment();
 const status=async actor=>{
  actor=canon(actor);await guard();
  for(let retry=0;retry<5;retry++){
   const block=await tron.trx.getConfirmedCurrentBlock();
   const [last,epoch,approvals,recovered,cancelled,approvedEpoch,amount]=await Promise.all([
    constant('lastHeartbeat()'),constant('epoch()'),constant('approvals()'),constant('recovered()'),
    constant('cancelled()'),constant('approvedEpoch(address)',[{type:'address',value:actor}]),tron.trx.getBalance(vault)]);
   const end=await tron.trx.getConfirmedCurrentBlock();
   if(block.blockID!==end.blockID)continue;
   await guard();
   const timestamp=atomic(block.block_header.raw_data.timestamp)/1000n;
   if(epoch<1n||approvals>BigInt(guardians.length)||recovered>1n||cancelled>1n||recovered+cancelled>1n)
     throw Error('Unexpected vault state');
   const active=recovered===0n&&cancelled===0n,eligible=timestamp>=last&&timestamp-last>=delaySeconds;
   const role=actor===owner?'owner':guardians.includes(actor)?'guardian':'observer';
   const amountSun=atomic(amount);
   return Object.freeze({vault,owner,rescue,guardianCount:guardians.length,threshold,role,epoch,
    approvals,approved:role==='guardian'&&approvedEpoch===epoch,active,eligible,amountSun,
    recoverable:active&&eligible&&approvals>=BigInt(threshold)&&amountSun>0n,recovered:recovered===1n,
    cancelled:cancelled===1n,ledgerTimestamp:timestamp,eligibleAt:last+delaySeconds,blockID:block.blockID});
  }
  throw Error('Confirmed block changed during status read; retry');
 };
 async function prepare(action,actor){
  await checkedDeployment();
  const s=await status(actor);
  if(!s.active)throw Error('Vault closed');
  switch(action){
   case 'heartbeat':case 'cancel':
     if(s.role!=='owner')throw Error('Owner required');return low[action](actor,vault);
   case 'approve':
     if(s.role!=='guardian'||s.approved||!s.eligible)throw Error('Guardian approval not eligible');
     return low.approve(actor,vault,s.epoch);
   case 'recover':
     if(!s.recoverable)throw Error('Recovery conditions not met');return low.recover(actor,vault,s.epoch);
   default:throw Error('Unsupported vault action');
  }
 }
 return Object.freeze({status,prepare,async review(action,actor){
  actor=canon(actor);
  const start=await status(actor);
  const stateKey=s=>JSON.stringify([s.vault,s.owner,s.rescue,s.role,String(s.epoch),String(s.approvals),s.approved,s.active,s.eligible,String(s.amountSun),s.recoverable,s.recovered,s.cancelled]);
  const original=stateKey(start),transaction=await prepare(action,actor);
  return prepareTronDetachedReview({actor,vault,kind:action,epoch:start.epoch,transaction,genesisId,read:async()=>{
    await checkedDeployment();
    const live=await status(actor);if(stateKey(live)!==original)throw Error('Native vault state changed');
    const account=await tron.trx.getAccount(actor),block=await tron.trx.getCurrentBlock();
    await guard();
    return {genesisId,stateKey:original,account,timestamp:block.block_header.raw_data.timestamp};
  }});
 }});
}
