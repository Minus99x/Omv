// Narrow disposable-network Soroban authorization adapter, not RPC simulation
// or account-threshold verification. Only classic single-key address entries.
import {Account,Address,Asset,Contract,Keypair,Networks,Operation,StrKey,TransactionBuilder,authorizeEntry,nativeToScVal,rpc,xdr} from '@stellar/stellar-sdk';
import {policyClient} from './client.mjs';
const invocation=(op,children=[])=>new xdr.SorobanAuthorizedInvocation({
 function:xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(op.body.invokeHostFunctionOp.hostFunction.invokeContract),
 subInvocations:children
});
export async function authorizeReviewedPolicy({contractId,kind,actor,scope,round,networkPassphrase,latestLedger,expirationLedger,simulatedAuth,sign}){
 if(networkPassphrase!==Networks.STANDALONE)throw Error('Only disposable Stellar standalone network supported');
 if(!StrKey.isValidEd25519PublicKey(actor)||typeof sign!=='function')throw Error('Classic actor wallet required');
 if(!Number.isSafeInteger(latestLedger)||latestLedger<1||!Number.isSafeInteger(expirationLedger)||
    expirationLedger<=latestLedger||expirationLedger>0xffffffff||expirationLedger-latestLedger>100)
  throw Error('Invalid authorization expiration');
 const client=policyClient(contractId);
 const op=kind==='enroll'?client.enrollment(actor,scope):client.action(actor,{kind,round});
 const host=op.body.invokeHostFunctionOp.hostFunction;
 const children=kind==='enroll'?[invocation(new Contract(Asset.native().contractId(networkPassphrase)).call('transfer',
  Address.fromString(actor).toScVal(),Address.fromString(contractId).toScVal(),nativeToScVal(scope.principalStroops,{type:'i128'})))]:[];
 const expected=invocation(op,children);
 if(!Array.isArray(simulatedAuth)||simulatedAuth.length!==1)throw Error('Expected exactly one actor authorization entry');
 const entry=xdr.SorobanAuthorizationEntry.fromXdr(simulatedAuth[0].toXdr());
 if(entry.credentials.type!=='sorobanCredentialsAddress')throw Error('Expected legacy classic-address credentials');
 const credential=entry.credentials.address;
 if(Address.fromScAddress(credential.address).toString()!==actor)throw Error('Wrong authorization actor');
 if(credential.signatureExpirationLedger!==0||!(credential.signature.type==='scvVoid'||
    credential.signature.type==='scvVec'&&credential.signature.vec?.length===0))
  throw Error('Expected unsigned simulation credentials');
 if(!Buffer.from(entry.rootInvocation.toXdr()).equals(Buffer.from(expected.toXdr())))throw Error('Authorization invocation differs from reviewed policy');
 const signed=await authorizeEntry(entry,async(preimage,payload)=>{
  const signature=await sign(preimage,Uint8Array.from(payload));
  if(!(signature instanceof Uint8Array)||!Keypair.fromPublicKey(actor).verify(payload,signature))
   throw Error('Wallet signature does not match reviewed actor');
  return {publicKey:actor,signature};
 },expirationLedger,networkPassphrase);
 return Operation.invokeHostFunction({func:host,auth:[signed]});
}

// The fee payer is a separate user-controlled classic account. Neither
// authorization nor assembly provides custody, live RPC or a fee-payer key.
export function buildPolicySimulationTransaction({contractId,kind,actor,scope,round,networkPassphrase,latestLedger,expirationLedger,feePayer,sequence,baseFee}){
 if(networkPassphrase!==Networks.STANDALONE||!StrKey.isValidEd25519PublicKey(feePayer)||feePayer===actor||
    !StrKey.isValidEd25519PublicKey(actor))throw Error('Distinct disposable classic fee payer required');
 if(!Number.isSafeInteger(latestLedger)||latestLedger<1||!Number.isSafeInteger(expirationLedger)||
   expirationLedger<=latestLedger||expirationLedger>0xffffffff||expirationLedger-latestLedger>100)
  throw Error('Invalid authorization expiration');
 if(typeof baseFee!=='string'||!/^\d+$/.test(baseFee)||BigInt(baseFee)<100n||BigInt(baseFee)>0xffffffffn||
    typeof sequence!=='string'||!/^\d+$/.test(sequence)||BigInt(sequence)>=2n**63n-1n)
  throw Error('Invalid fee or account sequence');
 const client=policyClient(contractId);
 const op=kind==='enroll'?client.enrollment(actor,scope):client.action(actor,{kind,round});
 return new TransactionBuilder(new Account(feePayer,sequence),{fee:baseFee,networkPassphrase})
  .addOperation(op).setLedgerbounds(latestLedger,expirationLedger).setTimeout(0).build();
}
export async function assembleReviewedPolicyTransaction({simulation,maximumFee,...opts}){
 const raw=buildPolicySimulationTransaction(opts);
 if(!simulation?._parsed||!rpc.Api.isSimulationSuccess(simulation)||rpc.Api.isSimulationError(simulation)||
    rpc.Api.isSimulationRestore(simulation)||simulation.latestLedger!==opts.latestLedger||
    typeof simulation.minResourceFee!=='string'||!/^\d+$/.test(simulation.minResourceFee)||
    !Array.isArray(simulation.result?.auth))
  throw Error('Expected successful fresh parsed simulation without restore');
 if(simulation.transactionData.build().resourceFee!==BigInt(simulation.minResourceFee))throw Error('Simulation resource fee mismatch');
 if(typeof maximumFee!=='bigint'||maximumFee<100n||maximumFee>0xffffffffn||
    BigInt(raw.fee)+BigInt(simulation.minResourceFee)>maximumFee)
  throw Error('Simulation fee exceeds approved maximum');
 const op=await authorizeReviewedPolicy({...opts,simulatedAuth:simulation.result.auth});
 const tx=rpc.assembleTransaction(raw,simulation).clearOperations().addOperation(op).build();
 if(BigInt(tx.fee)>maximumFee||tx.source!==opts.feePayer||tx.sequence!==raw.sequence||
    tx.ledgerBounds?.maxLedger!==opts.expirationLedger||tx.operations.length!==1||tx.signatures.length)
  throw Error('Unexpected assembled transaction');
 return tx;
}

export {prepareStellarFeePayerReview} from './core-signing.mjs';
