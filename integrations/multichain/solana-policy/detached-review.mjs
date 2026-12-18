import {appendTransactionMessageInstructions,compileTransaction,createTransactionMessage,
  getPublicKeyFromAddress,pipe,setTransactionMessageFeePayer,verifySignature} from '@solana/kit';

// The caller supplies only a public payer and a public actor. The existing
// verified native sandbox reader supplies the precise authorized action.
const same=(a,b)=>a instanceof Uint8Array&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const policyKey=s=>JSON.stringify([s.vault,s.owner,s.destination,s.guardians,s.threshold,
  String(s.delaySeconds),String(s.round),String(s.eligibleAt),s.approvals,s.approved,s.closed,s.eligible,
  s.role,String(s.principal),String(s.balance)]);
export function prepareSolanaDetachedReview({vm,vault,kind,actor,payer}){
  const initial=vault.status(actor),key=policyKey(initial),blockhash=vm.latestBlockhash();
  const instruction=vault.prepare(kind,{address:actor});
  // Drop signer objects at the boundary: only native account metadata remains.
  const pure={...instruction,accounts:instruction.accounts.map(({address,role})=>({address,role}))};
  const compiled=pipe(createTransactionMessage({version:0}),
    m=>setTransactionMessageFeePayer(payer,m),
    m=>vm.setTransactionMessageLifetimeUsingLatestBlockhash(m),
    m=>appendTransactionMessageInstructions([pure],m),compileTransaction);
  const messageBytes=Uint8Array.from(compiled.messageBytes);
  const required=Object.freeze(Object.keys(compiled.signatures));
  if(required.length!==new Set([payer,actor]).size||required.some(a=>a!==payer&&a!==actor))throw Error('Unexpected signer set');
  const signatures=new Map();let closed=false;
  const snapshot=entries=>({...compiled,lifetimeConstraint:{...compiled.lifetimeConstraint},messageBytes:messageBytes.slice(),signatures:Object.fromEntries(entries)});
  const check=()=>{
    if(closed)throw Error('Review closed');
    if(vm.latestBlockhash()!==blockhash||policyKey(vault.status(actor))!==key)
      throw Error('Native vault state or blockhash changed');
    vault.prepare(kind,{address:actor});
  };
  return Object.freeze({required,transaction(){
    check();
    return snapshot(required.map(a=>[a,null]));
  },cancel(){closed=true;signatures.clear();},async accept(address,response,reviewedMessage){
    check();
    if(!required.includes(address)||signatures.has(address)||!same(reviewedMessage,messageBytes))
      throw Error('Unexpected signer or message');
    if(!response||Object.keys(response).length!==1||!(response[address] instanceof Uint8Array)||response[address].length!==64)
      throw Error('Missing exact detached signature');
    const signature=Uint8Array.from(response[address]);
    if(!await verifySignature(await getPublicKeyFromAddress(address),signature,messageBytes))
      throw Error('Invalid detached native signature');
    check();
    if(signatures.has(address))throw Error('Duplicate detached signature');
    signatures.set(address,signature);
  },finish(){
    check();
    if(required.some(a=>!signatures.has(a)))throw Error('Missing required signature');
    closed=true;
    return snapshot(required.map(a=>[a,signatures.get(a).slice()]));
  }});
}
