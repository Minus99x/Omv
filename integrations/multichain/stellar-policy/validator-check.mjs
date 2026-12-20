// Actual protocol-23 standalone Core/RPC ledger; all keys are disposable.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {Address,Asset,Contract,Keypair,Networks,Operation,SorobanDataBuilder,TransactionBuilder,nativeToScVal,rpc,scValToNative,xdr} from '@stellar/stellar-sdk';
import {policyClient} from './client.mjs';
import {assembleReviewedPolicyTransaction,buildPolicySimulationTransaction,prepareStellarFeePayerReview} from './authorization.mjs';

const wasm=readFileSync(process.argv[2]),wasmSha256=createHash('sha256').update(wasm).digest('hex');
assert.equal(wasmSha256,'9ce961c37cfd69681efd1ef64e758abf8a5567e1335de60564baee2ca60b4359');
const server=new rpc.Server('http://127.0.0.1:8003',{allowHttp:true}),networkPassphrase=Networks.STANDALONE;
const wait=async(fn,label)=>{for(let i=0;i<90;i++){const result=await fn();if(result)return result;await sleep(250)}throw Error('Timeout '+label);};
const coreInfo=async()=>{const r=await fetch('http://127.0.0.1:11626/info');assert(r.ok);return (await r.json()).info;};
const version=await server.getVersionInfo(),network=await server.getNetwork();
assert.equal(network.passphrase,networkPassphrase);assert.equal(Number(network.protocolVersion),23);
const health=await server.getHealth();
const anchor=(await server.getLedgers({startLedger:health.oldestLedger,pagination:{limit:1}})).ledgers[0];
assert.match(anchor.hash,/^[a-f0-9]{64}$/i);
assert.equal(anchor.sequence,health.oldestLedger);
const ledgerIdentity=anchor.hash;
const evidence={runtime:'Stellar Core 23.0.2 / RPC 23.0.2',networkPassphrase,version,ledgerIdentity,anchorLedger:anchor.sequence,wasmSha256,receipts:{},denials:{},preflightDenials:{}};
async function scope(payer){
 const [n,h,a]=await Promise.all([server.getNetwork(),server.getHealth(),server.getAccount(payer.publicKey())]);
 assert.equal(n.passphrase,networkPassphrase);assert.equal(Number(n.protocolVersion),23);
 const checkpoint=(await server.getLedgers({startLedger:anchor.sequence,pagination:{limit:1}})).ledgers[0];
 assert.equal(checkpoint.hash,ledgerIdentity);
 return {ledgerIdentity,networkPassphrase,latestLedger:h.latestLedger,sequence:a.sequenceNumber()};
}
const root=Keypair.master(networkPassphrase);
const [payer,spare,owner,g1,g2,outsider,rescue]=Array.from({length:7},()=>Keypair.random()),principal=10_000_000n;
const balance=async key=>BigInt((await server.getAccountEntry(key.publicKey())).balance);
const fee='1000',maximumFee=1_000_000_000n;
const baseTx=async(key,op)=>new TransactionBuilder(await server.getAccount(key.publicKey()),{fee,networkPassphrase})
 .addOperation(op).setTimeout(60).build();
