import test from 'node:test';
import assert from 'node:assert/strict';
import {bcs} from '@mysten/sui/bcs';
import {normalizeSuiAddress} from '@mysten/sui/utils';
import {readVaultStatus,vaultLayout} from './vault-state.mjs';
const addr=n=>normalizeSuiAddress('0x'+n);
const packageId=addr('a'),id=addr('b'),owner=addr('c'),guardian=addr('d'),destination=addr('e'),coin=addr('f');
const state={id,funds:{id:coin,balance:'100'},owner,destination,guardians:[guardian,addr('12'),addr('13')],threshold:'2',delay_ms:'50',eligible_ms:'100',round:'2',approvals:[guardian,addr('12')]};
const clock=bcs.struct('Clock',{id:bcs.Address,timestamp_ms:bcs.u64()});
function client(time,{wrongClock=false,wrongChain=false,approvals=state.approvals}={}){
  return {network:'localnet',getChainIdentifier:async()=>({chainIdentifier:wrongChain?'other':'expected'}),async getObject({objectId}){
    return objectId===id?{object:{owner:{$kind:'Shared'},type:packageId+'::omega_policy::Vault<0x2::sui::SUI>',content:vaultLayout.serialize({...state,approvals}).toBytes()}}:
      {object:{owner:{$kind:'Shared'},type:'0x2::clock::Clock',content:clock.serialize({id:wrongClock?addr('7'):addr('6'),timestamp_ms:String(time)}).toBytes()}};
  }};
}
test('status uses exact native clock and independent quorum; observer cannot be misreported as guardian',async()=>{
  const early=await readVaultStatus(client(99),packageId,id,owner,'expected');
  assert(early.quorum&&!early.eligible&&!early.recoverable);assert.equal(early.role,'Owner');
  const good=await readVaultStatus(client(100),packageId,id,guardian,'expected');
  assert(good.recoverable&&good.approved);assert.equal(good.role,'Guardian');
  const notEnough=await readVaultStatus(client(101,{approvals:[guardian]}),packageId,id,destination,'expected');
  assert(notEnough.eligible&&!notEnough.quorum&&!notEnough.recoverable);assert.equal(notEnough.role,'Observer');
  await assert.rejects(readVaultStatus(client(100,{wrongClock:true}),packageId,id,owner,'expected'),/mismatch/);
  await assert.rejects(readVaultStatus(client(100,{wrongChain:true}),packageId,id,owner,'expected'),/ledger/);
});
