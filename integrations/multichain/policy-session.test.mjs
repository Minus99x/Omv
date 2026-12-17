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
