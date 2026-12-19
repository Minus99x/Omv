import {getStructDecoder,getArrayDecoder,getAddressDecoder,getAddressEncoder,getU8Decoder,
  getU16Decoder,getU64Decoder,getI64Decoder} from '@solana/kit';
import {VAULT_SIZE,encodeAction,policyInstruction} from './client.mjs';

const zero='11111111111111111111111111111111';
const addr=getAddressDecoder(),u8=getU8Decoder(),u64=getU64Decoder();
const vaultLayout=getStructDecoder([['version',u8],['terminal',u8],['threshold',u8],['count',u8],
  ['delay',u64],['eligibleAt',getI64Decoder()],['round',u64],['bits',getU16Decoder()],['principal',u64],
  ['owner',addr],['destination',addr],['members',getArrayDecoder(addr,{size:16})]]);
const validKey=value=>typeof value==='string'&&value!==zero&&addr.decode(getAddressEncoder().encode(value))===value;
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
export function trustedVaultScope({programAddress,elfSha256,vault,owner,destination,guardians,threshold,delaySeconds,principal}){
  guardians=Object.freeze([...guardians]);
  if(! /^[a-f0-9]{64}$/.test(elfSha256)||![programAddress,vault,owner,destination,...guardians].every(validKey)||
    owner===destination||[owner,destination,...guardians].includes(vault)||guardians.includes(owner)||new Set(guardians).size!==guardians.length||
    guardians.length>16||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length||
    typeof delaySeconds!=='bigint'||delaySeconds<1n||typeof principal!=='bigint'||principal<1n)
    throw Error('Invalid trusted vault scope');
  return Object.freeze({programAddress,elfSha256,vault,owner,destination,guardians,threshold,delaySeconds,principal});
}
export function decodeVerifiedVault({programAddress,vault,owner,destination,guardians,threshold,delaySeconds,principal},actor,a,reserve,timestamp){
    if(!validKey(actor))throw Error('Invalid actor');
    if(!a.exists||a.executable||a.programAddress!==programAddress||BigInt(a.data.length)!==VAULT_SIZE)
      throw Error('Unexpected native vault account');
    const v=vaultLayout.decode(a.data),actual=v.members.slice(0,v.count);
    if(v.version!==1||![0,1].includes(v.terminal)||v.count!==guardians.length||v.threshold!==threshold||
      v.owner!==owner||v.destination!==destination||!same(actual,guardians)||v.members.slice(v.count).some(k=>k!==zero)||
      v.delay!==delaySeconds||v.bits>>>v.count!==0||v.principal!==(v.terminal?0n:principal))
      throw Error('Native policy mismatch');
    if(a.lamports<reserve+v.principal)throw Error('Native vault balance below reserve and principal');
    const eligible=timestamp>=v.eligibleAt;
    const approvals=Object.freeze(actual.filter((_,i)=>Boolean(v.bits&(1<<i))));
    const role=actor===owner?'owner':actual.includes(actor)?'guardian':'observer';
    return Object.freeze({vault,owner,destination,guardians,threshold,delaySeconds,round:v.round,eligibleAt:v.eligibleAt,
      approvals,approved:approvals.includes(actor),closed:!!v.terminal,eligible,role,principal:v.principal,balance:a.lamports,
      ledgerTimestamp:timestamp,recoveryConditionsMet:!v.terminal&&eligible&&approvals.length>=threshold});
}
export function prepareVerifiedVaultAction(programAddress,kind,actor,s){
    if(s.closed)throw Error('Vault closed');
    if(kind==='heartbeat'||kind==='cancel'){if(s.role!=='owner')throw Error('Owner required');}
    else if(kind==='approve'){if(s.role!=='guardian'||!s.eligible||s.approved)throw Error('Guardian approval not eligible');}
    else if(kind==='recover'){if(s.role!=='guardian'||!s.recoveryConditionsMet)throw Error('Recovery conditions not met');}
    else throw Error('Unsupported vault action');
    return policyInstruction({programAddress,vault:s.vault,actor,data:encodeAction({heartbeat:1,approve:2,recover:3,cancel:4}[kind],s.round),
      destination:kind==='recover'?s.destination:kind==='cancel'?s.owner:undefined});
}
