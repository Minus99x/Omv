import test from 'node:test';
import assert from 'node:assert/strict';
import {Wallet} from 'ethers';
import {prepareEnrollment} from './policy-session.mjs';
const [owner,a,b,target]=Array.from({length:4},()=>Wallet.createRandom());
const spec={origin:'https://example.org',chain:'ethereum',network:'localnet',owner:owner.address,
  destination:target.address,guardians:[a.address,b.address],threshold:1,delayMs:30000n};
test('canonical policy binds keys to destination, threshold, delay and network',async()=>{
  const s=prepareEnrollment(spec);
  assert.equal(s.policyHash,prepareEnrollment({...spec,guardians:[...spec.guardians].reverse()}).policyHash);
  for (const change of [{threshold:2},{delayMs:1n},{network:'other'},{destination:a.address}])
    assert.notEqual(s.policyHash,prepareEnrollment({...spec,...change}).policyHash);
  assert.throws(()=>prepareEnrollment({...spec,guardians:[a.address,a.address.toLowerCase()]}));
  assert.throws(()=>prepareEnrollment({...spec,guardians:[owner.address]}));
  assert.equal(await s.submit(a.address,await b.signMessage(s.message(a.address))),false);
  for(const wallet of [owner,a,b]){
    const signature=await wallet.signMessage(s.message(wallet.address));
    assert.equal(await s.submit(wallet.address,signature),true);
    assert.equal(await s.submit(wallet.address,signature),false);
  }
  assert.equal(s.status().allKeysVerified,true);
  s.cancel();
  assert.equal(s.status().allKeysVerified,false);
});
test('cancel invalidates in-flight verification',async()=>{
  const s=prepareEnrollment(spec);
  const pending=s.submit(owner.address,await owner.signMessage(s.message(owner.address)));
  s.cancel();
  assert.equal(await pending,false);
  assert.equal(s.status().ownerVerified,false);
});

test('review binds visible roles, participants and fixed destination before signing',async()=>{
  const session=prepareEnrollment(spec);
  const ownerText=session.message(owner.address);
  const guardianText=session.message(a.address);
  assert.match(ownerText,/Signing role owner/);
  assert.match(guardianText,/Signing role guardian/);
  for(const text of [ownerText,guardianText]){
    assert(text.includes(JSON.stringify(session.policy)));
    assert(text.includes(session.policyHash));
  }
  const changed=guardianText.replace(spec.destination,owner.address);
  assert.notEqual(changed,guardianText);
  assert.equal(await session.submit(a.address,await a.signMessage(changed)),false);
  assert.equal(await session.submit(a.address,await a.signMessage(guardianText)),true);
});
test('Ethereum readiness cannot be replayed or reused on another network',async()=>{
  const session=prepareEnrollment(spec);
  for(const wallet of [owner,a,b]){
    assert(await session.submit(wallet.address,await wallet.signMessage(session.message(wallet.address))));
  }
  const expected={...spec,policyHash:session.policyHash};
  assert.throws(()=>session.takeForReview({...expected,network:'other'}));
  assert.throws(()=>session.takeForReview({...expected,chain:'xdc'}));
  assert.equal(session.takeForReview(expected),session.policy);
  assert.throws(()=>session.takeForReview(expected));
});
