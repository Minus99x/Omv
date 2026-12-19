import test from 'node:test';
import assert from 'node:assert/strict';
import {Transaction} from '@mysten/sui/transactions';
import {normalizeSuiAddress,toBase64,toBase58} from '@mysten/sui/utils';
import {immutablePublication,verifyImmutableDeployment} from './immutable-deployment.mjs';

const address=normalizeSuiAddress('0x20'),pkg=normalizeSuiAddress('0x30');
const bytes=Uint8Array.of(1,2,3,4),chainIdentifier='disposable-genesis';
const module=immutablePublication(bytes);
async function fixture(transaction,mutate=()=>{}){
  transaction.setSender(address);transaction.setGasOwner(address);
  transaction.setGasPrice(1000);transaction.setGasBudget(10000000);
  transaction.setGasPayment([{objectId:normalizeSuiAddress('0x40'),version:'1',digest:toBase58(new Uint8Array(32).fill(1))}]);
  const bcs=await transaction.build(),digest=await transaction.getDigest();
  const receipt={digest,bcs,status:{success:true},effects:{transactionDigest:digest,status:{success:true},
    changedObjects:[{outputState:'PackageWrite',objectId:pkg}]}};
  mutate(receipt);
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier}),
    getTransaction:async()=>({$kind:'Transaction',Transaction:receipt})};
  return {client,scope:{chainIdentifier,packageId:pkg,publishDigest:digest,moduleSha256:module.moduleSha256}};
}
test('SDK BCS publication review binds module, capability destruction and exact package receipt',async()=>{
  const {client,scope}=await fixture(module.transaction);
  assert.equal((await verifyImmutableDeployment(client,scope)).immutable,true);
  await assert.rejects(verifyImmutableDeployment(client,{...scope,moduleSha256:'0'.repeat(64)}),/atomic immutable/);
  await assert.rejects(verifyImmutableDeployment(client,{...scope,packageId:address}),/package mismatch/);
  await assert.rejects(verifyImmutableDeployment(client,{...scope,chainIdentifier:'wrong'}),/Unexpected ledger/);
  const wrong=await fixture(immutablePublication(bytes).transaction,r=>r.effects.status.success=false);
  await assert.rejects(verifyImmutableDeployment(wrong.client,wrong.scope),/not confirmed/);
});
test('SDK BCS mutable and extra-command publication receipts fail closed',async()=>{
  const tx=new Transaction(),[cap]=tx.publish({modules:[toBase64(bytes)],dependencies:['0x1','0x2']});
  tx.transferObjects([cap],address);
  const mutable=await fixture(tx);
  await assert.rejects(verifyImmutableDeployment(mutable.client,mutable.scope),/atomic immutable/);
  // A separate, fully resolved input is enough to demonstrate rejection of
  // a different transaction shape without mocking an actual native execution.
  const different=new Transaction(),[cap2]=different.publish({modules:[toBase64(bytes)],dependencies:['0x1','0x2']});
  different.moveCall({target:'0x2::package::make_immutable',arguments:[cap2]});
  different.transferObjects([different.gas],address);
  const added=await fixture(different);
  await assert.rejects(verifyImmutableDeployment(added.client,added.scope),/atomic immutable/);
});
