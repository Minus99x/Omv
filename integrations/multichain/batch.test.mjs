import test from 'node:test';
import assert from 'node:assert/strict';
import { Address } from '@emurgo/cardano-serialization-lib-nodejs';
import { StrKey } from '@stellar/stellar-sdk';
import { TronWeb } from 'tronweb';
import { encodeAccountID } from 'xrpl';
import { Wallet, id, AbiCoder } from 'ethers';
import { checkDestinations } from './destinations.mjs';
import { safeSignatureQuery } from './safe.mjs';

const samples = {
  bitcoin:'1BoatSLRHtKNngkdXEeobR76b53LETtpyT',
  ethereum:'0x'+'ab'.repeat(20),
  xdc:'xdc'+'ab'.repeat(20),
  tron:TronWeb.address.fromHex('41'+'ab'.repeat(20)),
  xrpl:encodeAccountID(Buffer.alloc(20, 3)),
  stellar:StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 5)),
  cardano:Address.from_bytes(Buffer.from('61'+'ab'.repeat(28),'hex')).to_bech32(),
  solana:'So11111111111111111111111111111111111111112',
  sui:'0x'+'ab'.repeat(32)
};
for (const [chain,address] of Object.entries(samples)) {
  test(chain+' accepts canonical format and rejects corrupted input', () => {
    const [bad,valid] = checkDestinations([{chain,address:address+'!'},{chain,address}]);
    assert.equal(bad.error,'invalid-format');
    assert.equal(valid.canonical?.toLowerCase(),address.toLowerCase());
  });
}
test('isolate malformed rows, unsupported networks and prefix confusion',()=>{
  const results=checkDestinations([null,{chain:'xdc',address:samples.ethereum},
    {chain:'ethereum',address:samples.xdc},{chain:'tron',address:samples.tron}]);
  assert.deepEqual(results.map(r=>r.error),['unsupported-chain','invalid-format','invalid-format',undefined]);
});
test('Safe and OpenZeppelin encode sorted ERC-1271 query and reject duplicate owners',()=>{
  const digest=id('disposable fixture');
  const parts=[Wallet.createRandom(),Wallet.createRandom()].map(w=>({
    owner:w.address,signature:w.signingKey.sign(digest).serialized
  })).sort((a,b)=>a.owner.toLowerCase().localeCompare(b.owner.toLowerCase()));
  const {data}=safeSignatureQuery(samples.ethereum,digest,[...parts].reverse());
  assert.equal(data.slice(0,10),'0x1626ba7e');
  const [hash,bytes]=AbiCoder.defaultAbiCoder().decode(['bytes32','bytes'],'0x'+data.slice(10));
  assert.equal(hash,digest);
  assert.equal(bytes,parts[0].signature+parts[1].signature.slice(2));
  assert.throws(()=>safeSignatureQuery(samples.ethereum,digest,[parts[0],parts[0]]),/distinct/);
});
