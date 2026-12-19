// Isolated, single-validator application adapter. The caller must pin the
// genesis and exact immutable program hash from a separately reviewed enrollment.
import {createHash} from 'node:crypto';
import {createSolanaRpc,getAddressDecoder,getAddressEncoder,getU32Decoder,getProgramDerivedAddress,
  appendTransactionMessageInstructions,compileTransaction,createTransactionMessage,createNoopSigner,getPublicKeyFromAddress,
  pipe,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,verifySignature,isBlockhash} from '@solana/kit';
import {SYSVAR_CLOCK_ADDRESS,getSysvarClockDecoder} from '@solana/sysvars';
import {VAULT_SIZE,prepareEnrollment} from './client.mjs';
import {trustedVaultScope,decodeVerifiedVault,prepareVerifiedVaultAction} from './vault-policy-state.mjs';

const loader='BPFLoaderUpgradeab1e11111111111111111111111';
const legacy='BPFLoader2111111111111111111111111111111111';
const sysvar='Sysvar1111111111111111111111111111111111111';
const commitment='confirmed',sha=data=>createHash('sha256').update(data).digest('hex');
const addr=getAddressDecoder(),u32=getU32Decoder();
const same=(a,b)=>a instanceof Uint8Array&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const data=a=>{
  if(!a||!Array.isArray(a.data)||a.data[1]!=='base64')throw Error('Missing native binary account');
  const bytes=Buffer.from(a.data[0],'base64');
  if(bytes.toString('base64')!==a.data[0])throw Error('Invalid native binary account');
  return bytes;
};
const stateKey=s=>JSON.stringify([s.vault,s.owner,s.destination,s.guardians,s.threshold,
  String(s.delaySeconds),String(s.round),String(s.eligibleAt),s.approvals,s.approved,s.closed,s.eligible,
  s.role,String(s.principal),String(s.balance)]);

export async function openVerifiedSolanaValidatorVault({genesisHash,...input}){
  if(!isBlockhash(genesisHash))throw Error('Reviewed genesis hash required');
  const scope=trustedVaultScope(input),{programAddress,elfSha256,vault,owner}=scope;
  const rpc=createSolanaRpc('http://127.0.0.1:8899');
  const [programData]=await getProgramDerivedAddress({programAddress:loader,seeds:[getAddressEncoder().encode(programAddress)]});
  const genesis=async()=>{if(await rpc.getGenesisHash().send()!==genesisHash)throw Error('Unexpected ledger genesis');};
  async function snapshot(){
    await genesis();
    const [{value},reserve]=await Promise.all([
      rpc.getMultipleAccounts([programAddress,programData,vault,SYSVAR_CLOCK_ADDRESS],{encoding:'base64',commitment}).send(),
      rpc.getMinimumBalanceForRentExemption(VAULT_SIZE,{commitment}).send()]);
    const [p,d,v,c]=value;
    if(!p?.executable)throw Error('Immutable reviewed program required');
    const pBytes=data(p);
    if(p.owner===legacy){if(sha(pBytes)!==elfSha256)throw Error('Immutable reviewed program required');}
    else if(p.owner===loader){
      if(pBytes.length!==36||u32.decode(pBytes)!==2||addr.decode(pBytes.subarray(4))!==programData||
        !d||d.executable||d.owner!==loader)throw Error('Immutable reviewed program required');
      const bytes=data(d);
      if(bytes.length<=45||u32.decode(bytes)!==3||bytes[12]!==0||sha(bytes.subarray(45))!==elfSha256)
        throw Error('Immutable reviewed program required');
    }else throw Error('Immutable reviewed program required');
    if(!c||c.owner!==sysvar||c.executable||data(c).length!==40)throw Error('Unexpected native clock');
    const clock=getSysvarClockDecoder().decode(data(c));
    await genesis();
    return {v,reserve,clock};
  }
  async function status(actor){
    const {v,reserve,clock}=await snapshot();
    return decodeVerifiedVault(scope,actor,{exists:!!v,executable:v?.executable,programAddress:v?.owner,
      data:v?data(v):new Uint8Array(),lamports:v?.lamports},reserve,clock.unixTimestamp);
  }
  async function prepare(kind,actor){
    if(kind==='enroll'){
      if(actor!==owner)throw Error('Owner required');
      const {v,reserve}=await snapshot();
      if(v!==null)throw Error('Vault already exists');
      const instructions=prepareEnrollment({...scope,owner:createNoopSigner(owner),vault:createNoopSigner(vault),rentReserve:reserve});
      return {instructions,key:'absent:'+reserve,expected:[owner,vault]};
    }
    const s=await status(actor);
    return {instructions:[prepareVerifiedVaultAction(programAddress,kind,{address:actor},s)],key:stateKey(s),expected:[actor]};
  }
  await snapshot();
  return Object.freeze({status,async review(kind,actor,payer){
    const initial=await prepare(kind,actor);
    const {value:lifetime}=await rpc.getLatestBlockhash({commitment}).send();
    const instructions=initial.instructions.map(i=>({...i,accounts:i.accounts.map(({address,role})=>({address,role}))}));
    const compiled=pipe(createTransactionMessage({version:0}),m=>setTransactionMessageFeePayer(payer,m),
      m=>setTransactionMessageLifetimeUsingBlockhash(lifetime,m),m=>appendTransactionMessageInstructions(instructions,m),compileTransaction);
    const bytes=Uint8Array.from(compiled.messageBytes),required=Object.freeze(Object.keys(compiled.signatures));
    const signers=new Set([...initial.expected,payer]);
    if(required.length!==signers.size||required.some(a=>!signers.has(a)))throw Error('Unexpected signer set');
    let closed=false;const signatures=new Map();
    const copy=entries=>({...compiled,lifetimeConstraint:{...compiled.lifetimeConstraint},messageBytes:bytes.slice(),signatures:Object.fromEntries(entries)});
    async function check(){
      if(closed)throw Error('Review closed');
      if((await prepare(kind,actor)).key!==initial.key)throw Error('Native vault state changed');
      const [valid,height]=await Promise.all([rpc.isBlockhashValid(lifetime.blockhash,{commitment}).send(),rpc.getBlockHeight({commitment}).send()]);
      if(valid.value!==true||height>lifetime.lastValidBlockHeight)throw Error('Native blockhash expired');
      if(closed)throw Error('Review closed');
    }
    return Object.freeze({required,async transaction(){await check();return copy(required.map(a=>[a,null]));},
      cancel(){closed=true;signatures.clear();},
      async accept(address,response,reviewedMessage){
        await check();
        if(!required.includes(address)||signatures.has(address)||!same(reviewedMessage,bytes)||
          !response||Object.keys(response).length!==1||!(response[address] instanceof Uint8Array)||response[address].length!==64)
          throw Error('Unexpected detached signer or message');
        const signature=Uint8Array.from(response[address]);
        if(!await verifySignature(await getPublicKeyFromAddress(address),signature,bytes))throw Error('Invalid detached native signature');
        await check();
        if(signatures.has(address))throw Error('Duplicate detached signature');
        signatures.set(address,signature);
      },
      async finish(){
        await check();
        if(required.some(a=>!signatures.has(a)))throw Error('Missing required signature');
        closed=true;
        return copy(required.map(a=>[a,signatures.get(a).slice()]));
      }});
  }});
}
