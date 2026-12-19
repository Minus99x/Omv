import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {prepareEnrollment} from './policy-session.mjs';
import {prepareSuiEnrollment} from './sui-enrollment.mjs';
test('Sui enrollment consumes exact verified participant set once',async()=>{
  const [owner,a,b,target]=Array.from({length:4},()=>new Ed25519Keypair());
  const session=prepareEnrollment({chain:'sui',network:'localnet',origin:'https://example.org',
    owner:owner.toSuiAddress(),guardians:[a.toSuiAddress(),b.toSuiAddress()],
    destination:target.toSuiAddress(),threshold:2,delayMs:60000n});
  const args={account:owner.toSuiAddress(),policyHash:session.policyHash,
    packageId:'0x'+'3'.repeat(64),amountMist:10000n};
  for(const signer of [owner,b,a]){
    assert.throws(()=>prepareSuiEnrollment(session,args));
    const address=signer.toSuiAddress();
    const {signature}=await signer.signPersonalMessage(Buffer.from(session.message(address)));
    assert(await session.submit(address,signature));
  }
  assert.throws(()=>prepareSuiEnrollment(session,{...args,account:a.toSuiAddress()}));
  assert.throws(()=>prepareSuiEnrollment(session,{...args,policyHash:'0'.repeat(64)}));
  const tx=prepareSuiEnrollment(session,args).getData();
  assert.equal(tx.sender,args.account);
  assert.equal(tx.commands.at(-1).MoveCall.function,'enroll');
  assert.throws(()=>prepareSuiEnrollment(session,args));
});
