import {prepareSolanaDetachedReview} from './detached-review.mjs';
// Local LiteSVM application reader. The validator RPC integration is separate;
// this module does not treat an in-process VM as a consensus ledger.
import {createHash} from 'node:crypto';
import {LiteSVM} from 'litesvm';
import {getStructDecoder,getArrayDecoder,getAddressDecoder,getAddressEncoder,getU8Decoder,
  getU16Decoder,getU32Decoder,getU64Decoder,getI64Decoder,getProgramDerivedAddress} from '@solana/kit';
import {VAULT_SIZE,encodeAction,policyInstruction} from './client.mjs';

const loader='BPFLoaderUpgradeab1e11111111111111111111111',zero='11111111111111111111111111111111';
const addr=getAddressDecoder(),u8=getU8Decoder(),u64=getU64Decoder(),u32=getU32Decoder();
const vaultLayout=getStructDecoder([['version',u8],['terminal',u8],['threshold',u8],['count',u8],
  ['delay',u64],['eligibleAt',getI64Decoder()],['round',u64],['bits',getU16Decoder()],['principal',u64],
  ['owner',addr],['destination',addr],['members',getArrayDecoder(addr,{size:16})]]);
const sha=data=>createHash('sha256').update(data).digest('hex');
const validKey=value=>typeof value==='string'&&value!==zero&&addr.decode(getAddressEncoder().encode(value))===value;
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
export async function openVerifiedSolanaSandboxVault({vm,programAddress,elfSha256,vault,owner,destination,guardians,threshold,delaySeconds,principal}){
  guardians=Object.freeze([...guardians]);
  if(!(vm instanceof LiteSVM)||! /^[a-f0-9]{64}$/.test(elfSha256)||![programAddress,vault,owner,destination,...guardians].every(validKey)||
    owner===destination||[owner,destination,...guardians].includes(vault)||guardians.includes(owner)||new Set(guardians).size!==guardians.length||
    guardians.length>16||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length||
    typeof delaySeconds!=='bigint'||delaySeconds<1n||typeof principal!=='bigint'||principal<1n)
    throw Error('Invalid trusted vault scope');
  const [programData]=await getProgramDerivedAddress({programAddress:loader,seeds:[getAddressEncoder().encode(programAddress)]});
  function verifyProgram(){
    const program=vm.getAccount(programAddress),data=vm.getAccount(programData);
    // Upstream UpgradeableLoaderState ABI: Program variant 2, ProgramData
    // variant 3, slot u64 and Option<Pubkey> at offset 12. ELF starts at 45.
    if(!program.exists||!program.executable||program.programAddress!==loader||program.data.length!==36||
      u32.decode(program.data)!==2||addr.decode(program.data.subarray(4))!==programData||
      !data.exists||data.executable||data.programAddress!==loader||data.data.length<=45||
      u32.decode(data.data)!==3||data.data[12]!==0||sha(data.data.subarray(45))!==elfSha256)
      throw Error('Immutable reviewed program required');
  }
  function status(actor){
    verifyProgram();
    if(!validKey(actor))throw Error('Invalid actor');
    const a=vm.getAccount(vault);
    if(!a.exists||a.executable||a.programAddress!==programAddress||BigInt(a.data.length)!==VAULT_SIZE)
      throw Error('Unexpected native vault account');
    const v=vaultLayout.decode(a.data),actual=v.members.slice(0,v.count);
    if(v.version!==1||![0,1].includes(v.terminal)||v.count!==guardians.length||v.threshold!==threshold||
      v.owner!==owner||v.destination!==destination||!same(actual,guardians)||v.members.slice(v.count).some(k=>k!==zero)||
      v.delay!==delaySeconds||v.bits>>>v.count!==0||v.principal!==(v.terminal?0n:principal))
      throw Error('Native policy mismatch');
    const reserve=vm.minimumBalanceForRentExemption(VAULT_SIZE);
    if(a.lamports<reserve+v.principal)throw Error('Native vault balance below reserve and principal');
    const timestamp=vm.getClock().unixTimestamp,eligible=timestamp>=v.eligibleAt;
    const approvals=Object.freeze(actual.filter((_,i)=>Boolean(v.bits&(1<<i))));
    const role=actor===owner?'owner':actual.includes(actor)?'guardian':'observer';
    return Object.freeze({vault,owner,destination,guardians,threshold,delaySeconds,round:v.round,eligibleAt:v.eligibleAt,
      approvals,approved:approvals.includes(actor),closed:!!v.terminal,eligible,role,principal:v.principal,balance:a.lamports,
      ledgerTimestamp:timestamp,recoveryConditionsMet:!v.terminal&&eligible&&approvals.length>=threshold});
  }
  verifyProgram();
  const verified=Object.freeze({status,review(kind,actor,payer){return prepareSolanaDetachedReview({vm,vault:verified,kind,actor,payer});},prepare(kind,actor){
    const s=status(actor.address);if(s.closed)throw Error('Vault closed');
    if(kind==='heartbeat'||kind==='cancel'){if(s.role!=='owner')throw Error('Owner required');}
    else if(kind==='approve'){if(s.role!=='guardian'||!s.eligible||s.approved)throw Error('Guardian approval not eligible');}
    else if(kind==='recover'){if(s.role!=='guardian'||!s.recoveryConditionsMet)throw Error('Recovery conditions not met');}
    else throw Error('Unsupported vault action');
    return policyInstruction({programAddress,vault,actor,data:encodeAction({heartbeat:1,approve:2,recover:3,cancel:4}[kind],s.round),
      destination:kind==='recover'?s.destination:kind==='cancel'?s.owner:undefined});
  }});
  return verified;
}
