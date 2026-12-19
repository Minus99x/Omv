import test from 'node:test';
import assert from 'node:assert/strict';
import {listOwnedAssetCoins} from './owned-coins.mjs';
import {coinType,coinObjectType} from './coin-type.mjs';
import {toBase58} from '@mysten/sui/utils';
const owner='0x'+'11'.repeat(32),id='0x'+'22'.repeat(32),type=coinType('0x42::asset::TOKEN');
const row={objectId:id,type:coinObjectType(type),owner:{$kind:'AddressOwner',AddressOwner:owner},
 version:'5',digest:toBase58(new Uint8Array(32).fill(3)),balance:'713'};
const scope={chainIdentifier:'ledger',owner,type};
function fixture(objects=[row],chain='ledger',after=chain){
 let reads=0;
 return {network:'localnet',getChainIdentifier:async()=>({chainIdentifier:++reads===1?chain:after}),
 listCoins:async opts=>{assert.deepEqual(opts,{owner,coinType:type,limit:20});return {objects,hasNextPage:true};}};
}
test('native owned-coin discovery is bounded and exact, with zero balance excluded',async()=>{
 const result=await listOwnedAssetCoins(fixture([row,{...row,objectId:'0x'+'33'.repeat(32),balance:'0'}]),scope);
 assert.deepEqual(result,{coins:[{id,amount:'713',type}],more:true});
});
test('discovery rejects wrong ledger, owner, type, invalid amounts and duplicate IDs',async()=>{
 for(const rows of [[row,row],[{...row,owner:{$kind:'AddressOwner',AddressOwner:id}}],[{...row,type:'0x2::coin::Coin<0x2::sui::SUI>'}],
   [{...row,balance:'-1'}],[{...row,balance:'18446744073709551616'}],[{...row,digest:'bad'}],
   Array(21).fill(row)]) await assert.rejects(listOwnedAssetCoins(fixture(rows),scope));
 await assert.rejects(listOwnedAssetCoins(fixture([row],'wrong'),scope));
 await assert.rejects(listOwnedAssetCoins(fixture([row],'ledger','wrong'),scope));
});
