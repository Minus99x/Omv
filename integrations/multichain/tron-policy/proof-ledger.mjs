import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {TronWeb,utils} from 'tronweb';
import {compile} from './compile.mjs';
import {localTron} from './client.mjs';
import {createTronEnrollment,prepareTronEnrollment} from './enrollment.mjs';
const keys=JSON.parse(readFileSync(process.argv[2],'utf8')),artifact=compile(process.argv[3]),tron=localTron();
const addr=role=>keys[role].address.base58;
const genesisId=(await tron.trx.getBlockByNumber(0)).blockID;
const witness=(await tron.trx.getCurrentBlock()).block_header.raw_data.witness_address;
assert.equal(witness.toLowerCase(),keys.witness.address.hex.toLowerCase());
const amountSun=1000000n,roles=['owner','guardian1','guardian2'];
const spec={origin:'https://omegavault.invalid',genesisId,artifact,owner:addr('owner'),rescue:addr('rescue'),
 guardians:[addr('guardian1'),addr('guardian2'),addr('outsider')],threshold:2,delaySeconds:12n,amountSun};
const session=createTronEnrollment(spec);
const signed=(role,message)=>utils.message.signMessage(message,keys[role].privateKey);
assert.equal(await session.submit(addr('owner'),signed('guardian1',session.message(addr('owner')))),false);
const options={session,tron,genesisId,artifact,actor:spec.owner,amountSun,policyHash:session.policyHash};
await assert.rejects(prepareTronEnrollment(options),/incomplete proofs/);
for(const role of [...roles,'outsider']){
 const message=session.message(addr(role));assert(message.includes(session.policyHash));
 assert(await session.submit(addr(role),signed(role,message)));
}
assert.equal(session.status().guardiansVerified,3);
await assert.rejects(prepareTronEnrollment({...options,amountSun:amountSun+1n}),/mismatch/);
await assert.rejects(prepareTronEnrollment({...options,genesisId:'0'.repeat(64)}),/mismatch/);
await assert.rejects(prepareTronEnrollment({...options,artifact:{...artifact,bytecode:artifact.bytecode+'00'}}),/mismatch/);
const tx=await prepareTronEnrollment(options);
assert.equal(session.status().active,false);
await assert.rejects(prepareTronEnrollment(options),/incomplete proofs/);
assert.equal(tx.raw_data.contract[0].parameter.value.owner_address.toLowerCase(),keys.owner.address.hex.toLowerCase());
const signedTx=await tron.trx.sign(tx,keys.owner.privateKey);
assert.equal((await tron.trx.sendRawTransaction(signedTx)).result,true);
let info;for(let i=0;i<100;i++){info=await tron.trx.getTransactionInfo(signedTx.txID);if(info.id)break;await sleep(400)}
assert.equal(info.id,signedTx.txID);assert.equal(info.receipt.result,'SUCCESS');
const block=await tron.trx.getBlockByNumber(info.blockNumber);assert(block.transactions.some(t=>t.txID===info.id));
const vault=TronWeb.address.fromHex(info.contract_address);
assert.equal(BigInt(await tron.trx.getUnconfirmedBalance(vault)),amountSun);
async function read(method,parameters=[]){const r=await tron.transactionBuilder.triggerConstantContract(vault,method,{},parameters,spec.owner);assert(r.result.result);return BigInt('0x'+r.constant_result[0])}
assert.equal(await read('owner()'),BigInt('0x'+keys.owner.address.hex.slice(2)));
assert.equal(await read('rescue()'),BigInt('0x'+keys.rescue.address.hex.slice(2)));
assert.equal(await read('threshold()'),2n);assert.equal(await read('inactivity()'),12n);
for(const guardian of spec.guardians)assert.equal(await read('guardian(address)',[{type:'address',value:guardian}]),1n);
console.log('OMEGAVAULT_TRON_ENROLLMENT '+JSON.stringify({genesisId,policyHash:session.policyHash,policy:session.policy,
 vault,txID:info.id,blockID:block.blockID,blockNumber:info.blockNumber,solidified:true,amountSun:String(amountSun),guardianProofs:3,ownerProof:true,wrongSignerRejected:true,scopeChangesRejected:true,consumedOnce:true}));
