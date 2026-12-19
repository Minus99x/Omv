import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {reviewEnrollmentChallenge,signEnrollmentChallenge,importEnrollmentProof} from './enrollment-exchange.mjs';
const [owner,g1,g2,dest]=Array.from({length:4},()=>new Ed25519Keypair());
const scope={origin:'http://127.0.0.1:4173',chainIdentifier:'localGenesis',packageId:'0x'+'a'.repeat(64)};
const input={...scope,owner:owner.toSuiAddress(),destination:dest.toSuiAddress(),guardians:[g1.toSuiAddress(),g2.toSuiAddress()],threshold:2,delayMs:86400000n,amountMist:1000000n};
function selection(key,callback){
  const account={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signPersonalMessage']};
  const wallet={accounts:[account],chains:account.chains,features:{'sui:signPersonalMessage':{async signPersonalMessage({message}){
    const r=await key.signPersonalMessage(message);return callback?callback(r,wallet):r;
  }}}};return {wallet,account};
}
test('independent proof exchange uses signed full policy and exact one-use originating challenge',async()=>{
  const first=createLocalSuiEnrollment(input),other=createLocalSuiEnrollment(input);
  const challenge=first.message(input.guardians[0]);
  const review=reviewEnrollmentChallenge(challenge,{...scope,account:input.guardians[0]});
  assert.equal(review.policy.scope.amountMist,'1000000');assert.equal(review.role,'guardian');
  const response=await signEnrollmentChallenge(selection(g1),challenge,scope);
  assert.equal(await importEnrollmentProof(other,response),false);
  assert.equal(await importEnrollmentProof(first,JSON.stringify({...JSON.parse(response),account:input.guardians[1]})),false);
  const wrong=await g2.signPersonalMessage(new TextEncoder().encode(challenge));
  assert.equal(await importEnrollmentProof(first,JSON.stringify({...JSON.parse(response),signature:wrong.signature})),false);
  assert.equal(await importEnrollmentProof(first,response),true);
  assert.equal(await importEnrollmentProof(first,response),false);
  assert.equal(first.status().guardiansVerified,1);
  assert.equal(first.status().allKeysVerified,false);
  for(const key of [g2,owner])assert(await first.submit(key.toSuiAddress(),(await key.signPersonalMessage(new TextEncoder().encode(first.message(key.toSuiAddress())))).signature));
  assert(first.status().allKeysVerified);
  first.cancel();assert.equal(await importEnrollmentProof(first,response),false);
});
test('recipient refuses changed origin, genesis, deployment, participant, policy, expiry and wallet response',async()=>{
  const session=createLocalSuiEnrollment(input),message=session.message(input.guardians[0]);
  const spec={...scope,account:input.guardians[0]};
  for(const change of [{origin:'http://127.0.0.1:4174'},{chainIdentifier:'other'},{packageId:'0x'+'b'.repeat(64)},{account:input.guardians[1]}])
    assert.throws(()=>reviewEnrollmentChallenge(message,{...spec,...change}));
  for(const changed of [message.replace('1000000','1000001'),message.replace('Signing role guardian','Signing role owner'),
    message.replace(/\d{13}$/,String(Date.now()-1)),message.replace(/\d{13}$/,String(Date.now()+600000)),message+'\nextra'])
    assert.throws(()=>reviewEnrollmentChallenge(changed,spec));
  await assert.rejects(signEnrollmentChallenge(selection(g2),message,scope));
  await assert.rejects(signEnrollmentChallenge(selection(g1,r=>({...r,bytes:'AA=='})),message,scope));
  await assert.rejects(signEnrollmentChallenge(selection(g1,(r,w)=>{w.accounts=[];return r;}),message,scope));
});
