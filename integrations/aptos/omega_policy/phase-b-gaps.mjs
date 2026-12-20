// Native Phase B authorization and fixed destination gaps, unchanged Move module.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {Account,Aptos,AptosConfig,Network,SimpleTransaction,EntryFunction,TransactionPayloadEntryFunction,AccountAddress,U64,RawTransaction,ChainId} from '@aptos-labs/ts-sdk';
import {setTimeout as sleep} from 'node:timers/promises';
import {localPolicyClient} from './client.mjs';
import {createHash} from 'node:crypto';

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
const amount=1000000,delay=15;
const genesisHash=(await aptos.getTransactionByVersion({ledgerVersion:0})).hash;
const moduleSha256=createHash('sha256').update(readFileSync(built+'/bytecode_modules/vault.mv')).digest('hex');
const act=async(label,actor,fn,args,code)=>{
 const transaction=await aptos.transaction.build.simple({sender:actor.accountAddress,data:{function:mod+'::'+fn,functionArguments:args},options:{maxGasAmount:100000}});
 const senderAuthenticator=aptos.transaction.sign({signer:actor,transaction});
 const result=await aptos.transaction.submit.simple({transaction,senderAuthenticator});
 return confirm(label,result.hash,code===undefined,code);
};
await act('enroll',owner,'enroll',[address(rescue),[address(g1),address(g2)],2,delay,amount]);
const en=await policy.state(address(owner));
const eligibility=BigInt(en[4]);
for(let i=0;i<80;i++){const info=await aptos.getLedgerInfo();if(BigInt(info.ledger_timestamp)/1000000n>=eligibility)break;await sleep(500)}
const args=[address(owner),0];
await act('outsiderApproval',outsider,'approve',args,5);
await act('approve1',g1,'approve',args);
await act('approve2',g2,'approve',args);
await act('outsiderRecover',outsider,'recover',args,5);
const before=await balance(rescue),otherBefore=await balance(outsider);
// Bypass only client ABI preparation: use exact upstream BCS constructors to
// request an extra destination parameter and exercise the real native VM.
const payload=new TransactionPayloadEntryFunction(EntryFunction.build(mod,'recover',[],[
 AccountAddress.from(address(owner)),new U64(0),AccountAddress.from(address(outsider))
]));
const info=await aptos.getAccountInfo({accountAddress:g1.accountAddress});
const tx=new SimpleTransaction(new RawTransaction(g1.accountAddress,BigInt(info.sequence_number),payload,100000n,100n,BigInt(Math.floor(Date.now()/1000)+120),new ChainId(4)));
const senderAuthenticator=aptos.transaction.sign({signer:g1,transaction:tx});
let malformed;
try{
 const r=await aptos.transaction.submit.simple({transaction:tx,senderAuthenticator});
 await aptos.waitForTransaction({transactionHash:r.hash,options:{checkSuccess:false}});
 const receipt=await aptos.getTransactionByHash({transactionHash:r.hash});
 assert.equal(receipt.success,false);
 assert.match(receipt.vm_status,/ARGUMENT|argument|parameter/i);
 malformed={hash:r.hash,version:receipt.version,status:receipt.vm_status};
}catch(e){
 const detail=String(e.message);
 assert.match(detail,/ARGUMENT|argument|parameter/i);
 malformed={nativeAdmissionRejection:detail};
}
assert.equal(await balance(rescue),before);assert.equal(await balance(outsider),otherBefore);
assert.equal((await policy.state(address(owner)))[8],false);
await act('recover',g2,'recover',args);
assert.equal(await balance(rescue)-before,BigInt(amount));
assert.equal(await balance(outsider),otherBefore);
assert.equal((await policy.state(address(owner)))[8],true);
console.log('OMEGAVAULT_APTOS_PHASE_B_GAPS '+JSON.stringify({chainId:4,module:mod,moduleSha256,genesisHash,receipts,denied,malformedDestination:malformed,receivedOctas:String(amount),verified:true}));
