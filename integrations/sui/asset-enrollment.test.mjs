import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {toBase58} from '@mysten/sui/utils';
import {coinType,coinObjectType,vaultCoinType,SUI_TYPE} from './coin-type.mjs';
import {coinLayout,readOwnedAssetCoin} from './vault-state.mjs';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {prepareSuiAssetEnrollment,prepareSuiEnrollment} from './sui-enrollment-transaction.mjs';
import {reviewEnrollmentChallenge} from './enrollment-exchange.mjs';
const [owner,g,dest]=Array.from({length:3},()=>new Ed25519Keypair());
const address=key=>key.toSuiAddress(),id='0x'+'b'.repeat(64),pkg='0x'+'a'.repeat(64),type=coinType('0x42::asset::TOKEN');
const digest=toBase58(new Uint8Array(32).fill(7)),amount=9007199254740993n;
const spec={origin:'https://example.org',chainIdentifier:'genesis',packageId:pkg,owner:address(owner),destination:address(dest),guardians:[address(g)],threshold:1,delayMs:1000n,coinType:type,coinId:id,amountBaseUnits:amount};
function fixture(){
  const object={type:coinObjectType(type),owner:{$kind:'AddressOwner',AddressOwner:address(owner)},version:'5',digest,content:coinLayout.serialize({id,balance:amount}).toBytes()};
  const client={network:'localnet',getChainIdentifier:async()=>({chainIdentifier:'genesis'}),getObject:async()=>({object})};
  return {object,client};
}
test('typed enrollment binds coin object and amount to proof and exact native transaction ref',async()=>{
  const s=createLocalSuiEnrollment(spec),{client}=fixture();
  for(const patch of [{coinId:pkg},{coinType:'0x43::asset::TOKEN'},{amountBaseUnits:amount+1n}])
    assert.notEqual(createLocalSuiEnrollment({...spec,...patch}).policyHash,s.policyHash);
  assert.throws(()=>createLocalSuiEnrollment({...spec,amountMist:1n}));
  assert.throws(()=>createLocalSuiEnrollment({...spec,coinType:SUI_TYPE}));
  for(const key of [owner,g]){
    const message=s.message(address(key));
    const reviewed=reviewEnrollmentChallenge(message,{origin:spec.origin,packageId:pkg,chainIdentifier:'genesis',account:address(key)});
    assert.equal(reviewed.policy.scope.amountBaseUnits,String(amount));
    const signed=await key.signPersonalMessage(new TextEncoder().encode(message));
    assert.equal(await s.submit(address(key),signed.signature),true);
  }
  const args={account:spec.owner,policyHash:s.policyHash,packageId:pkg,chainIdentifier:'genesis',coinType:type,coinId:id,amountBaseUnits:amount,client};
  assert.throws(()=>prepareSuiEnrollment(s,{...args,amountMist:amount}),/scope mismatch/);
  await assert.rejects(prepareSuiAssetEnrollment(s,{...args,coinId:pkg}),/scope mismatch/);
  const tx=(await prepareSuiAssetEnrollment(s,args)).getData();
  assert.deepEqual(tx.commands.at(-1).MoveCall.typeArguments,[type]);
  assert.deepEqual(tx.inputs[0].Object.ImmOrOwnedObject,{objectId:id,version:'5',digest});
  await assert.rejects(prepareSuiAssetEnrollment(s,args),/incomplete proofs/);
});
test('native owned coin read rejects substituted quantity, owner, ID, asset, and genesis',async()=>{
  const f=fixture(),args={chainIdentifier:'genesis',owner:address(owner),id,type,amount};
  assert.deepEqual(await readOwnedAssetCoin(f.client,args),{objectId:id,version:'5',digest});
  for(const patch of [{amount:amount+1n},{owner:address(g)},{id:pkg},{type:SUI_TYPE},{chainIdentifier:'other'}])
    await assert.rejects(readOwnedAssetCoin(f.client,{...args,...patch}));
  assert.equal(vaultCoinType(pkg,pkg+'::omega_policy::Vault<'+type+'>'),type);
  assert.throws(()=>vaultCoinType(pkg,pkg+'::omega_policy::Vault<vector<u8>>'));
});
