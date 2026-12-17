import assert from 'node:assert/strict';
import test from 'node:test';
import {readClosure} from './recovery-receipt.mjs';
const state={id:'v',destination:'d',owner:'a',funds:{id:'c',balance:'9007199254740993'}};
const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier:'local'}),
  getTransaction:async()=>({$kind:'Transaction',Transaction:{digest:'tx',status:{success:true},
    effects:{transactionDigest:'tx',status:{success:true},changedObjects:[
      {objectId:'v',idOperation:'Deleted'},{objectId:'c',outputOwner:{$kind:'AddressOwner',AddressOwner:'d'}}
    ]}}})};
test('closure binds reviewed digest, network, coin, recipient and consumed vault',async()=>{
  const read=(s=state,k='recover')=>readClosure(client,'local','tx',s,k);
  assert.equal((await read()).enrolledMist,state.funds.balance);
  for(const s of [{...state,id:'other'},{...state,destination:'other'},
    {...state,funds:{...state.funds,id:'other'}}]) await assert.rejects(read(s),/mismatch/);
  await assert.rejects(read(state,'cancel'),/mismatch/);
  await assert.rejects(readClosure(client,'other','tx',state,'recover'),/Unconfirmed/);
  await assert.rejects(readClosure(client,'local','other',state,'recover'),/Unconfirmed/);
});
