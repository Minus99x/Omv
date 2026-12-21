// Phase B native relay reduced-policy boundary experiment. NOT a vault.
// Same exact official runtime artifact as Phase A; no recovery pallet or
// modified relay WASM, signers or assets from outside this disposable ledger.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {ApiPromise,WsProvider} from '@polkadot/api';
import {Keyring} from '@polkadot/keyring';
import {cryptoWaitReady,createKeyMulti,encodeAddress,sortAddresses} from '@polkadot/util-crypto';

await cryptoWaitReady();
const api=await ApiPromise.create({provider:new WsProvider('ws://127.0.0.1:9945'),noInitWarn:true});
try {
  assert.equal((await api.rpc.system.chain()).toString(),'OmegaPolkadotLocal');
  assert.equal(api.runtimeVersion.specName.toString(),'polkadot');
  assert.equal(api.runtimeVersion.specVersion.toNumber(),2007002);
  assert.equal((await api.rpc.system.health()).peers.toNumber(),0);
  const keyring=new Keyring({type:'sr25519',ss58Format:0});
  const faucet=keyring.addFromUri('//Alice'); // official development preset only
  const [owner,g1,g2,g3,rescue,alternate,outsider]=Array.from({length:7},()=>keyring.addFromSeed(randomBytes(32)));
  const guardians=sortAddresses([g1.address,g2.address,g3.address],0);
  const delegate=encodeAddress(createKeyMulti(guardians,2),0);
  assert.equal(new Set([owner.address,...guardians,rescue.address,alternate.address,outsider.address,delegate]).size,8);
  const delay=24;
  const maxWeight={refTime:'500000000000',proofSize:'1000000'};
  const evidence={schema:'omegavault.polkadot-relay-proxy-counterexample.v1',chain:'OmegaPolkadotLocal',runtime:'polkadot',specVersion:2007002,genesis:api.genesisHash.toHex(),delayBlocks:delay,owner:owner.address,delegate,guardians,threshold:2,intendedRecipient:rescue.address,alternateRecipient:alternate.address,receipts:{},denials:{},canonicalRecovery:false};
  const balance=async addr=>(await api.query.system.account(addr)).data.free.toBigInt();
  const err=e=>e.isModule?(()=>{const m=api.registry.findMetaError(e.asModule);return m.section+'.'+m.name})():e.toString();
  const height=async()=>(await api.rpc.chain.getHeader()).number.toNumber();
  async function submit(label,call,key,expected) {
    const signed=await call.signAsync(key,{nonce:-1});
    const hash=signed.hash.toHex();
    let unsub;
    const blockHash=await new Promise(async(resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Inclusion timeout: '+label)),90000);
      try{
        unsub=await signed.send(r=>{
          if(r.status.isInBlock){clearTimeout(timer);resolve(r.status.asInBlock.toHex())}
          else if(r.status.isInvalid||r.status.isDropped||r.status.isUsurped){clearTimeout(timer);reject(Error('Admission failed: '+label))}
        });
      }catch(e){clearTimeout(timer);reject(e)}
    });
    unsub?.();
    // Independently inspect the included extrinsic and events; finality checked
    // for every included outcome below, not inferred from admission.
    const block=await api.rpc.chain.getBlock(blockHash);
    const index=block.block.extrinsics.findIndex(x=>x.hash.toHex()===hash);
    assert(index>=0);
    const events=(await api.query.system.events.at(blockHash)).filter(x=>x.phase.isApplyExtrinsic&&x.phase.asApplyExtrinsic.toNumber()===index).map(x=>x.event);
    const failure=events.find(e=>e.section==='system'&&e.method==='ExtrinsicFailed');
    const record={hash,blockHash,height:block.block.header.number.toNumber(),events:events.map(e=>e.section+'.'+e.method)};
    if(expected){assert(failure,'Expected native dispatch denial '+label);assert.equal(err(failure.data[0]),expected);record.error=expected;evidence.denials[label]=record}
    else {assert(events.some(e=>e.section==='system'&&e.method==='ExtrinsicSuccess'),label+': '+(failure?err(failure.data[0]):'no success'));evidence.receipts[label]=record}
    console.log('DOT_INCLUDED',label,hash,record.height,record.error??'');
    return {signed,record,events};
  }
  const others=key=>guardians.filter(a=>a!==key.address);
  const multiStorage=async call=>api.query.multisig.multisigs(delegate,call.method.hash);
  async function approve(label,call){
    const a=await submit(label,api.tx.multisig.approveAsMulti(2,others(g1),null,call.method.hash,maxWeight),g1);
    const entry=await multiStorage(call);
    assert(entry.isSome);
    assert.equal(entry.unwrap().approvals.length,1);
    return {when:entry.unwrap().when.toJSON(),receipt:a.record};
  }
  async function execute(label,call,when,expectedInner){
    const x=await submit(label,api.tx.multisig.asMulti(2,others(g2),when,call.method,maxWeight),g2);
    const event=x.events.find(e=>e.section==='multisig'&&e.method==='MultisigExecuted');
    assert(event,label+' multisig result missing');
    const result=event.data[event.data.length-1];
    if(expectedInner){
      assert(result.isErr,label+' unexpectedly executed');
      const actual=err(result.asErr);
      assert.equal(actual,expectedInner,label);
      evidence.denials[label]={...x.record,error:actual,innerDispatch:true};
      delete evidence.receipts[label];
    }else assert(result.isOk,label+' inner error '+(result.isErr?err(result.asErr):''));
    assert((await multiStorage(call)).isNone,'multisig approval not consumed');
    return x;
  }
  const announcements=async()=> (await api.query.proxy.announcements(delegate))[0];
  const readAnnouncement=async call=>(await announcements()).find(x=>x.callHash.eq(call.method.hash)&&x.real.toString()===owner.address);
  const amount=100000000000n;
  const intended=api.tx.balances.transferKeepAlive(rescue.address,amount);
  const other=api.tx.balances.transferKeepAlive(alternate.address,amount);
  const revoked=api.tx.balances.transferKeepAlive(rescue.address,amount+1n);
  const funds=1000000000000000n;
  await submit('fund',api.tx.utility.batchAll([owner.address,...guardians,rescue.address,alternate.address,outsider.address,delegate].map(a=>api.tx.balances.transferKeepAlive(a,funds))),faucet);
  await submit('ownerEnroll',api.tx.proxy.addProxy(delegate,'Any',delay),owner);
  const proxy=(await api.query.proxy.proxies(owner.address))[0].find(p=>p.delegate.toString()===delegate);
  assert(proxy);assert.equal(proxy.delay.toNumber(),delay);assert.equal(proxy.proxyType.toString(),'Any');
  await submit('outsiderAnnounce',api.tx.proxy.announce(owner.address,intended.method.hash),outsider,'proxy.NotProxy');
  await submit('singleGuardianDirectAnnounce',api.tx.proxy.announce(owner.address,intended.method.hash),g1,'proxy.NotProxy');
  const announcementBatch=api.tx.utility.batchAll([intended,other,revoked].map(c=>api.tx.proxy.announce(owner.address,c.method.hash)));
  const approval=await approve('firstGuardianApproval',announcementBatch);
  assert.equal((await announcements()).length,0);
  await submit('duplicateApproval',api.tx.multisig.approveAsMulti(2,others(g1),approval.when,announcementBatch.method.hash,maxWeight),g1,'multisig.AlreadyApproved');
  await execute('quorumAnnounce',announcementBatch,approval.when);
  const original=await readAnnouncement(intended);
  assert(original&&await readAnnouncement(other)&&await readAnnouncement(revoked));
  const announced=original.height.toNumber();
  const proxyCall=call=>api.tx.proxy.proxyAnnounced(delegate,owner.address,'Any',call.method);
  const early=proxyCall(intended);
  const earlyApproval=await approve('earlyFirstApproval',early);
  assert((await height())<announced+delay-1,'early test missed delay window');
  await execute('earlyQuorumDenied',early,earlyApproval.when,'proxy.Unannounced');
  assert(await readAnnouncement(intended),'early attempt consumed announcement');
  await submit('ownerActivityAndVeto',api.tx.utility.batchAll([api.tx.system.remark('disposable owner liveness'),api.tx.proxy.rejectAnnouncement(delegate,revoked.method.hash)]),owner);
  assert.equal((await readAnnouncement(intended)).height.toNumber(),announced);
  assert.equal((await readAnnouncement(other)).height.toNumber(),announced);
  assert(!(await readAnnouncement(revoked)));
  evidence.ownerActivityDidNotReset=true;
  const payoutBatch=api.tx.utility.forceBatch([intended,other,revoked].map(proxyCall));
  const pending=await approve('payoutFirstApproval',payoutBatch);
  const beforeOwner=await balance(owner.address),beforeRescue=await balance(rescue.address),beforeAlt=await balance(alternate.address);
  // Wait for the actual relay block delay, not an off-chain timer substitute.
  for(let i=0;await height()<announced+delay && i<300;i++)await sleep(1000);
  assert((await height())>=announced+delay,'native delay not reached');
  const executed=await execute('matureQuorumPayoutAndCanceledDenial',payoutBatch,pending.when);
  const transfers=executed.events.filter(e=>e.section==='balances'&&e.method==='Transfer'&&e.data[0].toString()===owner.address);
  assert.equal(transfers.length,2);
  for(const addr of [rescue.address,alternate.address])assert(transfers.some(e=>e.data[1].toString()===addr&&e.data[2].toBigInt()===amount));
  const failed=executed.events.filter(e=>e.section==='utility'&&e.method==='ItemFailed');
  assert.equal(failed.length,1);
  assert.equal(err(failed[0].data[0]),'proxy.Unannounced');
  evidence.denials.canceledPayout={...executed.record,error:'proxy.Unannounced',innerDispatch:true};
  assert.equal(beforeOwner-await balance(owner.address),2n*amount);
  assert.equal(await balance(rescue.address)-beforeRescue,amount);
  assert.equal(await balance(alternate.address)-beforeAlt,amount);
  assert.equal((await announcements()).length,0);
  await assert.rejects(api.rpc.author.submitExtrinsic(executed.signed.toHex()),/stale|outdated|already|temporarily banned/i);
  evidence.exactReplayDenied=true;
  await submit('ownerRevokeProxy',api.tx.proxy.removeProxy(delegate,'Any',delay),owner);
  assert(!(await api.query.proxy.proxies(owner.address))[0].some(p=>p.delegate.toString()===delegate));
  const rows=[...Object.values(evidence.receipts),...Object.values(evidence.denials)];
  const last=Math.max(...rows.map(x=>x.height));
  for(let i=0;i<120;i++){
    if((await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber()>=last)break;
    await sleep(1000);
  }
  const finalizedHead=await api.rpc.chain.getFinalizedHead();
  const finalizedHeight=(await api.rpc.chain.getHeader(finalizedHead)).number.toNumber();
  assert(finalizedHeight>=last);
  for(const row of rows){assert.equal((await api.rpc.chain.getBlockHash(row.height)).toHex(),row.blockHash);row.finalized=true;}
  evidence.finalizedHead=finalizedHead.toHex();evidence.finalizedHeight=finalizedHeight;
  evidence.intendedReceivedPlanck=amount.toString();evidence.alternateReceivedPlanck=amount.toString();
  evidence.nativeFixedDestinationEnforced=false;evidence.nativeWaitingFromOwnerActivity=false;
  evidence.announcementHeight=announced;evidence.peerCount=(await api.rpc.system.health()).peers.toNumber();assert.equal(evidence.peerCount,0);
  console.log('OMEGAVAULT_POLKADOT_RELAY_PROXY '+JSON.stringify(evidence));
}finally{await api.disconnect()}
