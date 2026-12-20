// Focused native denials absent from earlier lifecycle proof; unchanged contract.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {TronWeb} from 'tronweb';
import {compile} from './compile.mjs';
import {localTron,tronPolicyClient} from './client.mjs';
const keys=JSON.parse(readFileSync(process.argv[2],'utf8'));
const artifact=compile(process.argv[3]);
const tron=localTron(),addr=role=>keys[role].address.base58,hex=role=>keys[role].address.hex.toLowerCase();
const genesis=await tron.trx.getBlockByNumber(0);
assert.equal(genesis.block_header.raw_data.number??0,0);
const head=await tron.trx.getCurrentBlock();
assert.equal(head.block_header.raw_data.witness_address.toLowerCase(),hex('witness'));
assert.equal(await tron.trx.getUnconfirmedBalance(addr('owner')),500000000000);
const scope={owner:addr('owner'),rescue:addr('rescue'),guardians:[addr('guardian1'),addr('guardian2')],threshold:2,delaySeconds:12n};
const client=await tronPolicyClient({tron,genesisId:genesis.blockID,artifact,...scope});
const evidence={genesisId:genesis.blockID,compiler:artifact.version,compilerSha:artifact.compilerSha,bytecodeSha:createHash('sha256').update(Buffer.from(artifact.bytecode,'hex')).digest('hex'),scope:{...scope,delaySeconds:String(scope.delaySeconds)},receipts:{},denials:{}};
const wait=async(fn,limit=100)=>{for(let i=0;i<limit;i++){const r=await fn();if(r)return r;await sleep(400)}throw Error('Ledger timeout')};
const balance=async who=>BigInt(await tron.trx.getUnconfirmedBalance(who));
async function submit(label,tx,role,success=true){
 assert.equal(tx.raw_data.contract[0].parameter.value.owner_address.toLowerCase(),hex(role));
 const signed=await tron.trx.sign(tx,keys[role].privateKey);
 assert.equal(signed.txID,tx.txID);
 const sent=await tron.trx.sendRawTransaction(signed);
 assert.equal(sent.result,true,label+' broadcast '+sent.code+' '+sent.message);
 const info=await wait(async()=>{const i=await tron.trx.getUnconfirmedTransactionInfo(signed.txID);return i.id?i:null});
 const observed=await tron.trx.getTransaction(signed.txID);
 const block=await tron.trx.getBlockByNumber(info.blockNumber);
 assert(block.transactions.some(t=>t.txID===signed.txID),label+' block inclusion');
 assert.equal(info.id,signed.txID);
 const solid=await wait(async()=>{const i=await tron.trx.getTransactionInfo(signed.txID);return i.id?i:null},150);assert.equal(solid.id,info.id);assert.equal(solid.blockNumber,info.blockNumber);
 const status=observed.ret[0].contractRet;
 if(success){assert.equal(status,'SUCCESS',label+' '+JSON.stringify(info.receipt));assert.notEqual(info.result,'FAILED')}
 else{assert.equal(status,'REVERT',label+' '+JSON.stringify(info.receipt));assert.equal(info.result,'FAILED')}
 const receipt={txID:signed.txID,blockNumber:info.blockNumber,blockID:block.blockID,blockTimeStamp:info.blockTimeStamp,status,solidified:true,fee:info.fee??0,receipt:info.receipt,logs:info.log??[]};
 (success?evidence.receipts:evidence.denials)[label]=receipt;
 console.log(success?'TRON_CONFIRMED':'TRON_DENIED',label,signed.txID,info.blockNumber,status);
 return {signed,info,receipt};
}
const epoch=async(vault)=>read(vault,'epoch()');
async function read(vault,method){
 const response=await tron.transactionBuilder.triggerConstantContract(vault,method,{},[],addr('owner'));
 assert.equal(response.result.result,true,method);
 return BigInt('0x'+response.constant_result[0]);
}
const waitEligible=async vault=>{
 const t=await read(vault,'lastHeartbeat()')+scope.delaySeconds;
 await wait(async()=>BigInt(Math.floor((await tron.trx.getCurrentBlock()).block_header.raw_data.timestamp/1000))>=t,120);
};
const raw=async(vault,role,method,value)=> (await tron.transactionBuilder.triggerSmartContract(vault,method,
 {feeLimit:500000000,callValue:0,txLocal:true},value===undefined?[]:[{type:'uint256',value:String(value)}],addr(role))).transaction;
const amount=1_000_000n;
const bad=await tron.transactionBuilder.createSmartContract({
 abi:artifact.abi,bytecode:artifact.bytecode,name:'OmegaTronVault',feeLimit:500000000,callValue:Number(amount),
 parameters:[scope.rescue,[scope.guardians[0],scope.guardians[0]],2,String(scope.delaySeconds)]
},scope.owner);
await submit('duplicateGuardiansEnrollment',bad,'owner',false);
const good=await submit('enroll',await client.enroll(scope.owner,amount),'owner');
const vault=TronWeb.address.fromHex(good.info.contract_address);
evidence.vault=vault;
assert.equal(await read(vault,'epoch()'),1n);
const old=await read(vault,'lastHeartbeat()');
await submit('outsiderHeartbeat',await raw(vault,'outsider','heartbeat()'),'outsider',false);
assert.equal(await read(vault,'lastHeartbeat()'),old);
assert.equal(await read(vault,'epoch()'),1n);
await waitEligible(vault);
await submit('approve1',await client.approve(scope.guardians[0],vault,1n),'guardian1');
await submit('approve2',await client.approve(scope.guardians[1],vault,1n),'guardian2');
assert.equal(await read(vault,'approvals()'),2n);
const destBefore=await balance(scope.rescue),otherBefore=await balance(addr('outsider'));
const altered=await tron.transactionBuilder.triggerSmartContract(vault,'recover(uint256,address)',
 {feeLimit:500000000,callValue:0,txLocal:true},
 [{type:'uint256',value:'1'},{type:'address',value:addr('outsider')}],scope.guardians[0]);
await submit('wrongDestinationABI',altered.transaction,'guardian1',false);
assert.equal(await balance(scope.rescue),destBefore);
assert.equal(await balance(addr('outsider')),otherBefore);
assert.equal(await balance(vault),amount);
// Existing permissionless recovery is not a bypass: an unrelated relay can
// trigger only an already-authorized transition to the immutable rescue.
const rec=await submit('outsiderRelay',await raw(vault,'outsider','recover(uint256)',1),'outsider');
assert.equal(await balance(scope.rescue)-destBefore,amount);
assert.equal(await balance(addr('outsider'))-otherBefore+BigInt(rec.info.fee??0),0n);
assert.equal(await balance(vault),0n);
assert.equal(await read(vault,'recovered()'),1n);
evidence.receivedSun=String(amount);
evidence.verified=true;
console.log('OMEGAVAULT_TRON_PHASE_B_GAPS '+JSON.stringify(evidence));
