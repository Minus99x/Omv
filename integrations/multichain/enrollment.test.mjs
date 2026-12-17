import test from 'node:test';
import assert from 'node:assert/strict';
import {Wallet} from 'ethers';
import {Keypair} from '@stellar/stellar-sdk';
import {generateKeyPair,getAddressFromPublicKey,signBytes} from '@solana/kit';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {requestProof} from './enrollment.mjs';
const eth=Wallet.createRandom(), stellar=Keypair.random(), sui=new Ed25519Keypair(), sol=await generateKeyPair();
const fields={origin:'https://example.org',network:'offline',policyHash:'ab'.repeat(32)};
for (const [chain,address,sign] of [
  ['ethereum',eth.address,m=>eth.signMessage(m)],
  ['stellar',stellar.publicKey(),m=>stellar.sign(Buffer.from(m))],
  ['solana',await getAddressFromPublicKey(sol.publicKey),m=>signBytes(sol.privateKey,Buffer.from(m))],
  ['sui',sui.toSuiAddress(),async m=>(await sui.signPersonalMessage(Buffer.from(m))).signature]
]) test(chain+' binds the policy and consumes a valid proof once',async()=>{
  const spec={...fields,chain,address};
  const proof=requestProof(spec);
  const altered=await sign(proof.message.replace(fields.policyHash,'cd'.repeat(32)));
  assert.equal(await proof.consume(altered),false);
  const sig=await sign(proof.message);
  assert.equal(await requestProof(spec).consume(sig),false);
  const results=await Promise.all([proof.consume(sig),proof.consume(sig)]);
  assert.equal(results.filter(Boolean).length,1);
});
test('expired Ethereum challenge cannot be consumed',async t=>{
  t.mock.timers.enable({apis:['Date'],now:100});
  const p=requestProof({...fields,chain:'ethereum',address:eth.address});
  const sig=await eth.signMessage(p.message);
  t.mock.timers.tick(300000);
  assert.equal(await p.consume(sig),false);
});
