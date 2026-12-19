import {prepareSolanaDetachedReview} from './detached-review.mjs';
import {createHash} from 'node:crypto';
import {LiteSVM} from 'litesvm';
import {getAddressDecoder,getAddressEncoder,getU32Decoder,getProgramDerivedAddress} from '@solana/kit';
import {VAULT_SIZE} from './client.mjs';
import {trustedVaultScope,decodeVerifiedVault,prepareVerifiedVaultAction} from './vault-policy-state.mjs';
const loader='BPFLoaderUpgradeab1e11111111111111111111111';
const addr=getAddressDecoder(),u32=getU32Decoder();
const sha=data=>createHash('sha256').update(data).digest('hex');
export async function openVerifiedSolanaSandboxVault({vm,...input}){
  if(!(vm instanceof LiteSVM))throw Error('Native sandbox required');
  const scope=trustedVaultScope(input),{programAddress,elfSha256,vault}=scope;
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
    return decodeVerifiedVault(scope,actor,vm.getAccount(vault),vm.minimumBalanceForRentExemption(VAULT_SIZE),vm.getClock().unixTimestamp);
  }
  verifyProgram();
  const verified=Object.freeze({status,review(kind,actor,payer){return prepareSolanaDetachedReview({vm,vault:verified,kind,actor,payer});},
    prepare(kind,actor){return prepareVerifiedVaultAction(programAddress,kind,actor,status(actor.address));}});
  return verified;
}
