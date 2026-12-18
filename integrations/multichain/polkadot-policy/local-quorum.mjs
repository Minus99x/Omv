import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {ApiPromise,WsProvider} from '@polkadot/api';
import {Keyring} from '@polkadot/keyring';
import {cryptoWaitReady} from '@polkadot/util-crypto';
import {nativeRecoveryClient,DEV_GENESIS} from './client.mjs';
await cryptoWaitReady();
const api=await ApiPromise.create({provider:new WsProvider('ws://127.0.0.1:9944'),noInitWarn:true});
try {
 assert.equal((await api.rpc.system.chain()).toString(),'Development');
 assert.equal(api.genesisHash.toHex(),DEV_GENESIS);
 const keyring=new Keyring({type:'sr25519',ss58Format:42}),faucet=keyring.addFromUri('//Alice');
 const [owner,g1,g2,rescue,outsider]=Array.from({length:5},()=>keyring.addFromSeed(randomBytes(32)));
 const scope={owner:owner.address,inheritor:rescue.address,guardians:[g1.address,g2.address],threshold:2,delayBlocks:12};
 const client=await nativeRecoveryClient(api,scope),r=api.tx.recovery;
 const evidence={runtime:api.runtimeVersion.toHuman(),genesisHash:api.genesisHash.toHex(),chain:'Development (rococo)',scope,receipts:{},denials:{}};
 const height=async()=>(await api.rpc.chain.getHeader()).number.toNumber();
 const balance=async a=>(await api.query.system.account(a.address)).data.free.toBigInt();
 const wait=async fn=>{for(let i=0;i<150;i++){const v=await fn();if(v)return v;await sleep(500)}throw Error('Ledger wait timeout')};
 const dispatchError=e=>{if(e.isModule){const meta=api.registry.findMetaError(e.asModule);return meta.section+'.'+meta.name}return e.toString()};
 const submit=async(label,tx,sender,expected,innerEvent)=>{
  const signed=await tx.signAsync(sender,{nonce:-1});const hash=signed.hash.toHex();
  let unsubscribe;const blockHash=await new Promise(async(resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Inclusion timeout '+label)),60000);
    try{unsubscribe=await signed.send(result=>{
      if(result.status.isInBlock){clearTimeout(timer);resolve(result.status.asInBlock.toHex())}
      else if(result.status.isInvalid||result.status.isDropped||result.status.isUsurped){clearTimeout(timer);reject(Error('Transaction not included '+label))}
    })}catch(e){clearTimeout(timer);reject(e)}
  });unsubscribe?.();
  const block=await api.rpc.chain.getBlock(blockHash);const index=block.block.extrinsics.findIndex(ex=>ex.hash.toHex()===hash);assert(index>=0);
  const events=(await api.query.system.events.at(blockHash)).filter(x=>x.phase.isApplyExtrinsic&&x.phase.asApplyExtrinsic.toNumber()===index).map(x=>x.event);
  const failure=events.find(e=>e.section==='system'&&e.method==='ExtrinsicFailed');
  const success=events.find(e=>e.section==='system'&&e.method==='ExtrinsicSuccess');
  const receipt={hash,blockHash,height:block.block.header.number.toString(),events:events.map(e=>e.section+'.'+e.method)};
  if(expected){assert(failure,label+' unexpectedly succeeded');const err=dispatchError(failure.data[0]);assert.equal(err,expected,label);evidence.denials[label]={...receipt,error:err}}
  else{assert(success,label+' failed '+(failure?dispatchError(failure.data[0]):''));if(innerEvent){const event=events.find(e=>e.section==='recovery'&&e.method===innerEvent);assert(event);if(innerEvent==='RecoveredAccountControlled')assert.equal(event.data[3].isOk,true)};evidence.receipts[label]=receipt}
  console.log(expected?'DOT_DENIED':'DOT_CONFIRMED',label,hash,receipt.height,expected??'');
  return {signed,receipt};
 };
 const funds=1_000_000_000_000_000n;
 await submit('fund',api.tx.utility.batchAll([owner,g1,g2,rescue,outsider].map(k=>api.tx.balances.transferKeepAlive(k.address,funds))),faucet);
 await assert.rejects(client.enrollment(g1.address));await assert.rejects(client.approve(outsider.address));
 await submit('enroll',await client.enrollment(owner.address),owner,undefined,'FriendGroupsChanged');
 const config=await api.query.recovery.friendGroups(owner.address);assert(config.isSome);assert.equal(config.unwrap()[0][0].inheritor.toString(),rescue.address);
 await submit('outsiderInitiate',r.initiateAttempt(owner.address,0),outsider,'recovery.NotFriend');
 await submit('initiateCanceled',await client.initiate(g1.address),g1,undefined,'AttemptInitiated');
 await submit('underQuorum',r.finishAttempt(owner.address,0),g1,'recovery.NotApproved');
 await submit('duplicateApproval',r.approveAttempt(owner.address,0),g1,'recovery.AlreadyVoted');
 await submit('outsiderCancel',r.cancelAttempt(owner.address,0),outsider,'recovery.NotCanceller');
 await submit('ownerCancel',await client.cancel(owner.address),owner,undefined,'AttemptCanceled');
 await submit('canceledFinish',r.finishAttempt(owner.address,0),g1,'recovery.NotAttempt');
 const attempt=await submit('initiate',await client.initiate(g1.address),g1,undefined,'AttemptInitiated');
 await submit('approve',await client.approve(g2.address),g2,undefined,'AttemptApproved');
 await submit('early',r.finishAttempt(owner.address,0),g2,'recovery.NotYetInheritable');
 // Ordinary owner activity does NOT reset the native inheritance clock.
 await submit('ownerActivity',api.tx.system.remark('disposable owner activity'),owner);
 assert((await api.query.recovery.attempt(owner.address,0)).isSome);
 await wait(async()=>await height()>=Number(attempt.receipt.height)+scope.delayBlocks);
 const finish=await submit('finish',await client.finish(g2.address),g2,undefined,'AttemptFinished');
 await assert.rejects(api.rpc.author.submitExtrinsic(finish.signed.toHex()), /stale|outdated|priority|already/i);evidence.signedFinishReplayDenied=true;
 const heir=await api.query.recovery.inheritor(owner.address);assert(heir.isSome);assert.equal(heir.unwrap()[1].toString(),rescue.address);
 await submit('freshFinishReplay',r.finishAttempt(owner.address,0),g2,'recovery.NotAttempt');
 await submit('newAttemptAfterRecovery',r.initiateAttempt(owner.address,0),g1,'recovery.HigherPriorityRecovered');
 const amount=1_000_000_000_000n;
 await submit('outsiderTransfer',r.controlInheritedAccount(owner.address,api.tx.balances.transferKeepAlive(outsider.address,amount)),outsider,'recovery.NotInheritor');
 // Fees are paid by inheritor, so independently read the transferred amount
 // using balances.Transfer, debit of the recovered account and net receiver delta.
 const beforeOwner=await balance(owner),beforeRescue=await balance(rescue);
 const moved=await submit('recoverTransfer',await client.transfer(rescue.address,amount),rescue,undefined,'RecoveredAccountControlled');
 const events=(await api.query.system.events.at(moved.receipt.blockHash)).map(x=>x.event);
 const transfer=events.find(e=>e.section==='balances'&&e.method==='Transfer'&&e.data[0].toString()===owner.address&&e.data[1].toString()===rescue.address);
 assert(transfer);assert.equal(transfer.data[2].toBigInt(),amount);
 assert.equal(beforeOwner-await balance(owner),amount);assert(await balance(rescue)>beforeRescue);
 const net=await balance(rescue)-beforeRescue;
 // Native authority permits another receiver after inheritance: explicitly
 // demonstrate the boundary, instead of calling this a fixed-payout vault.
 const beforeOther=await balance(outsider);
 await submit('nativeArbitraryRecipient',r.controlInheritedAccount(owner.address,api.tx.balances.transferKeepAlive(outsider.address,amount)),rescue,undefined,'RecoveredAccountControlled');
 assert.equal(await balance(outsider)-beforeOther,amount);
 await submit('ownerRevoke',await client.revoke(owner.address),owner,undefined,'InheritorRevoked');
 await submit('revokedTransfer',r.controlInheritedAccount(owner.address,api.tx.balances.transferKeepAlive(rescue.address,amount)),rescue,'recovery.NoInheritor');
 await submit('removePolicy',await client.remove(owner.address),owner,undefined,'FriendGroupsChanged');
 assert((await api.query.recovery.friendGroups(owner.address)).isNone);
 await wait(async()=>Number((await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toString())>=Number(evidence.receipts.removePolicy.height));
 const result=await api.rpc.chain.getFinalizedHead();evidence.finalizedAtEnd=result.toHex();evidence.finalizedHeight=(await api.rpc.chain.getHeader(result)).number.toString();
 evidence.receivedPlanck=amount.toString();evidence.netInheritor=net.toString();evidence.ordinaryActivityDoesNotReset=true;evidence.nativeInheritorHasArbitraryRecipientAuthority=true;
 console.log('OMEGAVAULT_POLKADOT_RECOVERY '+JSON.stringify(evidence));
}finally{await api.disconnect()}
