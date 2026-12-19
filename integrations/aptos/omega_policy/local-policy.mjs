import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {Account,Aptos,AptosConfig,Network,SimpleTransaction,Deserializer} from '@aptos-labs/ts-sdk';
import {setTimeout as sleep} from 'node:timers/promises';
import {localPolicyClient,parseLedgerAddress} from './client.mjs';
import {createHash} from 'node:crypto';
import {openVerifiedAptosPolicy} from '../../multichain/aptos-policy.mjs';

const [cli,packageDir]=process.argv.slice(2);
assert(cli&&packageDir,'Use the verified official CLI and locally materialized package');
const endpoint='http://127.0.0.1:8080/v1';
const aptos=new Aptos(new AptosConfig({network:Network.LOCAL,fullnode:endpoint,faucet:'http://127.0.0.1:8081'}));
const ledger=await aptos.getLedgerInfo();
assert.equal(ledger.chain_id,4,'Expected fresh disposable local chain');
const [publisher,owner,g1,g2,outsider,rescue,owner2]=Array.from({length:7},()=>Account.generate());
const address=a=>a.accountAddress.toStringLong();
const mod=address(publisher)+'::vault';
const build=spawnSync(cli,['move','compile','--package-dir',packageDir,'--named-addresses','omega='+address(publisher),'--save-metadata','--skip-fetch-latest-git-deps'],{encoding:'utf8',timeout:180000});
assert.equal(build.status,0,build.stderr||build.error);console.log('APTOS_MOVE_COMPILE',build.stdout.trim());
const built=packageDir+'/build/OmegaVaultPolicy';
for(const acct of [publisher,owner,g1,g2,outsider,rescue,owner2])await aptos.fundAccount({accountAddress:acct.accountAddress,amount:1000000000,options:{waitForIndexer:false}});
const receipts={},denied={},timing={};
const confirm=async(label,hash,success,code)=>{
  // A pending response is not a receipt. Read the indexed user transaction.
  await aptos.waitForTransaction({transactionHash:hash,options:{checkSuccess:false}});
  const r=await aptos.getTransactionByHash({transactionHash:hash});
  assert.equal(r.type,'user_transaction');assert.equal(r.hash,hash);assert.equal(r.success,success,r.vm_status);
  if(!success){assert.match(r.vm_status,new RegExp('(?:0x'+code.toString(16)+'\\b|abort code '+code+'\\b|code '+code+'\\b)','i'));denied[label]={hash,version:r.version,status:r.vm_status};}
  else receipts[label]={hash,version:r.version};
  console.log(success?'APTOS_CONFIRMED':'APTOS_DENIED',label,hash,r.version,r.vm_status);
  return r;
};
const publish=await aptos.publishPackageTransaction({account:publisher.accountAddress,
  metadataBytes:readFileSync(built+'/package-metadata.bcs'),moduleBytecode:[readFileSync(built+'/bytecode_modules/vault.mv')]});
