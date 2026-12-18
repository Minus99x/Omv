// Reusable unsigned OmegaVault Move transaction and state interface.
// No wallet keys, signing, fee sponsorship or submission in this module.
import {AccountAddress} from '@aptos-labs/ts-sdk';
const addr=value=>{
  if(typeof value!=='string'||!/^0x[0-9a-f]{64}$/i.test(value)||/^0x0+$/i.test(value))throw Error('Expected full nonzero Aptos address');
  return AccountAddress.fromString(value).toStringLong();
};
// REST Move address formatting can omit leading zeroes. The SDK performs
// canonicalization before comparing these chain-returned values.
export function parseLedgerAddress(value){
 if(typeof value!=='string'||!/^0x[0-9a-f]{1,64}$/i.test(value)||/^0x0+$/i.test(value))throw Error('Invalid native address');
 return AccountAddress.fromString(value,{maxMissingChars:63}).toStringLong();
}
const uint=(value,min=0n)=>{if(typeof value!=='bigint'||value<min||value>=2n**64n)throw Error('Expected u64 bigint');return value.toString()};
export async function localPolicyClient(aptos,moduleAddress){
  const module=addr(moduleAddress)+'::vault';
  // Network.LOCAL uses these explicit endpoints in the disposable runtime.
  const checkEndpoint=()=>{if(aptos.config?.network!=='local'||aptos.config?.fullnode!=='http://127.0.0.1:8080/v1')throw Error('Expected exact local RPC endpoint')};
  checkEndpoint();
  const ledger=await aptos.getLedgerInfo();
  if(ledger.chain_id!==4)throw Error('Expected disposable Aptos chain');
  const guard=async()=>{checkEndpoint();if((await aptos.getLedgerInfo()).chain_id!==4)throw Error('Unexpected chain')};
  const build=async(sender,method,functionArguments)=>{
    await guard();
    return aptos.transaction.build.simple({sender:addr(sender),data:{function:module+'::'+method,functionArguments},options:{maxGasAmount:100000}});
  };
  return Object.freeze({module,
    async state(owner){await guard();return aptos.view({payload:{function:module+'::state',functionArguments:[addr(owner)]}})},
    async enrollment(owner,{destination,guardians,threshold,delaySeconds,amountOctas}){
      const actor=addr(owner),rescue=addr(destination),members=guardians.map(addr);
      if(rescue===actor||members.includes(actor)||members.length>32||new Set(members).size!==members.length||
          BigInt(uint(threshold,1n))>BigInt(members.length))throw Error('Invalid enrollment scope');
      return build(actor,'enroll',[rescue,members,uint(threshold,1n),uint(delaySeconds,1n),uint(amountOctas,1n)]);
    },
    async action(sender,{kind,owner,round}){
      if(!['heartbeat','approve','recover','cancel'].includes(kind))throw Error('Unsupported vault action');
      if(['heartbeat','cancel'].includes(kind)&&addr(sender)!==addr(owner))throw Error('Owner signature required');
      return build(sender,kind,[addr(owner),uint(round)]);
    }
  });
}
