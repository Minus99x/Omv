// Read-only native account verification for the isolated TON TVM sandbox.
// Deliberately not a public-network RPC or consensus proof.
import {Blockchain} from '@ton/sandbox';
import {Address,Dictionary} from '@ton/core';
import {OmegaVault} from './tolk-vault.mjs';
import {reviewVault} from './vault-intent.mjs';

export async function openVerifiedTonSandboxVault({chain,vault}) {
  if(!(chain instanceof Blockchain))throw Error('Isolated TON sandbox required');
  const canonical=new OmegaVault(vault.address,Object.freeze({...vault.init}));
  const review=await reviewVault(canonical);
  const expectedConfig=canonical.init.data.beginParse().loadRef();
  const {details}=review;
  const role=actor=>{
    if(!Address.isAddress(actor))throw Error('Expected native wallet address');
    const raw=actor.toRawString();
    return raw===details.owner?'owner':details.guardians.includes(raw)?'guardian':'other';
  };
  async function snapshot() {
    const now=chain.now;
    if(!Number.isSafeInteger(now)||now<0)throw Error('Exact sandbox time required');
    const account=await chain.getContract(canonical.address), state=account.accountState;
    const lt=account.lastTransactionLt, hash=account.lastTransactionHash, balance=account.balance;
    const common={now:BigInt(now),lastTransactionLt:lt,lastTransactionHash:hash,balance};
    if(!state||state.type==='uninit')return Object.freeze({...common,phase:0n});
    if(state.type!=='active'||!state.state.code?.equals(canonical.init.code)||!state.state.data)
      throw Error('Canonical deployed code required');
    const storage=state.state.data.beginParse(), config=storage.loadRef();
    if(!config.equals(expectedConfig))throw Error('Canonical enrolled policy required');
    const approved=storage.loadDict(Dictionary.Keys.Address(),Dictionary.Values.Bool());
    const count=BigInt(storage.loadUint(16)),round=storage.loadUintBig(64),
      lastHeartbeat=storage.loadUintBig(64),phase=BigInt(storage.loadUint(8));
    storage.endParse();
    const approvals=approved.keys().map(a=>{
      if(!details.guardians.includes(a.toRawString())||approved.get(a)!==true)
        throw Error('Unexpected native approval');
      return a.toRawString();
    }).sort();
    if(count!==BigInt(approvals.length)||phase>3n||
        (phase===0n&&!state.state.data.equals(canonical.init.data))||
        (phase!==0n&&(!round||lastHeartbeat>BigInt(now))))
      throw Error('Invalid native vault state');
    const status=await chain.openContract(canonical).getStatus();
    if(status.phase!==phase||status.round!==round||status.eligibleAt!==lastHeartbeat+details.delay||
       status.approvals!==count||status.threshold!==details.threshold||status.amount!==details.principal||
       status.owner.toRawString()!==details.owner||status.destination.toRawString()!==details.destination)
      throw Error('Getter and native storage disagree');
    const latest=await chain.getContract(canonical.address);
    if(chain.now!==now||latest.lastTransactionLt!==lt||latest.lastTransactionHash!==hash||latest.balance!==balance)
      throw Error('Native snapshot changed');
    if(phase===1n&&balance<details.principal)throw Error('Native vault principal unavailable');
    return Object.freeze({...common,phase,round,eligibleAt:status.eligibleAt,approvals:Object.freeze(approvals),count,
      status:Object.freeze(status)});
  }
  return Object.freeze({details,snapshot,
    async prepare({actor,kind}){
      const s=await snapshot(),r=role(actor);
      if(kind==='Enroll'){
        if(s.phase!==0n||r!=='owner')throw Error('Owner enrollment requires an unenrolled vault');
        return review.enrollment(actor);
      }
      if(s.phase!==1n)throw Error('Native vault is not active');
      if(kind==='Approve'&&s.approvals.includes(actor.toRawString()))throw Error('Guardian already approved');
      return review.next({actor,kind,status:s.status,now:s.now});
    }
  });
}
