// Native SPL Token authorization experiment, NOT OmegaVault policy completion.
// No RPC, no local validator daemon, no secrets, no setAccount or bypass.
// Uses the pinned upstream Solana instruction builders and native SVM.
import test from 'node:test';
import assert from 'node:assert/strict';
import {LiteSVM,FailedTransactionMetadata} from 'litesvm';
import {appendTransactionMessageInstructions,createTransactionMessage,generateKeyPairSigner,
  lamports,pipe,setTransactionMessageFeePayerSigner,signTransactionMessageWithSigners,
  getSignatureFromTransaction,signBytes} from '@solana/kit';
import {getCreateAccountInstruction} from '@solana-program/system';
import {TOKEN_PROGRAM_ADDRESS,AuthorityType,getInitializeMint2Instruction,getInitializeAccount3Instruction,
  getInitializeMultisig2Instruction,getMintToInstruction,getSetAuthorityInstruction,getTransferCheckedInstruction,
  getMintSize,getTokenSize,getMultisigSize,decodeToken,decodeMultisig} from '@solana-program/token';
import {prepareEnrollment} from './policy-session.mjs';
import {prepareSolanaQuorumExperiment} from './solana-quorum-experiment.mjs';

test('native SPL Token 2-of-3 authority rotation and actual recovered spending, reduced semantics',async()=>{
  const vm=new LiteSVM().withSigverify(true).withBlockhashCheck(true);
  const [payer,owner,rescue,g1,g2,g3,outsider,mint,token,target,multi,alternateToken]=
    await Promise.all(Array.from({length:12},()=>generateKeyPairSigner()));
  const guardians=[g1,g2,g3];
  assert(!(vm.airdrop(payer.address,lamports(10_000_000_000n)) instanceof FailedTransactionMetadata));
  const evidence={runtime:'LiteSVM 1.6.4',program:TOKEN_PROGRAM_ADDRESS,threshold:'2 of 3',
    receipts:{},denials:{},limitations:{}};
  const tx=async instructions=>pipe(createTransactionMessage({version:0}),
    m=>setTransactionMessageFeePayerSigner(payer,m),
    m=>vm.setTransactionMessageLifetimeUsingLatestBlockhash(m),
    m=>appendTransactionMessageInstructions(instructions,m),
    signTransactionMessageWithSigners);
  const run=async(label,instructions)=>{
    vm.expireBlockhash();
    const signed=await tx(instructions),digest=getSignatureFromTransaction(signed);
    const result=vm.sendTransaction(signed);
    assert(!(result instanceof FailedTransactionMetadata),label+': '+result.toString());
    assert(vm.getTransaction(digest),'missing receipt '+label);
    evidence.receipts[label]=digest;return signed;
  };
  const permit=(account,authority,newAuthority,multiSigners=[])=>getSetAuthorityInstruction({
    owned:account.address,owner:authority,authorityType:AuthorityType.AccountOwner,newAuthority,
    multiSigners});
  const create=(size,account)=>getCreateAccountInstruction({payer,newAccount:account,
    space:BigInt(size),lamports:vm.minimumBalanceForRentExemption(BigInt(size)),programAddress:TOKEN_PROGRAM_ADDRESS});
  await run('mint', [create(getMintSize(),mint),getInitializeMint2Instruction({mint:mint.address,decimals:0,mintAuthority:payer.address})]);
  const tokenInit=(account,authority)=>[create(getTokenSize(),account),getInitializeAccount3Instruction({
    account:account.address,mint:mint.address,owner:authority})];
  await run('accounts',[...tokenInit(token,owner.address),...tokenInit(target,rescue.address),...tokenInit(alternateToken,owner.address)]);
  await run('fund',[getMintToInstruction({mint:mint.address,token:token.address,mintAuthority:payer,amount:100n}),
    getMintToInstruction({mint:mint.address,token:alternateToken.address,mintAuthority:payer,amount:1n})]);
  await run('quorum',[create(getMultisigSize(),multi),
    getInitializeMultisig2Instruction({multisig:multi.address,m:2,signers:guardians.map(g=>g.address)})]);
  const read=account=>{
    const a=vm.getAccount(account.address);assert(a.exists);assert.equal(a.programAddress,TOKEN_PROGRAM_ADDRESS);
    return decodeToken(a).data;
  };
  const quorum=decodeMultisig(vm.getAccount(multi.address)).data;
  assert.equal(quorum.m,2);assert.equal(quorum.n,3);assert.deepEqual(quorum.signers.slice(0,3),guardians.map(g=>g.address));
  // Use the existing consent layer, binding an explicit reduced-scope experiment.
  // This proof is not transaction authority and does not enforce inactivity.
  const session=prepareEnrollment({chain:'solana',network:'litesvm-local',origin:'https://localhost',
    owner:owner.address,destination:rescue.address,guardians:guardians.map(g=>g.address),threshold:2,delayMs:1000n,
    scope:{tokenAccount:token.address,mint:mint.address,quorumAccount:multi.address,mode:'native-authority-experiment-only'}});
  const msg=(signer)=>new TextEncoder().encode(session.message(signer.address));
  assert.equal(await session.submit(owner.address,await signBytes(outsider.keyPair.privateKey,msg(owner))),false);
  for(const key of [owner,...guardians]){
    const sig=await signBytes(key.keyPair.privateKey,msg(key));
    assert.equal(await session.submit(key.address,sig),true);
    assert.equal(await session.submit(key.address,sig),false);
  }
  assert.equal(session.status().allKeysVerified,true);
  const scope={network:'litesvm-local',tokenAccount:token.address,mint:mint.address,quorumAccount:multi.address};
  assert.throws(()=>prepareSolanaQuorumExperiment(session,{...scope,tokenAccount:alternateToken.address}),/scope/);
  const policy=session.policy,experiment=prepareSolanaQuorumExperiment(session,scope);
  assert.throws(()=>prepareSolanaQuorumExperiment(session,scope),/mismatch|incomplete/);
  assert.throws(()=>experiment.enroll(outsider),/owner signer/);
  assert.throws(()=>experiment.transition([g1,g1]),/Distinct/);
  assert.equal(experiment.capabilities.enforcedFixedDestination,false);
  evidence.policyHash=session.policyHash;assert.equal(policy.scope.tokenAccount,token.address);
  const deny=async(label,instructions,account=token,expectedOwner=multi.address)=>{
    vm.expireBlockhash();
    const signed=await tx(instructions),digest=getSignatureFromTransaction(signed),result=vm.sendTransaction(signed);
    assert(result instanceof FailedTransactionMetadata,label+' unexpectedly succeeded');
    const logs=result.meta().logs();
    assert(logs.some(l=>l.includes('Program '+TOKEN_PROGRAM_ADDRESS+' failed')),label+': '+logs.join(' '));
    assert.equal(read(account).owner,expectedOwner);
    assert(vm.getTransaction(digest),'missing denied receipt');
    evidence.denials[label]={digest,logs};
  };
  assert.equal(read(token).owner,owner.address);
  await deny('non-owner enrollment',[permit(token,outsider,multi.address)],token,owner.address);
  await run('owner enrollment',[experiment.enroll(owner),permit(alternateToken,owner,multi.address)]);
  assert.equal(read(token).owner,multi.address);
  assert.equal(read(token).amount,100n);
  const rotation=(signers)=>permit(token,multi.address,policy.destination,signers);
  await deny('single guardian',[rotation([g1])]);
  await deny('guardian and outsider',[rotation([g1,outsider])]);
  await deny('duplicate guardian',[rotation([g1,g1])]);
  await deny('old owner bypass',[permit(token,owner,rescue.address)]);
  const recovery=await run('quorum authority transition',[experiment.transition([g1,g2])]);
  assert.equal(read(token).owner,rescue.address);
  const immediate=vm.sendTransaction(recovery);
  assert(immediate instanceof FailedTransactionMetadata);
  assert.match(immediate.toString(),/AlreadyProcessed/);
  evidence.denials['immediate replay']={digest:getSignatureFromTransaction(recovery),error:immediate.toString()};
  await deny('stale authority fresh transaction',[rotation([g2,g3])],token,rescue.address);
  const replay=vm.sendTransaction(recovery);
  assert(replay instanceof FailedTransactionMetadata);
  assert.match(replay.toString(),/BlockhashNotFound|AlreadyProcessed/);
  assert.equal(read(token).owner,rescue.address);
  evidence.denials['exact transaction replay']={digest:getSignatureFromTransaction(recovery),error:replay.toString()};
  await run('recovered spending',[getTransferCheckedInstruction({source:token.address,mint:mint.address,
    destination:target.address,authority:rescue,amount:100n,decimals:0})]);
  assert.equal(read(token).amount,0n);assert.equal(read(target).amount,100n);
  // Explicitly verify the limitation on a separate disposable account: native
  // SPL multisig has no enforced destination, inactivity, heartbeat or veto.
  const before=vm.getClock().unixTimestamp;
  await run('limitation arbitrary destination',[permit(alternateToken,multi.address,outsider.address,[g1,g3])]);
  assert.equal(read(alternateToken).owner,outsider.address);
  evidence.limitations={unrestrictedQuorumRotation:true,clockBefore:String(before),
    clockAfter:String(vm.getClock().unixTimestamp),inactivityEnforced:false,heartbeatEnforced:false,ownerVetoEnforced:false};
  evidence.result={token:token.address,recipient:target.address,rescueOwner:rescue.address,
    sourceBalance:String(read(token).amount),recipientBalance:String(read(target).amount)};
  console.log('OMEGAVAULT_SOLANA '+JSON.stringify(evidence));
});
