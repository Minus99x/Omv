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

import {readHistoricalClosure} from './recovery-receipt.mjs';
import {vaultLayout} from './vault-state.mjs';
const [pkg,vault,coin,owner,dest,guardian]=[1,2,3,4,5,6].map(n=>'0x'+String(n).repeat(64));
import {toBase58} from '@mysten/sui/utils';
const [txDigest,priorDigest,coinDigest]=[2,3,4].map(n=>toBase58(new Uint8Array(32).fill(n)));
function historyFixture(){
  const old={id:vault,funds:{id:coin,balance:'9007199254740993'},owner,destination:dest,
    guardians:[guardian],threshold:'1',delay_ms:'1',eligible_ms:'2',round:'1',approvals:[guardian]};
  const objects={
    [vault]:{objectId:vault,version:4n,digest:priorDigest,owner:{kind:3},objectType:pkg+'::omega_policy::Vault<0x2::sui::SUI>',
      contents:{value:vaultLayout.serialize(old).toBytes()}},
    [coin]:{objectId:coin,version:5n,digest:coinDigest,owner:{kind:1,address:dest},previousTransaction:txDigest,
      objectType:'0x2::coin::Coin<0x2::sui::SUI>',contents:{value:vaultLayout.serialize(old).toBytes().slice(32,72)}}
  };
  const effects={transactionDigest:txDigest,status:{success:true},changedObjects:[
    {objectId:vault,idOperation:'Deleted',inputState:'Exists',outputState:'DoesNotExist',inputOwner:{$kind:'Shared'},inputVersion:'4',inputDigest:priorDigest},
    {objectId:coin,outputState:'ObjectWrite',outputVersion:'5',outputDigest:coinDigest,outputOwner:{$kind:'AddressOwner',AddressOwner:dest}}]};
  const requests=[];
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier:'local'}),
    getTransaction:async()=>({$kind:'Transaction',Transaction:{digest:txDigest,status:{success:true},effects}}),
    ledgerService:{getObject:async req=>{requests.push(req);return {response:{object:objects[req.objectId]}}}}};
  return {client,objects,effects,requests};
}
test('historical receipt reads exact consumed and payout versions with no wallet or latest-state read',async()=>{
  const f=historyFixture();
  const receipt=await readHistoricalClosure(f.client,'local',pkg,vault,txDigest);
  assert.equal(receipt.enrolledMist,'9007199254740993');assert.equal(receipt.kind,'recover');assert.equal(receipt.recipient,dest);
  assert.deepEqual(f.requests.map(r=>[r.objectId,r.version]),[[vault,4n],[coin,5n]]);
  f.effects.changedObjects[1].outputOwner.AddressOwner=owner;f.objects[coin].owner.address=owner;
  assert.equal((await readHistoricalClosure(f.client,'local',pkg,vault,txDigest)).kind,'cancel');
});
test('historical lookup rejects wrong scope, unconfirmed deletion, divergent historical object and redirected payout',async()=>{
  const f=historyFixture(),read=()=>readHistoricalClosure(f.client,'local',pkg,vault,txDigest);
  await assert.rejects(readHistoricalClosure(f.client,'other',pkg,vault,txDigest),/Ledger mismatch/);
  await assert.rejects(readHistoricalClosure(f.client,'local',owner,vault,txDigest),/Unexpected vault type/);
  await assert.rejects(readHistoricalClosure(f.client,'local',pkg,owner,txDigest),/consumed vault/);
  f.objects[vault].version=9n;await assert.rejects(read(),/Historical object mismatch/);f.objects[vault].version=4n;
  f.effects.status.success=false;await assert.rejects(read(),/Unconfirmed/);f.effects.status.success=true;
  f.objects[coin].previousTransaction=priorDigest;await assert.rejects(read(),/Payout object mismatch/);f.objects[coin].previousTransaction=txDigest;
  f.effects.changedObjects[1].outputOwner.AddressOwner=guardian;await assert.rejects(read(),/payout mismatch/);
});