async function send(label,tx,expectedFailure=false){
 const hash=Buffer.from(tx.hash()).toString('hex'),submitted=await server.sendTransaction(tx);
 if(submitted.status!=='PENDING'&&submitted.status!=='DUPLICATE')throw Error(label+' submit '+submitted.status+' '+ JSON.stringify(submitted.errorResult?.toJSON?.()??submitted.errorResult?.result?.type??''));
 assert.equal(submitted.hash,hash);
 const confirmed=await wait(async()=>{const r=await server.getTransaction(hash);return r.status==='NOT_FOUND'?null:r;},label);
 assert.equal(confirmed.status,expectedFailure?'FAILED':'SUCCESS',label);
 assert.equal(confirmed.txHash,hash);assert(confirmed.ledger>0);
 const result={hash,ledger:confirmed.ledger,status:confirmed.status};
 if(expectedFailure){result.resultXdr=confirmed.resultXdr.toXdr('base64');result.diagnosticEventsXdr=confirmed.diagnosticEventsXdr?.map(e=>e.toXdr('base64'))??[];evidence.denials[label]=result;}
 else evidence.receipts[label]=result;
 console.log('STELLAR_'+(expectedFailure?'DENIED':'CONFIRMED'),label,hash,confirmed.ledger);
 return confirmed;
}
let tx=new TransactionBuilder(await server.getAccount(root.publicKey()),{fee,networkPassphrase}).setTimeout(60);
for(const key of [payer,spare,owner,g1,g2,outsider,rescue])tx.addOperation(Operation.createAccount({destination:key.publicKey(),startingBalance:'10000'}));
tx=tx.build();tx.sign(root);await send('fund',tx);
async function setup(label,op){
 const raw=await baseTx(payer,op),simulation=await server.simulateTransaction(raw);
 assert(rpc.Api.isSimulationSuccess(simulation),label+' '+simulation.error);
 const prepared=rpc.assembleTransaction(raw,simulation).build();prepared.sign(payer);
 return send(label,prepared);
}
const sac=Asset.native().contractId(networkPassphrase);
await setup('nativeAsset',Operation.createStellarAssetContract({asset:Asset.native()}));
const uploaded=await setup('upload',Operation.uploadContractWasm({wasm}));
const wasmHash=uploaded.returnValue.bytes.value;assert.equal(Buffer.from(wasmHash).toString('hex'),wasmSha256);
async function deploy(label){
 const result=await setup(label,Operation.createCustomContract({address:Address.fromString(payer.publicKey()),wasmHash,salt:randomBytes(32)}));
 const id=Address.fromScAddress(result.returnValue.address).toString();
 const code=await server.getContractWasmByContractId(id);
 assert.equal(createHash('sha256').update(code).digest('hex'),wasmSha256);
 return id;
}
const contractId=await deploy('deploy'),cancelId=await deploy('deployCancel');
const policy={destination:rescue.publicKey(),guardians:[g1.publicKey(),g2.publicKey()],threshold:2,delaySeconds:24n,principalStroops:principal};
async function state(id){
 const entry=await server.getContractData(id,xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Vault')]),'persistent');
 assert.equal(entry.val.type,'contractData');
 const result=scValToNative(entry.val.contractData.val);
 assert.equal(result.owner,owner.publicKey());assert.equal(result.destination,rescue.publicKey());
 assert.deepEqual(result.guardians,policy.guardians);assert.equal(result.threshold,2);assert.equal(result.delay,24n);
 assert.equal(result.principal,result.closed?0n:principal);return result;
}
async function prepared(id,kind,actor,round,feeKey=payer){
 // A close between reading the fee payer and simulation is not reused.
 for(let attempt=0;attempt<8;attempt++){
   const s=await scope(feeKey),opts={contractId:id,kind,actor:actor.publicKey(),scope:policy,round,networkPassphrase,
     latestLedger:s.latestLedger,expirationLedger:s.latestLedger+50,feePayer:feeKey.publicKey(),sequence:s.sequence,baseFee:fee};
   const sim=await server.simulateTransaction(buildPolicySimulationTransaction(opts));
   if(!rpc.Api.isSimulationSuccess(sim))throw Error(kind+' preflight '+sim.error);
   if(sim.latestLedger!==s.latestLedger)continue;
   const reviewed=await assembleReviewedPolicyTransaction({...opts,simulation:sim,maximumFee,
      sign:async(_preimage,payload)=>actor.sign(payload)});
   const consent=await prepareStellarFeePayerReview({transaction:reviewed,feePayer:feeKey.publicKey(),state:s,readState:()=>scope(feeKey),maximumFee});
   const signed=TransactionBuilder.fromXDR(consent.review.transactionXdr,networkPassphrase);signed.sign(feeKey);
   const accepted=await consent.accept(signed.toXDR());
   await assert.rejects(consent.accept(signed.toXDR()),/consumed/);
   return accepted;
 }
 throw Error('Simulation advanced too often');
}
const action=async(label,id,kind,actor,round)=>send(label,await prepared(id,kind,actor,round));
async function deny(label,id,kind,actor,round,code){
 const s=await scope(payer),opts={contractId:id,kind,actor:actor.publicKey(),scope:policy,round,networkPassphrase,
  latestLedger:s.latestLedger,expirationLedger:s.latestLedger+50,feePayer:payer.publicKey(),sequence:s.sequence,baseFee:fee};
 const sim=await server.simulateTransaction(buildPolicySimulationTransaction(opts));
 assert(rpc.Api.isSimulationError(sim),label);
 assert.match(sim.error,new RegExp('Error\\(Contract, #'+code+'\\)|ContractError\\('+code+'\\)'),label);
 evidence.preflightDenials[label]={latestLedger:sim.latestLedger,error:sim.error};
 // A rejected simulation cannot be assembled by the SDK. Use the native
 // state() read footprint for guard failures before any state mutation.
 // The failure must be mined, and its diagnostic contract error must match.
 const baseline=await server.simulateTransaction(await baseTx(payer,policyClient(id).state()));
 assert(rpc.Api.isSimulationSuccess(baseline),label+' state footprint');
 const resource=new SorobanDataBuilder(baseline.transactionData.build()).setResources(20_000_000,64_000,0).setResourceFee(100_000_000n).build();
 const before=await state(id);
 const raw=new TransactionBuilder(await server.getAccount(payer.publicKey()),{fee,networkPassphrase})
   .addOperation(policyClient(id).action(actor.publicKey(),{kind,round})).setSorobanData(resource).setTimeout(60).build();
 raw.sign(payer);const result=await send(label,raw,true);
 const codes=(result.diagnosticEventsXdr??[]).flatMap(d=>[...d.event.body.v0.topics,d.event.body.v0.data]).filter(v=>v.type==='scvError'&&v.error.type==='sceContract').map(v=>v.error.contractCode);
 assert(codes.includes(code),label+' execution error codes '+JSON.stringify(codes));
 evidence.denials[label].contractError=code;assert.deepEqual(await state(id),before);

}
// Reuse real enrollment resource/footprint for direct hostile calls, without
// letting the reviewed client sanitize the invalid guardian list.
const enrollmentOp=policyClient(contractId).enrollment(owner.publicKey(),policy);
const enrollSim=await server.simulateTransaction(await baseTx(payer,enrollmentOp));
assert(rpc.Api.isSimulationSuccess(enrollSim));
async function directFailed(label,op,resource,check){
 const raw=new TransactionBuilder(await server.getAccount(payer.publicKey()),{fee,networkPassphrase})
   .addOperation(op).setSorobanData(resource).setTimeout(60).build();
 raw.sign(payer);const r=await send(label,raw,true);
 const errs=(r.diagnosticEventsXdr??[]).flatMap(d=>[...d.event.body.v0.topics,d.event.body.v0.data]).filter(v=>v.type==='scvError').map(v=>v.error);
 assert(check(errs),label+' unexpected native diagnostic '+JSON.stringify(errs.map(e=>e.toJSON())));
}
const enrollmentResource=new SorobanDataBuilder(enrollSim.transactionData.build()).setResourceFee(BigInt(enrollSim.minResourceFee)+10_000_000n).build();
const ownerBeforeEnrollment=await balance(owner);
await directFailed('unauthorizedEnrollment',enrollmentOp,enrollmentResource,errors=>errors.some(e=>e.type==='sceAuth'));
const duplicateOp=new Contract(contractId).call('enroll',Address.fromString(owner.publicKey()).toScVal(),Address.fromString(rescue.publicKey()).toScVal(),nativeToScVal([g1,g1].map(g=>Address.fromString(g.publicKey()).toScVal())),nativeToScVal(2,{type:'u32'}),nativeToScVal(policy.delaySeconds,{type:'u64'}),nativeToScVal(principal,{type:'i128'}));
await directFailed('duplicateEnrollment',duplicateOp,enrollmentResource,errors=>errors.some(e=>e.type==='sceContract'&&e.contractCode===1));
assert.equal(await balance(owner),ownerBeforeEnrollment);
await action('enroll',contractId,'enroll',owner,0n);
assert.equal(ownerBeforeEnrollment-await balance(owner),principal);
assert.equal((await state(contractId)).round,0n);
await deny('early',contractId,'approve',g1,0n,7);
await deny('guardianHeartbeat',contractId,'heartbeat',g1,0n,4);
const mature=async id=>{const v=await state(id);await wait(async()=>BigInt((await coreInfo()).ledger.closeTime)>=v.eligible,'inactivity');};
await mature(contractId);
await deny('outsider',contractId,'approve',outsider,0n,5);
await action('firstApproval',contractId,'approve',g1,0n);
await deny('duplicate',contractId,'approve',g1,0n,8);
await deny('underQuorum',contractId,'recover',g1,0n,9);
const stale=await prepared(contractId,'approve',g2,0n,spare);
await action('heartbeat',contractId,'heartbeat',owner,0n);
const reset=await state(contractId);assert.equal(reset.round,1n);assert.deepEqual(reset.approvals,[]);
await send('staleSignedApproval',stale,true);
await deny('staleRound',contractId,'approve',g2,0n,6);
await deny('resetEarly',contractId,'approve',g2,1n,7);
await mature(contractId);
await action('approve1',contractId,'approve',g1,1n);
await action('approve2',contractId,'approve',g2,1n);
const before=await balance(rescue),otherBefore=await balance(outsider),signed=await prepared(contractId,'recover',g2,1n);
const malicious=new Contract(contractId).call('recover',Address.fromString(g2.publicKey()).toScVal(),nativeToScVal(1n,{type:'u64'}),Address.fromString(outsider.publicKey()).toScVal());
const resources=new SorobanDataBuilder(signed.toEnvelope().v1.tx.ext.sorobanData).setResourceFee(100_000_000n).build();
await directFailed('wrongDestination',malicious,resources,errors=>errors.some(e=>e.type==='sceWasmVm'||e.type==='sceContext'));
assert.equal(await balance(outsider),otherBefore);assert.equal(await balance(rescue),before);
// Rebuild after the payer's failed transaction consumed its sequence.
const reviewedRecovery=await prepared(contractId,'recover',g2,1n);
await send('recover',reviewedRecovery);
assert.equal((await balance(rescue))-before,principal);
assert.equal((await state(contractId)).closed,true);
const replay=await wait(async()=>{const r=await server.sendTransaction(reviewedRecovery);return r.status==='TRY_AGAIN_LATER'?null:r;},'exact signed replay response');
assert(['DUPLICATE','ERROR'].includes(replay.status),replay.status);
evidence.exactReplay={hash:Buffer.from(reviewedRecovery.hash()).toString('hex'),status:replay.status,error:replay.errorResult?.toXdr('base64')??null};
assert.equal((await balance(rescue))-before,principal);
await deny('closedRecovery',contractId,'recover',g2,1n,3);
await action('enrollCancel',cancelId,'enroll',owner,0n);
await deny('guardianCancel',cancelId,'cancel',g1,0n,4);
const cancelBefore=await balance(owner);
await action('cancel',cancelId,'cancel',owner,0n);
assert.equal((await balance(owner))-cancelBefore,principal);
assert.equal((await state(cancelId)).closed,true);
await deny('cancelledRecovery',cancelId,'recover',g2,0n,3);
evidence.contractId=contractId;evidence.cancelId=cancelId;evidence.receivedStroops=principal.toString();evidence.cancelledStroops=principal.toString();
evidence.heartbeatReset=true;evidence.replayNoSecondTransfer=true;
console.log('OMEGAVAULT_STELLAR_VALIDATOR '+JSON.stringify(evidence));
