import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {prepareSuiEnrollment} from './sui-enrollment-transaction.mjs';
import {approveEnrollmentProof} from './enrollment-wallet.mjs';

const [owner,a,b,dest]=Array.from({length:4},()=>new Ed25519Keypair());
const spec={origin:'https://example.org',chainIdentifier:'freshGenesis',packageId:'0x'+'a'.repeat(64),
  amountMist:5000n,owner:owner.toSuiAddress(),destination:dest.toSuiAddress(),
  guardians:[a.toSuiAddress(),b.toSuiAddress()],threshold:2,delayMs:1000n};
const args=s=>({account:spec.owner,chainIdentifier:spec.chainIdentifier,packageId:spec.packageId,
  amountMist:spec.amountMist,policyHash:s.policyHash});
function selection(key,change){
  const account={address:key.toSuiAddress(),publicKey:key.getPublicKey().toRawBytes(),chains:['sui:localnet'],features:['sui:signPersonalMessage']};
  const wallet={accounts:[account],chains:account.chains,features:{
    'sui:signPersonalMessage':{async signPersonalMessage({message,account:requested,chain}){
      assert.equal(chain,'sui:localnet');assert.equal(requested,account);
      const response=await key.signPersonalMessage(message);
      return change?change(response,wallet):response;
    }}
  }};
  return {wallet,account};
}
test('Sui scope binds genesis, deployment, amount, policy and all distinct keys to one unsigned enrollment',async()=>{
  const s=createLocalSuiEnrollment(spec);
  for(const change of [{chainIdentifier:'otherGenesis'},{packageId:'0x'+'b'.repeat(64)},{amountMist:1n},{threshold:1}])
    assert.notEqual(createLocalSuiEnrollment({...spec,...change}).policyHash,s.policyHash);
  assert.throws(()=>prepareSuiEnrollment(s,args(s)));
  await assert.rejects(approveEnrollmentProof(selection(a,r=>({...r,bytes:'AA=='})),s));
  await assert.rejects(approveEnrollmentProof(selection(a,(r,w)=>{w.accounts=[];return r;}),s));
  for(const key of [a,b,owner]) await approveEnrollmentProof(selection(key),s);
  assert.equal(s.status().guardiansVerified,2);
  for(const change of [{chainIdentifier:'otherGenesis'},{packageId:'0x'+'b'.repeat(64)},{amountMist:1n},{account:a.toSuiAddress()}])
    assert.throws(()=>prepareSuiEnrollment(s,{...args(s),...change}));
  assert.equal(s.status().allKeysVerified,true);
  const tx=prepareSuiEnrollment(s,args(s));
  assert.equal(tx.getData().commands.at(-1).MoveCall.function,'enroll');
  assert.throws(()=>prepareSuiEnrollment(s,args(s)));
});
test('cancel during wallet signature does not accept the proof',async()=>{
  const s=createLocalSuiEnrollment(spec);
  await assert.rejects(approveEnrollmentProof(selection(owner,r=>{s.cancel();return r;}),s),/rejected/);
  assert.equal(s.status().ownerVerified,false);
});

test('portable enrollment policy digest remains byte-compatible with historical Node SHA-256', async()=>{
  const {createHash}=await import('node:crypto');
  const {hashPolicy}=await import('./enrollment-core.mjs');
  const sample=JSON.stringify({version:1,scope:{label:'Ω policy',amountMist:'1000000'}});
  assert.equal(hashPolicy(sample),createHash('sha256').update('OmegaVault enrollment v1\n').update(sample).digest('hex'));
});

test('explicit Sui localnet loopback host binds its exact origin without relaxing shared HTTPS policy',async()=>{
  const origin='http://127.0.0.1:4173';
  const session=createLocalSuiEnrollment({...spec,origin});
  assert(session.message(spec.owner).split('\n').includes(origin));
  for(const key of [owner,a,b])await approveEnrollmentProof(selection(key),session);
  assert(session.status().allKeysVerified);
  for(const bad of ['http://example.org:4173','http://localhost:4173','http://127.0.0.1:4173/path','http://127.0.0.1:65536'])
    assert.throws(()=>createLocalSuiEnrollment({...spec,origin:bad}));
  const {requestProofCore}=await import('./enrollment-core.mjs');
  assert.throws(()=>requestProofCore({origin,chain:'sui',network:'localnet',canonical:spec.owner,policyHash:'a'.repeat(64)},()=>true));
});

test('disposed proof request cannot commit even if wallet keeps reporting the same account',async()=>{
  const s=createLocalSuiEnrollment(spec);
  let active=true;
  const p=selection(owner,r=>{active=false;return r});
  await assert.rejects(approveEnrollmentProof(p,s,()=>active),/changed/);
  assert.equal(s.status().ownerVerified,false);
  active=true;
  await approveEnrollmentProof(selection(owner),s,()=>active);
  assert.equal(s.status().ownerVerified,true);
});

test('proof invalidation during async verifier does not consume the original challenge',async()=>{
  const {requestProofCore}=await import('./enrollment-core.mjs');
  let release,active=true,verifications=0;
  const challenge=requestProofCore({origin:'https://example.org',chain:'sui',network:'localnet',canonical:spec.owner,policyHash:'a'.repeat(64)},async()=>{
    if(++verifications===1)await new Promise(r=>{release=r});
    return true;
  });
  const pending=challenge.consume('test-signature',()=>active);
  active=false;release();
  assert.equal(await pending,false);
  active=true;
  assert.equal(await challenge.consume('test-signature',()=>active),true);
});