await confirm('publish',(await aptos.signAndSubmitTransaction({signer:publisher,transaction:publish})).hash,true);
const balance=async a=>BigInt((await aptos.view({payload:{function:'0x1::coin::balance',typeArguments:['0x1::aptos_coin::AptosCoin'],functionArguments:[address(a)]}}))[0]);
const policy=await localPolicyClient(aptos,address(publisher));
const genesisHash=(await aptos.getTransactionByVersion({ledgerVersion:0})).hash;
const moduleSha256=createHash('sha256').update(readFileSync(built+'/bytecode_modules/vault.mv')).digest('hex');
const trusted={aptos,moduleAddress:address(publisher),genesisHash,publishHash:receipts.publish.hash,moduleSha256};
const verified=await openVerifiedAptosPolicy(trusted);
await assert.rejects(openVerifiedAptosPolicy({...trusted,genesisHash:'0x'+'0'.repeat(64)}),/Unexpected isolated ledger/);
await assert.rejects(openVerifiedAptosPolicy({...trusted,moduleSha256:'0'.repeat(64)}),/Unexpected immutable module/);
await assert.rejects(openVerifiedAptosPolicy({...trusted,publishHash:genesisHash}),/Publication receipt mismatch/);
const state=async a=>await policy.state(address(a));
// Leave ample chain-time for negative admission after indexed reads. Judge
// the early denial by the executed ledger timestamp, not wall-clock sleeps.
const amount=1000000,delay=30;
const action=async(label,actor,fn,args,code)=>{
  // Deliberately malformed calls still go directly to the real ledger to exercise
  // native denial rather than relying on client validation.
  let transaction,authenticator;
  if(code!==undefined){
    transaction=await aptos.transaction.build.simple({sender:actor.accountAddress,data:{function:mod+'::'+fn,functionArguments:args},options:{maxGasAmount:100000}});
    authenticator=aptos.transaction.sign({signer:actor,transaction});
  }else{
    const review=await verified.review(address(actor),{kind:fn,owner:fn==='enroll'?address(actor):args[0],
      ...(fn==='enroll'?{policy:{destination:args[0],guardians:args[1],threshold:BigInt(args[2]),delaySeconds:BigInt(args[3]),amountOctas:BigInt(args[4])}}:{}),
      maxFeeOctas:100000000n});
    // Separate disposable wallet restores the SDK transaction from exported BCS.
    // No private key crosses the preparation/verification interface.
    const d=new Deserializer(new Uint8Array(Buffer.from(review.review.transactionBcs.slice(2),'hex')));
    const walletTransaction=SimpleTransaction.deserialize(d);d.assertFinished();
    const detached=actor.signTransactionWithAuthenticator(walletTransaction).bcsToHex().toString();
    ({transaction,senderAuthenticator:authenticator}=await review.accept({transactionBcs:review.review.transactionBcs,authenticatorBcs:detached}));
    await assert.rejects(review.accept({transactionBcs:review.review.transactionBcs,authenticatorBcs:detached}),/consumed/);
  }
  const result=await aptos.transaction.submit.simple({transaction,senderAuthenticator:authenticator});
  const execution=await confirm(label,result.hash,code===undefined,code);
  return {transaction,authenticator,execution};
};
const actionArgs=(who,round)=>[address(who),round];
const waitEligible=async who=>{
  const v=await state(who);const eligible=BigInt(v[4]);
  for(let i=0;i<180;i++){const info=await aptos.getLedgerInfo();if(BigInt(info.ledger_timestamp)/1000000n>=eligible)return;await sleep(500)}
  throw Error('Inactivity not reached');
};
const enrollArgs=[address(rescue),[address(g1),address(g2)],2,delay,amount];
await assert.rejects(policy.enrollment(address(owner),{destination:address(rescue),guardians:[address(g1),address(g1)],threshold:2n,delaySeconds:BigInt(delay),amountOctas:1000000n}));
await assert.rejects(policy.action(address(g1),{kind:'cancel',owner:address(owner),round:0n}));
await action('invalidDuplicate',owner,'enroll',[address(rescue),[address(g1),address(g1)],2,delay,amount],1);
await action('enroll',owner,'enroll',enrollArgs);
const initialStatus=await verified.status(address(owner),address(owner));assert.equal(initialStatus.amount,BigInt(amount));assert.equal(initialStatus.role,'owner');
await assert.rejects(verified.prepare(address(g1),{kind:'cancel',owner:address(owner)}),/Owner required/);
await assert.rejects(verified.prepare(address(g1),{kind:'recover',owner:address(owner)}),/Recovery conditions not met/);
const initial=await state(owner);assert.equal(parseLedgerAddress(initial[0]),address(rescue));assert.equal(initial[7],String(amount));assert.equal(initial[8],false);
const before=await balance(rescue);
const early=await action('early',g1,'approve',actionArgs(owner,0),7);
timing.early={executedSeconds:String(BigInt(early.execution.timestamp)/1000000n),eligibleSeconds:initial[4]};
assert(BigInt(timing.early.executedSeconds)<BigInt(timing.early.eligibleSeconds));
await action('unauthorizedHeartbeat',outsider,'heartbeat',actionArgs(owner,0),4);
await waitEligible(owner);
await action('priorApproval',g1,'approve',actionArgs(owner,0));
await action('duplicate',g1,'approve',actionArgs(owner,0),8);
await action('underQuorum',g1,'recover',actionArgs(owner,0),9);
await action('heartbeat',owner,'heartbeat',actionArgs(owner,0));
const statusReset=await verified.status(address(owner),address(g1));assert.equal(statusReset.round,1n);assert.deepEqual(statusReset.approvals,[]);assert.equal(statusReset.approved,false);
const reset=await state(owner);assert.equal(reset[5],'1');assert.deepEqual(reset[6],[]);assert(BigInt(reset[4])>BigInt(initial[4]));
await action('stale',g2,'approve',actionArgs(owner,0),6);
const resetEarly=await action('resetEarly',g2,'approve',actionArgs(owner,1),7);
timing.resetEarly={executedSeconds:String(BigInt(resetEarly.execution.timestamp)/1000000n),eligibleSeconds:reset[4]};
assert(BigInt(timing.resetEarly.executedSeconds)<BigInt(timing.resetEarly.eligibleSeconds));
await waitEligible(owner);
await action('approve1',g1,'approve',actionArgs(owner,1));
await action('approve2',g2,'approve',actionArgs(owner,1));
const quorum=await verified.status(address(owner),address(g2));assert.equal(quorum.recoveryConditionsMet,true);assert.equal(quorum.approvals.length,2);
const sent=await action('recover',g2,'recover',actionArgs(owner,1));
assert.equal(await balance(rescue)-before,BigInt(amount));
const resumed=await openVerifiedAptosPolicy(trusted);const closedStatus=await resumed.status(address(owner),address(g2));assert.equal(closedStatus.closed,true);assert.equal(closedStatus.amount,0n);await assert.rejects(resumed.prepare(address(g2),{kind:'recover',owner:address(owner)}),/Vault closed/);
const closed=await state(owner);assert.equal(closed[7],'0');assert.equal(closed[8],true);
await assert.rejects(aptos.transaction.submit.simple({transaction:sent.transaction,senderAuthenticator:sent.authenticator}));
await action('closedReplay',g2,'recover',actionArgs(owner,1),3);
await action('enrollCancel',owner2,'enroll',enrollArgs);
await action('guardianCancel',g1,'cancel',actionArgs(owner2,0),4);
const ownerBefore=await balance(owner2);
await action('cancel',owner2,'cancel',actionArgs(owner2,0));
const cancelReceipt=await aptos.getTransactionByHash({transactionHash:receipts.cancel.hash});
assert.equal(await balance(owner2)-ownerBefore,BigInt(amount)-BigInt(cancelReceipt.gas_used)*BigInt(cancelReceipt.gas_unit_price));
assert.equal((await state(owner2))[8],true);
await action('canceledRecovery',g1,'recover',actionArgs(owner2,0),3);
assert.equal(await balance(rescue)-before,BigInt(amount));
console.log('OMEGAVAULT_APTOS_POLICY '+JSON.stringify({chainId:ledger.chain_id,module:mod,receivedOctas:String(amount),heartbeatReset:true,signedReplayRejected:true,genesisHash,moduleSha256,verifiedDeployment:true,wrongGenesisRejected:true,wrongModuleRejected:true,wrongPublishRejected:true,readOnlyResume:true,verifiedNativeStatus:true,detachedNativeAuthorization:true,timing,delaySeconds:delay,receipts,denied}));
