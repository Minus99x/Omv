// Restricted local integration adapter for the legacy SPL Token program.
// This is a reduced-semantics experiment, never a canonical recovery route.
// Native multisig cannot enforce OmegaVault inactivity, reset, veto, destination.
import {isAddress} from '@solana/kit';
import {AuthorityType,getSetAuthorityInstruction} from '@solana-program/token';

export function prepareSolanaQuorumExperiment(session,{network,tokenAccount,mint,quorumAccount}){
  const p=session.policy,scope=p.scope;
  if(p.chain!=='solana'||network!=='litesvm-local'||p.network!==network||
      scope?.mode!=='native-authority-experiment-only'||
      ![tokenAccount,mint,quorumAccount].every(isAddress)||
      new Set([tokenAccount,mint,quorumAccount]).size!==3||
      scope.tokenAccount!==tokenAccount||scope.mint!==mint||scope.quorumAccount!==quorumAccount)
    throw Error('Exact disposable reduced-semantics experiment scope required');
  if(session.takeForReview({chain:'solana',network,owner:p.owner,policyHash:session.policyHash})!==p)
    throw Error('Policy changed');
  const action=(owner,newAuthority,multiSigners=[])=>getSetAuthorityInstruction({
    owned:tokenAccount,owner,newAuthority,authorityType:AuthorityType.AccountOwner,multiSigners});
  return Object.freeze({
    capabilities:Object.freeze({nativeQuorum:true,actualInactivity:false,heartbeatReset:false,ownerVeto:false,
      enforcedFixedDestination:false,productionReady:false}),
    enroll(ownerSigner){
      if(ownerSigner?.address!==p.owner)throw Error('Enrolled owner signer required');
      return action(ownerSigner,quorumAccount);
    },
    transition(guardianSigners){
      if(!Array.isArray(guardianSigners)||guardianSigners.length<p.threshold||
          new Set(guardianSigners.map(s=>s.address)).size!==guardianSigners.length||
          guardianSigners.some(s=>!p.guardians.includes(s.address)))throw Error('Distinct enrolled signers required');
      return action(quorumAccount,p.destination,guardianSigners);
    }
  });
}
