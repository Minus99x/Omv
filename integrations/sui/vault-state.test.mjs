import test from 'node:test';
import assert from 'node:assert/strict';
import {SUI_TYPE} from './coin-type.mjs';
import {vaultLayout,readVault} from './vault-state.mjs';
const [pkg,id,a,b]=[1,2,3,4].map(n=>'0x'+String(n).repeat(64));
test('vault read binds package, shared ownership and ID without losing u64 precision',async()=>{
  const state={id,funds:{id:a,balance:'9007199254740993'},owner:a,destination:b,
    guardians:[b],threshold:'1',delay_ms:'1000',eligible_ms:'2000',round:'7',approvals:[b]};
  const object={type:pkg+'::omega_policy::Vault<0x2::sui::SUI>',owner:{$kind:'Shared'},
    content:vaultLayout.serialize(state).toBytes(),version:'4',digest:'test'};
  const client={getObject:async()=>({object})};
  assert.deepEqual(await readVault(client,pkg,id),{...state,coinType:SUI_TYPE,version:'4',digest:'test'});
  await assert.rejects(readVault(client,a,id),/Unexpected/);
  await assert.rejects(readVault(client,pkg,a),/mismatch/);
  object.owner.$kind='AddressOwner';
  await assert.rejects(readVault(client,pkg,id),/Unexpected/);
});
