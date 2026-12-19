import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {DirectSecp256k1HdWallet} from '@cosmjs/proto-signing';
import {SigningCosmWasmClient} from '@cosmjs/cosmwasm-stargate';
import {localEndpoint,bankSend} from './transfer.mjs';
import {openVerifiedCosmosVault} from '../multichain/cosmos-policy.mjs';
const [rpc,chainId,wasmPath]=process.argv.slice(2);
assert.equal(chainId,'ov-cosmos-policy-local-1');
const endpoint=localEndpoint(rpc),denom='stake',amount='1000000',delay=15;
const keys=[await DirectSecp256k1HdWallet.fromMnemonic(readFileSync(0,'utf8').trim(),{prefix:'cosmos'}),...await Promise.all(Array.from({length:4},()=>DirectSecp256k1HdWallet.generate(24,{prefix:'cosmos'})))];
const [owner,g1,g2,outsider,destination]=await Promise.all(keys.map(async w=>(await w.getAccounts())[0].address));
const useOws=process.env.OMEGAVAULT_COSMOS_OWS==='1',ows=useOws?(await import('../multichain/ows-signer/disposable.mjs')).disposableOws():null;
const {cosmosOwsRequest,acceptCosmosOws}=useOws?await import('../multichain/ows-signer/public-review.mjs'):{};
if(ows)for(const [i,address] of [owner,g1,g2,outsider].entries())ows.addCosmosMnemonic(keys[i].mnemonic,address);
const [oc,c1,c2,cx]=await Promise.all(keys.slice(0,4).map(w=>SigningCosmWasmClient.connectWithSigner(endpoint,w,{broadcastPollIntervalMs:200})));
const fee={gas:'1000000',amount:[{denom,amount:'1000000'}]},uploadFee={gas:'12000000',amount:[{denom,amount:'12000000'}]};
const verified=new Map();
const receipts={},denials={},sleep=ms=>new Promise(r=>setTimeout(r,ms));
const bal=async a=>BigInt((await oc.getBalance(a,denom)).amount);
async function receipt(name,hash,expected,pattern){
  const indexed=await oc.getTx(hash);assert(indexed);assert(indexed.height>0);
  if(expected){assert.notEqual(indexed.code,0);assert.match(indexed.rawLog,pattern);denials[name]={hash,height:indexed.height,code:indexed.code};}
  else{assert.equal(indexed.code,0,indexed.rawLog);receipts[name]={hash,height:indexed.height};}
  console.log(expected?'COSMOS_DENIED':'COSMOS_CONFIRMED',name,hash,indexed.height,indexed.code);
}
const msg=(sender,contract,action,round)=>({typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:{sender,contract,msg:new TextEncoder().encode(JSON.stringify({[action]:{round}})),funds:[]}});
async function action(name,c,sender,contract,kind,round,pattern){
  const before=await bal(destination);
  let r;
  if(pattern)r=await c.signAndBroadcast(sender,[msg(sender,contract,kind,round)],fee);
  else r=await c.broadcastTx(await detached(contract,kind,sender));
  await receipt(name,r.transactionHash,!!pattern,pattern);
  if(pattern)assert.equal(await bal(destination),before);
}
async function detached(contract,kind,sender){
  const wallet=keys[[owner,g1,g2,outsider,destination].indexOf(sender)];
  const [{pubkey}]=await wallet.getAccounts();
  const review=await verified.get(contract).review(kind,sender,{publicKey:pubkey,fee,ttlBlocks:40});
  if(ows){
    const request=cosmosOwsRequest(review),signature=ows.sign(sender,request);
    await assert.rejects(acceptCosmosOws(review,pubkey,{...request,unsignedHex:'00'},signature),/review changed/);
    const wrong=ows.sign(sender===g1?g2:g1,request);
    await assert.rejects(acceptCosmosOws(review,pubkey,request,wrong),/Invalid native signature/);
    const tx=await acceptCosmosOws(review,pubkey,request,signature);
    await assert.rejects(acceptCosmosOws(review,pubkey,request,signature),/closed/);
    return tx;
  }
  const response=await wallet.signDirect(sender,review.signDoc());
  return review.accept(response);
}
const read=contract=>oc.queryContractSmart(contract,{policy:{}});
async function eligible(contract){
  const p=await read(contract);
  for(let i=0;i<120;i++){
    if(Math.floor(Date.parse((await oc.getBlock()).header.time)/1000)>=p.eligible_at)return;
    await sleep(500);
  }
  throw Error('inactivity timeout');
}
try{
  assert.equal(await oc.getChainId(),chainId);
  for(const addr of [g1,g2,outsider]){
    const r=await oc.signAndBroadcast(owner,[bankSend({sender:owner,recipient:addr,amount:'100000000',denom})],fee);
    await receipt('fund-'+addr,r.transactionHash,false);
  }
  const wasm=readFileSync(wasmPath),codeSha256=createHash('sha256').update(wasm).digest('hex'),firstBlockId=(await oc.getBlock(1)).id;
  const up=await oc.upload(owner,wasm,uploadFee);
  await receipt('upload',up.transactionHash,false);
  const create=async label=>{
    const r=await oc.instantiate(owner,up.codeId,{destination,guardians:[g1,g2],threshold:2,delay_seconds:delay},label,fee,{funds:[{denom,amount}]});
    await receipt(label,r.transactionHash,false);
    const p=await read(r.contractAddress);
    assert.equal(p.owner,owner);assert.equal(p.destination,destination);assert.deepEqual(p.guardians,[g1,g2]);assert.equal(p.round,0);assert.deepEqual(p.funds,{denom,amount});
    assert(!(await oc.getContract(r.contractAddress)).admin);
    const trusted={endpoint,chainId,firstBlockId,codeSha256,contract:r.contractAddress,owner,destination,guardians:[g1,g2],
      threshold:2,delaySeconds:delay,denom,principal:amount};
    const ui=await openVerifiedCosmosVault(trusted);verified.set(r.contractAddress,ui);
    assert.equal((await ui.status(owner)).principal,BigInt(amount));
    if(label==='enroll'){
      await assert.rejects(openVerifiedCosmosVault({...trusted,firstBlockId:'0'.repeat(64)}),/Unexpected isolated ledger/);
      await assert.rejects(openVerifiedCosmosVault({...trusted,codeSha256:'0'.repeat(64)}),/Unexpected native code checksum/);
      await assert.rejects(openVerifiedCosmosVault({...trusted,destination:outsider}),/Native vault policy mismatch/);
      await assert.rejects(ui.prepare('cancel',g1),/Owner required/);
      await assert.rejects(ui.prepare('recover',g1),/Recovery conditions not met/);
    }
    return r.contractAddress;
  };
  const contract=await create('enroll');
  await action('early',c1,g1,contract,'approve',0,/inactivity not met/);
  await action('outsiderHeartbeat',cx,outsider,contract,'heartbeat',0,/owner required/);
  await eligible(contract);
  await action('approvalBeforeHeartbeat',c1,g1,contract,'approve',0);
  await action('duplicate',c1,g1,contract,'approve',0,/duplicate approval/);
  await action('underQuorum',c1,g1,contract,'recover',0,/quorum not met/);
  const p0=await read(contract);
  await action('heartbeat',oc,owner,contract,'heartbeat',0);
  const uiReset=await verified.get(contract).status(g1);assert.equal(uiReset.round,1);assert.equal(uiReset.approved,false);assert.deepEqual(uiReset.approvals,[]);
  const p1=await read(contract);assert.equal(p1.round,1);assert.deepEqual(p1.approvals,[]);assert(p1.eligible_at>p0.eligible_at);
  await action('stale',c2,g2,contract,'approve',0,/stale round/);
  await action('resetInactivity',c1,g1,contract,'approve',1,/inactivity not met/);
  await eligible(contract);
  await action('approve1',c1,g1,contract,'approve',1);
  await action('approve2',c2,g2,contract,'approve',1);
  assert.deepEqual((await read(contract)).approvals,[g1,g2]);
  const before=await bal(destination);
  const state=await verified.get(contract).status(g2);assert.equal(state.recoveryConditionsMet,true);
  const signed=await detached(contract,'recover',g2);
  const result=await c2.broadcastTx(signed);await receipt('recover',result.transactionHash,false);
  assert.equal(await bal(destination)-before,BigInt(amount));assert.equal(await bal(contract),0n);assert.equal((await read(contract)).closed,true);
  await assert.rejects(c2.broadcastTxSync(signed));assert.equal(await bal(destination)-before,BigInt(amount));
  const final=await verified.get(contract).status(owner);assert.equal(final.closed,true);assert.equal(final.balance,0n);
  await assert.rejects(verified.get(contract).prepare('recover',g2),/Vault closed/);
  await action('closedReplay',c2,g2,contract,'recover',1,/vault closed/);
  const canceled=await create('enrollCancellation');
  await action('guardianCancel',c1,g1,canceled,'cancel',0,/owner required/);
  const ownerBefore=await bal(owner);
  await action('ownerCancel',oc,owner,canceled,'cancel',0);assert.equal(await bal(owner)-ownerBefore,BigInt(amount)-BigInt(fee.amount[0].amount));assert.equal(await bal(canceled),0n);
  await action('canceledRecovery',c1,g1,canceled,'recover',0,/vault closed/);
  console.log('OMEGAVAULT_COSMOS_POLICY '+JSON.stringify({chainId,wasmSha256:createHash('sha256').update(wasm).digest('hex'),codeId:up.codeId,contract,canceled,received:amount,denom,heartbeatReset:true,signedReplayRejected:true,firstBlockId,verifiedCode:true,wrongLedgerRejected:true,wrongCodeRejected:true,wrongPolicyRejected:true,verifiedStatus:true,...(ows?{independentSigner:'open-wallet-standard-1.4.5',detachedWrongSignerRejected:true,detachedChangedDocumentRejected:true,detachedReplayRejected:true}:{}),receipts,denials}));
}finally{ows?.dispose();for(const v of verified.values())v.close();for(const c of [oc,c1,c2,cx])c.disconnect()}
