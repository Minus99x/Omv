import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Address,Keypair,scValToNative} from '@stellar/stellar-sdk';
import {policyClient} from './client.mjs';
const [owner,g1,g2,rescue]=Array.from({length:4},()=>Keypair.random().publicKey());
const contract=Address.contract(Buffer.alloc(32,1)).toString();
const p=policyClient(contract);
const spec={destination:rescue,guardians:[g1,g2],threshold:2,delaySeconds:10n,principalStroops:1000000n};
const inspect=op=>{
 const iv=op.body.invokeHostFunctionOp.hostFunction.invokeContract;
 assert.equal(op.body.type,'invokeHostFunction');
 assert.equal(op.body.invokeHostFunctionOp.auth.length,0);
 return [iv.functionName.toString(),iv.args.map(scValToNative)];
};
test('official SDK serializes exact unsigned native policy calls',()=>{
 const [name,args]=inspect(p.enrollment(owner,spec));assert.equal(name,'enroll');
 assert.deepEqual(args,[owner,rescue,[g1,g2],2,10n,1000000n]);
 for(const [kind,actor] of [['heartbeat',owner],['approve',g1],['recover',g2],['cancel',owner]])assert.deepEqual(inspect(p.action(actor,{kind,round:1n})),[kind,[actor,1n]]);
 assert.deepEqual(inspect(p.state()),['state',[]]);
});
test('malformed scope, integer ranges and unsupported calls fail before signing',()=>{
 for(const opts of [{guardians:[g1,g1]},{destination:owner},{guardians:[owner,g1]},{threshold:3},{delaySeconds:0n},{principalStroops:2n**127n}])assert.throws(()=>p.enrollment(owner,{...spec,...opts}));
 assert.throws(()=>p.action(owner,{kind:'withdraw',round:0n}));
 assert.throws(()=>p.action(owner,{kind:'heartbeat',round:2n**64n}));
 assert.throws(()=>policyClient(owner));
});
