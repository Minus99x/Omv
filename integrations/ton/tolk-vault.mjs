// Minimal contract-specific wrapper; all cell, dictionary, address and message
// primitives are from the pinned upstream TON SDK. No RPC or signing secrets.
import {readFileSync} from 'node:fs';
import {runTolkCompiler} from '@ton/tolk-js';
import {Address,beginCell,Cell,contractAddress,Dictionary} from '@ton/core';

export const errors=Object.freeze({
  'owner enrollment only':401,'principal and gas reserve required':402,
  'inactive or stale round':403,'owner only':404,'guardian only':405,
  'duplicate guardian':406,'owner not inactive':407,'guardian quorum required':408,
  'round exhausted':409,'owner and destination must differ':410,'invalid guardian':411,
  'invalid threshold':412,'invalid principal or delay':413,'noncanonical initial state':414,'unknown action':415
});
const opcodes=Object.freeze({Enroll:0x4f560001,Heartbeat:0x4f560002,Approve:0x4f560003,Recover:0x4f560004,Cancel:0x4f560005});
function storeAction(kind,msg){
  return b=>{
    if(msg.$$type!==kind)throw Error('Wrong action type');
    b.storeUint(opcodes[kind],32);
    if(kind!=='Enroll')b.storeUint(msg.round,64);
  };
}
export const storeEnroll=msg=>storeAction('Enroll',msg);
export const storeHeartbeat=msg=>storeAction('Heartbeat',msg);
export const storeApprove=msg=>storeAction('Approve',msg);
export const storeRecover=msg=>storeAction('Recover',msg);
export const storeCancel=msg=>storeAction('Cancel',msg);

let compilation;
export async function compileVault(){
  compilation??=(async()=>{
    const source=readFileSync(new URL('./contracts/omega_vault.tolk',import.meta.url),'utf8');
    const result=await runTolkCompiler({entrypointFileName:'omega_vault.tolk',fsReadCallback:path=>{
      if(path!=='omega_vault.tolk')throw Error('Unexpected contract source '+path);
      return source;
    }});
    if(result.status!=='ok'||result.tolkVersion!=='1.5.0')throw Error(result.message??'Unexpected compiler');
    const code=Cell.fromBase64(result.codeBoc64);
    if(code.hash().toString('hex')!==result.codeHashHex.toLowerCase())throw Error('Compiler cell hash mismatch');
    return {code,codeHash:result.codeHashHex.toLowerCase(),version:result.tolkVersion};
  })();
  return compilation;
}

// Serialize the exact Tolk Config + Storage schema. The contract validates
// constraints independently at enrollment, including for hand-built StateInit.
export function initialData(owner,destination,guardians,threshold,delay,amount,salt){
  const config=beginCell().storeAddress(owner).storeAddress(destination).storeDict(guardians)
    .storeUint(threshold,16).storeUint(delay,32).storeCoins(amount).storeUint(salt,256).endCell();
  return beginCell().storeRef(config).storeDict(Dictionary.empty(Dictionary.Keys.Address(),Dictionary.Values.Bool()))
    .storeUint(0,16).storeUint(0,64).storeUint(0,64).storeUint(0,8).endCell();
}
export class OmegaVault{
  static errors=errors;
  constructor(address,init){this.address=address;this.init=init;}
  static async fromInit(owner,destination,guardians,threshold,delay,amount,salt){
    const {code}=await compileVault();
    const init={code,data:initialData(owner,destination,guardians,threshold,delay,amount,salt)};
    return new OmegaVault(contractAddress(0,init),init);
  }
  async getStatus(provider){
    const {stack}=await provider.get('status',[]);
    const result={phase:stack.readBigNumber(),round:stack.readBigNumber(),eligibleAt:stack.readBigNumber(),
      approvals:stack.readBigNumber(),threshold:stack.readBigNumber(),amount:stack.readBigNumber(),
      owner:stack.readAddress(),destination:stack.readAddress()};
    if(stack.remaining!==0)throw Error('Unexpected status tuple');
    return result;
  }
}
