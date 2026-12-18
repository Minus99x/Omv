import {prepareCosmosDirectReview} from './direct-review.mjs';
// Native Cosmos/wasmd application review over the pinned upstream CosmJS
// client. The caller supplies a trusted exact local deployment record.
// This module neither holds keys nor signs/broadcasts.
import {CosmWasmClient} from '@cosmjs/cosmwasm-stargate';
import {fromBech32,toBech32} from '@cosmjs/encoding';
import {MsgExecuteContract} from 'cosmjs-types/cosmwasm/wasm/v1/tx.js';
import {createHash} from 'node:crypto';
import {localEndpoint} from './transfer.mjs';

const addr=value=>{
 if(typeof value!=='string')throw Error('Cosmos address required');
 const {prefix,data}=fromBech32(value,90);
 if(prefix!=='cosmos'||![20,32].includes(data.length)||toBech32(prefix,data,90)!==value)throw Error('Invalid Cosmos address');
 return value;
};
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value);
const integer=value=>{if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid native integer');return value};
const amount=value=>{if(typeof value!=='string'||!/^\d+$/.test(value))throw Error('Invalid native amount');return BigInt(value)};
const sameList=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
export async function openVerifiedCosmosVault({endpoint,chainId,firstBlockId,codeSha256,contract,owner,destination,
 guardians,threshold,delaySeconds,denom,principal}){
 const rpc=localEndpoint(endpoint);
 if(rpc!=='http://127.0.0.1:27757'||chainId!=='ov-cosmos-policy-local-1'||!digest(firstBlockId)||!digest(codeSha256))
  throw Error('Unexpected disposable scope');
 contract=addr(contract);owner=addr(owner);destination=addr(destination);guardians=guardians.map(addr);
 if(owner===destination||destination===contract||guardians.includes(owner)||guardians.includes(contract)||
    new Set(guardians).size!==guardians.length||guardians.length>32||integer(threshold)<1||threshold>guardians.length||
    integer(delaySeconds)<1||denom!=='stake'||amount(principal)<1n)throw Error('Invalid policy');
 const client=await CosmWasmClient.connect(rpc);
 let disposed=false;
 const guard=async()=>{
  if(disposed)throw Error('Vault client closed');
  const [id,block]=await Promise.all([client.getChainId(),client.getBlock(1)]);
  if(id!==chainId||block.header.chainId!==chainId||block.header.height!==1||block.id.toLowerCase()!==firstBlockId.toLowerCase())
   throw Error('Unexpected isolated ledger');
 };
 const verify=async()=>{
  await guard();
  const c=await client.getContract(contract);
  if(c.address!==contract||c.creator!==owner||c.admin)throw Error('Unexpected contract or migration authority');
  const code=await client.getCodeDetails(c.codeId);
  if(code.checksum.toLowerCase()!==codeSha256.toLowerCase()||
     createHash('sha256').update(code.data).digest('hex')!==codeSha256.toLowerCase())
   throw Error('Unexpected native code checksum');
  await guard();
 };
 const status=async actor=>{
  actor=addr(actor);await guard();
  for(let retry=0;retry<5;retry++){
   const block=await client.getBlock();
   const [state,balance]=await Promise.all([client.queryContractSmart(contract,{policy:{}}),client.getBalance(contract,denom)]);
   const after=await client.getBlock();
   if(block.id!==after.id)continue;
   if(state.owner!==owner||state.destination!==destination||!sameList(state.guardians,guardians)||
      state.threshold!==threshold||state.delay_seconds!==delaySeconds||state.funds?.denom!==denom||
      state.funds.amount!==principal||balance.denom!==denom||typeof state.closed!=='boolean'||
      !Array.isArray(state.approvals)||new Set(state.approvals).size!==state.approvals.length||
      state.approvals.some(a=>!guardians.includes(a)))throw Error('Native vault policy mismatch');
   const timestamp=integer(Math.floor(Date.parse(block.header.time)/1000)),eligibleAt=integer(state.eligible_at),
    round=integer(state.round),funds=amount(balance.amount),role=actor===owner?'owner':guardians.includes(actor)?'guardian':'observer';
   if(!state.closed&&funds<amount(principal))throw Error('Native vault balance below recorded principal');
   await guard();
   return Object.freeze({contract,owner,destination,guardians:Object.freeze([...guardians]),threshold,delaySeconds,role,round,
    approvals:Object.freeze([...state.approvals]),approved:state.approvals.includes(actor),eligibleAt,
    eligible:timestamp>=eligibleAt,closed:state.closed,principal:amount(principal),balance:funds,denom,
    recoveryConditionsMet:!state.closed&&timestamp>=eligibleAt&&state.approvals.length>=threshold,
    blockId:block.id,height:block.header.height});
  }
  throw Error('Block advanced during status read; retry');
 };
 try{
  await verify();await status(owner);
  function message(kind,actor,s){
   if(s.closed)throw Error('Vault closed');
   if(['heartbeat','cancel'].includes(kind)){if(s.role!=='owner')throw Error('Owner required')}
   else if(kind==='approve'){if(s.role!=='guardian'||s.approved||!s.eligible)throw Error('Guardian approval not eligible')}
   else if(kind==='recover'){if(s.role!=='guardian'||!s.recoveryConditionsMet)throw Error('Recovery conditions not met')}
   else throw Error('Unsupported vault action');
   return {typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:MsgExecuteContract.fromPartial({
     sender:actor,contract,msg:new TextEncoder().encode(JSON.stringify({[kind]:{round:s.round}})),funds:[]})};
  }
  return Object.freeze({status,async prepare(kind,actor){
   await verify();return message(kind,actor,await status(actor));
  },async review(kind,actor,{publicKey,fee,ttlBlocks}){
   actor=addr(actor);
   return prepareCosmosDirectReview({actor,publicKey,fee,ttlBlocks,read:async()=>{
    await verify();const s=await status(actor);
    const m=message(kind,actor,s),account=await client.getAccount(actor);
    await guard();
    return {chainId,firstBlockId,height:s.height,account,message:m,
     stateKey:JSON.stringify([s.contract,s.owner,s.destination,s.guardians,s.threshold,s.delaySeconds,s.role,
      s.round,s.approvals,s.eligibleAt,s.eligible,s.closed,String(s.principal),String(s.balance),s.denom])};
   }});
  },close(){if(!disposed){disposed=true;client.disconnect()}}});
 }catch(error){disposed=true;client.disconnect();throw error}
}
