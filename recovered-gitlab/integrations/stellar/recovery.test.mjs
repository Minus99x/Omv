import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Networks,TransactionBuilder} from '@stellar/stellar-sdk';
import {buildRecovery,buildEnrollment,buildCancel} from './recovery.mjs';
test('exact envelope and owner enrollment/cancellation',()=>{
 const [owner,rescue,g1,g2]=Array.from({length:4},()=>Keypair.random().publicKey());
 const p={owner,rescue,guardians:[g1,g2],sequence:'100',recoverySequence:'1000',inactivitySeconds:60,amount:'1',networkPassphrase:Networks.TESTNET};
 const r=buildRecovery(p);
 const tx=TransactionBuilder.fromXDR(r.xdr,Networks.TESTNET);
 assert.equal(tx.hash().toString('hex'),r.hash);
 assert.equal(tx.operations[0].destination,rescue);
 assert.equal(tx.sequence,'1000');
 assert.notEqual(buildRecovery({...p,amount:'2'}).hash,r.hash);
 assert.throws(()=>buildRecovery({...p,guardians:[g1,g1]}));
 assert.throws(()=>buildRecovery({...p,inactivitySeconds:0}));
 for(const [fn,weight] of [[buildEnrollment,1],[buildCancel,0]]) {
 const t=TransactionBuilder.fromXDR(fn({...p,hash:r.hash}),Networks.TESTNET);
 assert.equal(t.operations[0].signer.weight,weight);
 }
});
