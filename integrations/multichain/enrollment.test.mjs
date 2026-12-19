import test from 'node:test';
import assert from 'node:assert/strict';
import {Wallet} from 'ethers';
import {Keypair} from '@stellar/stellar-sdk';
import {generateKeyPair,getAddressFromPublicKey,signBytes} from '@solana/kit';
import {Ed25519Keypair} from '@mysten/sui/keypairs/ed25519';
import {createHash} from 'node:crypto';
import {checkDestinations} from './destinations.mjs';
import {requestProof} from './enrollment.mjs';
const eth=Wallet.createRandom(), stellar=Keypair.random(), sui=new Ed25519Keypair(), sol=await generateKeyPair();
import {Wallet as XrplWallet} from 'xrpl';
import {sign as xrSign} from 'ripple-keypairs';
import {TronWeb,utils as tron} from 'tronweb';
const xr=XrplWallet.generate();
const tronKey=Wallet.createRandom().privateKey.slice(2);
const fields={origin:'https://example.org',network:'offline',policyHash:'ab'.repeat(32)};
for (const [chain,address,sign] of [
  ['xrpl',xr.classicAddress,m=>({publicKey:xr.publicKey,signature:xrSign(Buffer.from(m).toString('hex'),xr.privateKey)})],
  ['tron',TronWeb.address.fromPrivateKey(tronKey),m=>tron.message.signMessage(m,tronKey)],
  ['xdc','xdc'+eth.address.slice(2),m=>eth.signMessage(m)],
  ['ethereum',eth.address,m=>eth.signMessage(m)],
  ['stellar',stellar.publicKey(),m=>stellar.sign(Buffer.from(m))],
  ['solana',await getAddressFromPublicKey(sol.publicKey),m=>signBytes(sol.privateKey,Buffer.from(m))],
  ['sui',sui.toSuiAddress(),async m=>(await sui.signPersonalMessage(Buffer.from(m))).signature]
]) test(chain+' binds the policy and consumes a valid proof once',async()=>{
  const spec={...fields,chain,address};
  const [{canonical}]=checkDestinations([{chain,address}]);
  const policy={version:1,chain,network:fields.network,owner:canonical,guardians:[],delayMs:'5000'};
  const policyHash=createHash('sha256').update('OmegaVault enrollment v1\n').update(JSON.stringify(policy)).digest('hex');
  const reviewed=requestProof({...spec,policy,policyHash});
  assert.throws(()=>requestProof({...spec,policy:{...policy,delayMs:'1'},policyHash}),/digest mismatch/);
  assert.equal(await reviewed.consume(await sign(reviewed.message.replace('5000','1000'))),false);
  assert.equal(await reviewed.consume(await sign(reviewed.message)),true);
  const proof=requestProof(spec);
  const altered=await sign(proof.message.replace(fields.policyHash,'cd'.repeat(32)));
  assert.equal(await proof.consume(altered),false);
  const sig=await sign(proof.message);
  assert.equal(await requestProof(spec).consume(sig),false);
  const results=await Promise.all([proof.consume(sig),proof.consume(sig)]);
  assert.equal(results.filter(Boolean).length,1);
});
test('expired Ethereum challenge cannot be consumed',async t=>{
  t.mock.timers.enable({apis:['Date'],now:100});
  const p=requestProof({...fields,chain:'ethereum',address:eth.address});
  const sig=await eth.signMessage(p.message);
  t.mock.timers.tick(300000);
  assert.equal(await p.consume(sig),false);
});
