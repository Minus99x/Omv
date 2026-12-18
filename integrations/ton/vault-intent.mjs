// Wallet-facing native message review for the canonical local Tolk vault.
// No secret keys, signing, RPC, or automatic submission.
import {Address,beginCell,contractAddress,Dictionary,internal,toNano} from '@ton/core';
import {compileVault,initialData,storeEnroll,storeHeartbeat,storeApprove,storeRecover,storeCancel} from './tolk-vault.mjs';
const encoders={Enroll:storeEnroll,Heartbeat:storeHeartbeat,Approve:storeApprove,Recover:storeRecover,Cancel:storeCancel};
const same=(a,b)=>Address.isAddress(a)&&Address.isAddress(b)&&a.equals(b);
const u64=n=>typeof n==='bigint'&&n>=0n&&n<2n**64n;
export async function reviewVault(vault){
  const {code}=await compileVault(),init=Object.freeze({code:vault.init?.code,data:vault.init?.data});
  if(!init.code?.equals(code)||!init.data||!same(contractAddress(0,init),vault.address))
    throw Error('Canonical Tolk state init required');
  const address=contractAddress(0,init);
  const state=init.data.beginParse(),config=state.loadRef().beginParse();
  const owner=config.loadAddress(),destination=config.loadAddress();
  const guardians=config.loadDict(Dictionary.Keys.Address(),Dictionary.Values.Bool());
  const threshold=BigInt(config.loadUint(16)),delay=BigInt(config.loadUint(32)),principal=config.loadCoins(),salt=config.loadUintBig(256);
  config.endParse();
  const members=guardians.keys();
  if(same(owner,destination)||members.length<1||members.length>16||members.some(a=>same(a,owner)||same(a,destination)||guardians.get(a)!==true)||
      threshold<1n||threshold>BigInt(members.length)||delay<1n||principal<1n||
      !init.data.equals(initialData(owner,destination,guardians,threshold,delay,principal,salt)))
    throw Error('Invalid canonical vault policy');
  const details=Object.freeze({vault:address.toRawString(),owner:owner.toRawString(),destination:destination.toRawString(),
    guardians:Object.freeze(members.map(a=>a.toRawString()).sort()),threshold,delay,principal});
  const message=(kind,round,attached,deploy=false)=>{
    const body=beginCell().store(encoders[kind]({$$type:kind,...(kind==='Enroll'?{}:{round})})).endCell();
    return internal({to:address,value:attached,bounce:true,body,...(deploy?{init}:{})});
  };
  return Object.freeze({details,
    enrollment(actor){
      if(!same(actor,owner))throw Error('Owner authorization required');
      return message('Enroll',0n,principal+toNano('0.25'),true);
    },
    next({actor,kind,status,now}){
      if(!['Heartbeat','Approve','Recover','Cancel'].includes(kind)||status?.phase!==1n||!u64(status.round)||!status.round||
          !same(status.owner,owner)||!same(status.destination,destination)||status.amount!==principal||status.threshold!==threshold||
          !u64(status.eligibleAt)||!u64(status.approvals)||status.approvals>BigInt(members.length)||!u64(now))
        throw Error('Exact active vault state required');
      const ownerAction=kind==='Heartbeat'||kind==='Cancel';
      if(ownerAction?!same(actor,owner):!members.some(a=>same(actor,a)))throw Error('Wrong wallet role');
      if(kind==='Recover'&&(now<status.eligibleAt||status.approvals<threshold))throw Error('Recovery not eligible');
      return message(kind,status.round,toNano('0.05'));
    }
  });
}
