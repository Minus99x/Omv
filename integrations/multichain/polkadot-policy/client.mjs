// Native FRAME Recovery v51 extrinsics, not an inactivity-vault contract.
// This adapter builds only unsigned, exact local development-runtime calls.
import {decodeAddress,encodeAddress} from '@polkadot/util-crypto';
const account=a=>{
 if(typeof a!=='string')throw Error('Expected account address');
 const bytes=decodeAddress(a);
 if(bytes.length!==32||!bytes.some(Boolean))throw Error('Expected nonzero AccountId32');
 return bytes;
};
const cmp=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
const eq=(a,b)=>cmp(account(a),account(b))===0;
export const DEV_GENESIS='0xc9e7fa09852d960da7bf7451ec60725c2afe406acfc8b9b099805cb2adbc8ef2';
export async function nativeRecoveryClient(api,{owner,inheritor,guardians,threshold,delayBlocks}){
 const guard=async()=>{
  if(api.genesisHash.toHex()!==DEV_GENESIS||api.runtimeVersion.specName.toString()!=='rococo'||(await api.rpc.system.chain()).toString()!=='Development')throw Error('Unexpected development runtime');
  for(const method of ['setFriendGroups','initiateAttempt','approveAttempt','finishAttempt','cancelAttempt','controlInheritedAccount','revokeInheritor'])if(typeof api.tx.recovery?.[method]!=='function')throw Error('Unsupported recovery runtime');
 };
 await guard();
 const o=account(owner),r=account(inheritor),members=guardians.map(account).sort(cmp);
 if(cmp(o,r)===0||members.length>32||members.some((g,i)=>cmp(g,o)===0||cmp(g,r)===0||i>0&&cmp(g,members[i-1])===0)||!Number.isInteger(threshold)||threshold<1||threshold>members.length||!Number.isInteger(delayBlocks)||delayBlocks<1||delayBlocks>0xffffffff)throw Error('Invalid recovery scope');
 const group={friends:members.map(v=>encodeAddress(v,42)),friendsNeeded:threshold,inheritor,inheritanceDelay:delayBlocks,inheritancePriority:0,cancelDelay:2};
 const ownerRole=actor=>{if(!eq(actor,owner))throw Error('Owner authorization required')};
 const guardianRole=actor=>{if(!members.some(g=>cmp(g,account(actor))===0))throw Error('Guardian authorization required')};
 return Object.freeze({
  async enrollment(actor){await guard();ownerRole(actor);return api.tx.recovery.setFriendGroups([group])},
  async initiate(actor){await guard();guardianRole(actor);return api.tx.recovery.initiateAttempt(owner,0)},
  async approve(actor){await guard();guardianRole(actor);return api.tx.recovery.approveAttempt(owner,0)},
  async cancel(actor){await guard();ownerRole(actor);return api.tx.recovery.cancelAttempt(owner,0)},
  async finish(actor){await guard();guardianRole(actor);return api.tx.recovery.finishAttempt(owner,0)},
  async transfer(actor,amount){await guard();if(!eq(actor,inheritor)||typeof amount!=='bigint'||amount<=0n||amount>=2n**128n)throw Error('Invalid inheritor transfer');return api.tx.recovery.controlInheritedAccount(owner,api.tx.balances.transferKeepAlive(inheritor,amount))},
  async revoke(actor){await guard();ownerRole(actor);return api.tx.recovery.revokeInheritor()},
  async remove(actor){await guard();ownerRole(actor);return api.tx.recovery.setFriendGroups([])}
 });
}
