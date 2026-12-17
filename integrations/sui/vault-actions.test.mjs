import test from 'node:test';
import assert from 'node:assert/strict';
import {vaultAction} from './vault-actions.mjs';
const [pkg, owner, vault, a, b, destination] = Array.from({length:6},(_,i)=>'0x'+String(i+1).repeat(64));
const policy = {kind:'enroll', destination, guardians:[a,b], threshold:2n, delayMs:1000n, amountMist:1n};
test('Move actions match entry signatures and bind wallet',()=>{
  for (const [kind, count] of Object.entries({enroll:6,approve:3,recover:3,cancel:1,heartbeat:2})) {
    const tx = vaultAction(pkg,owner,kind==='enroll'?policy:{kind,vault,round:0n}).getData();
    const call=tx.commands.at(-1).MoveCall;
    assert.equal(tx.sender,owner);
    assert.deepEqual([call.package, call.module, call.function, call.arguments.length],
      [pkg,'omega_policy',kind,count]);
  }
});
test('reject unsafe amounts, duplicate votes and destination overrides',()=>{
  for (const change of [{threshold:3n},{guardians:[a,a]},{guardians:[owner,b]},
    {amountMist:1.1},{delayMs:0n},{amountMist:2n**64n},{kind:'recover',vault,round:0n}])
    assert.throws(()=>vaultAction(pkg,owner,{...policy,...change}));
});
