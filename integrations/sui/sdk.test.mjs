import test from 'node:test';
import assert from 'node:assert/strict';
import { MultiSigPublicKey, Ed25519Keypair, Transaction } from './index.mjs';
test('upstream quorum and message verification', async()=>{
 const keys=Array.from({length:3},()=>new Ed25519Keypair());
 const pub=MultiSigPublicKey.fromPublicKeys({threshold:2,publicKeys:keys.map(k=>({publicKey:k.getPublicKey(),weight:1}))});
 const msg=new TextEncoder().encode('OmegaVault disposable test');
 const sigs=await Promise.all(keys.slice(0,2).map(k=>k.signPersonalMessage(msg)));
 const combined=pub.combinePartialSignatures(sigs.map(s=>s.signature));
 assert.equal(await pub.verifyPersonalMessage(msg,combined),true);
 const insufficient=pub.combinePartialSignatures([sigs[0].signature]);
 assert.equal(await pub.verifyPersonalMessage(msg,insufficient),false);
 const tx=new Transaction();tx.setSender(pub.toSuiAddress());
 assert.equal(typeof pub.toSuiAddress(),'string');
});
