import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Address,Asset,Contract,Keypair,Networks,SorobanDataBuilder,TransactionBuilder,nativeToScVal,xdr} from '@stellar/stellar-sdk';
import {policyClient} from './client.mjs';
import {assembleReviewedPolicyTransaction,prepareStellarFeePayerReview} from './authorization.mjs';

const core=process.env.OMEGA_STELLAR_CORE_RUNTIME;
if(!core)throw Error('Use a verified extracted Core runtime from core-runtime.sh');
const executable=join(core,'usr/bin/stellar-core'),libraries=join(core,'usr/lib/x86_64-linux-gnu');
const [owner,g1,g2,rescue,feePayer,other]=Array.from({length:6},()=>Keypair.random());
const contractId=Address.contract(Buffer.alloc(32,1)).toString(),networkPassphrase=Networks.STANDALONE;
const scope={destination:rescue.publicKey(),guardians:[g1.publicKey(),g2.publicKey()],threshold:2,delaySeconds:10n,principalStroops:1000000n};
const policy=policyClient(contractId);
const invocation=(op,children=[])=>new xdr.SorobanAuthorizedInvocation({function:xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(op.body.invokeHostFunctionOp.hostFunction.invokeContract),subInvocations:children});
const native=new Contract(Asset.native().contractId(networkPassphrase));
const fixtureState={networkPassphrase,ledgerIdentity:'offline-simulation-fixture',sequence:'13',latestLedger:100};
const proofs=[];
const tmp=mkdtempSync(join(tmpdir(),'omega-core-sign-'));
function command(args,seed){
  const r=spawnSync(executable,args,{input:seed?seed.secret()+'\n':undefined,encoding:'utf8',timeout:20000,
    env:{PATH:process.env.PATH,HOME:tmp,LD_LIBRARY_PATH:libraries}});
  if(r.status!==0||r.error)throw Error('Core offline command failed');
  return r.stdout.trim();
}
function signCore(transaction,key,network=networkPassphrase){
  const file=join(tmp,'unsigned-envelope.xdr');
  writeFileSync(file,transaction.toXDR()+'\n',{mode:0o600});
  return command(['sign-transaction',file,'--netid',network,'--base64'],key);
}
async function assemble(kind,actor){
  const op=kind==='enroll'?policy.enrollment(actor.publicKey(),scope):policy.action(actor.publicKey(),{kind,round:2n});
  const children=kind==='enroll'?[invocation(native.call('transfer',Address.fromString(actor.publicKey()).toScVal(),
    Address.fromString(contractId).toScVal(),nativeToScVal(scope.principalStroops,{type:'i128'})))]:[];
  const entry=new xdr.SorobanAuthorizationEntry({credentials:xdr.SorobanCredentials.sorobanCredentialsAddress(
    new xdr.SorobanAddressCredentials({address:Address.fromString(actor.publicKey()).toScAddress(),nonce:xdr.Int64(123n),
      signatureExpirationLedger:0,signature:xdr.ScVal.scvVoid()})),rootInvocation:invocation(op,children)});
  const simulation={_parsed:true,latestLedger:100,minResourceFee:'500',transactionData:new SorobanDataBuilder().setResourceFee(500),
    result:{auth:[entry],retval:xdr.ScVal.scvVoid()}};
  return assembleReviewedPolicyTransaction({contractId,kind,actor:actor.publicKey(),scope,round:2n,networkPassphrase,
    latestLedger:100,expirationLedger:120,feePayer:feePayer.publicKey(),sequence:'13',baseFee:'100',maximumFee:1000n,
    sign:async(_preimage,payload)=>actor.sign(payload),simulation});
}
async function review(transaction,readState=async()=>fixtureState){
  return prepareStellarFeePayerReview({transaction,feePayer:feePayer.publicKey(),state:fixtureState,readState,maximumFee:1000n});
}
test('official Core parses and signs every reviewed Soroban operation; SDK verifies exact fee payer XDR',async()=>{
  const version=command(['version']);
  assert.match(version,/stellar-core 23\.0\.2 \(ae0667f051cca4ec9f8512a1e56c77ed462075e6\)/);
  assert.match(version,/ledger protocol version: 23/);
  for(const [kind,actor] of [['enroll',owner],['heartbeat',owner],['approve',g1],['recover',g2],['cancel',owner]]){
    const transaction=await assemble(kind,actor);
    const request=await review(transaction);
    const signedXdr=signCore(transaction,feePayer);
    const signed=await request.accept(signedXdr);
    assert.equal(Buffer.from(signed.hash()).toString('hex'),request.review.transactionHash);
    assert.deepEqual(signed.operations[0].auth[0].toXdr(),transaction.operations[0].auth[0].toXdr());
    assert.equal(signed.signatures.length,1);
    await assert.rejects(request.accept(signedXdr),/consumed/);
    proofs.push({kind,transactionHash:request.review.transactionHash,fee:signed.fee,sequence:signed.sequence});
  }
});
test('native Core signatures under wrong key/network and stale or cancelled reviews rejected',async()=>{
  const transaction=await assemble('recover',g2),signed=signCore(transaction,feePayer);
  let request=await review(transaction);
  await assert.rejects(request.accept(signCore(transaction,other)),/Wrong Stellar fee payer/);
  request=await review(transaction);
  await assert.rejects(request.accept(signCore(transaction,feePayer,Networks.TESTNET)),/Wrong Stellar fee payer/);
  request=await review(transaction);
  await assert.rejects(request.accept(signCore(await assemble('approve',g1),feePayer)),/changed transaction/);
  for(const patch of [{latestLedger:120},{sequence:'14'},{ledgerIdentity:'other'}]){
    let state=fixtureState;request=await review(transaction,async()=>state);state={...fixtureState,...patch};
    await assert.rejects(request.accept(signed),/Stale/);
  }
  request=await review(transaction);request.cancel();
  await assert.rejects(request.accept(signed),/cancelled/);
});
test.after(()=>{rmSync(tmp,{recursive:true,force:true});console.log('OMEGAVAULT_STELLAR_CORE '+JSON.stringify({
  runtime:'stellar-core 23.0.2 ae0667f051cca4ec9f8512a1e56c77ed462075e6',protocol:23,
  offlineOnly:true,simulationFixture:true,nativeCoreSignatures:proofs,ledgerExecuted:false}));});
