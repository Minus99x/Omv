// Phase A, actual Polkadot relay WASM, not Rococo; no recovery logic.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {ApiPromise,WsProvider} from '@polkadot/api';
import {Keyring} from '@polkadot/keyring';
import {cryptoWaitReady} from '@polkadot/util-crypto';
import {verifyPolkadotProof} from '../substrate-native.mjs';

await cryptoWaitReady();
const api = await ApiPromise.create({provider:new WsProvider('ws://127.0.0.1:9945'), noInitWarn:true});
const keyring = new Keyring({type:'sr25519',ss58Format:0});
const faucet=keyring.addFromUri('//Alice'); // official local preset only
const [owner,recipient,outsider]=Array.from({length:3},()=>keyring.addFromSeed(randomBytes(32)));
try {
  assert.equal((await api.rpc.system.chain()).toString(),'OmegaPolkadotLocal');
  assert.equal(api.runtimeVersion.specName.toString(),'polkadot');
  assert.equal(api.runtimeVersion.specVersion.toNumber(),2007002);
  const genesis=api.genesisHash.toHex();
  const peers=async()=> (await api.rpc.system.health()).peers.toNumber();
  assert.equal(await peers(),0);
  const challenge=new TextEncoder().encode(['OmegaVault Phase A ownership',genesis,randomBytes(32).toString('hex')].join('|'));
  const proof=owner.sign(challenge,{withType:true});
  assert.equal(await verifyPolkadotProof(owner.address,challenge,proof),true);
  assert.equal(await verifyPolkadotProof(outsider.address,challenge,proof),false);
  const modified=Uint8Array.from(challenge);modified[0]^=1;
  assert.equal(await verifyPolkadotProof(owner.address,modified,proof),false);
  const balance=async key=>(await api.query.system.account(key.address)).data.free.toBigInt();
  function reason(error){return error.message?.split('\n')[0]??String(error)}
  async function deny(signed,matcher,label){
    try{await api.rpc.author.submitExtrinsic(signed.toHex())}
    catch(error){const r=reason(error);assert.match(r,matcher,label);return r}
    assert.fail(label+' unexpectedly admitted');
  }
  async function submit(signed,label){
    const hash=signed.hash.toHex();
    const admitted=(await api.rpc.author.submitExtrinsic(signed.toHex())).toHex();
    assert.equal(admitted,hash);
    const start=(await api.rpc.chain.getHeader()).number.toNumber();
    let next=Math.max(1,start-1);
    // Read independent finalized canonical chain by height; require matching
    // extrinsic and its system event, never treat RPC admission as confirmation.
    for(let t=0;t<100;t++){
      const finalized=(await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber();
      while(next<=finalized){
        const blockHash=await api.rpc.chain.getBlockHash(next++);
        const block=await api.rpc.chain.getBlock(blockHash);
        const index=block.block.extrinsics.findIndex(ex=>ex.hash.toHex()===hash);
        if(index<0)continue;
        const events=(await api.query.system.events.at(blockHash)).filter(x=>x.phase.isApplyExtrinsic&&x.phase.asApplyExtrinsic.toNumber()===index).map(x=>x.event);
        const failure=events.find(e=>e.section==='system'&&e.method==='ExtrinsicFailed');
        if(failure){
          const error=failure.data[0];
          if(error.isModule){const meta=api.registry.findMetaError(error.asModule);assert.fail(label+' failed '+meta.section+'.'+meta.name)}
          assert.fail(label+' failed '+error.toString());
        }
        assert(events.some(e=>e.section==='system'&&e.method==='ExtrinsicSuccess'));
        return {hash,blockHash:blockHash.toHex(),height:block.block.header.number.toNumber(),events};
      }
      await sleep(1000);
    }
    assert.fail(label+' not finalized');
  }
  assert.equal(await balance(owner),0n);
  const fundAmount=1000000000000n;
  const funded=await submit(await api.tx.balances.transferKeepAlive(owner.address,fundAmount).signAsync(faucet,{nonce:-1}),'fund');
  assert.equal(await balance(owner),fundAmount);
  const nonce=await api.rpc.system.accountNextIndex(owner.address);
  const amount=100000000000n;
  const pre=await balance(recipient);
  const tx=()=>api.tx.balances.transferKeepAlive(recipient.address,amount);
  const wrongGenesis='0x'+'01'.repeat(32);
  const wrongChain=await deny(await tx().signAsync(owner,{nonce,genesisHash:wrongGenesis,blockHash:wrongGenesis,era:0}),/bad proof|bad signature|invalid transaction.*proof/i,'wrong genesis');
  const wrongSigner=await deny(await tx().signAsync(outsider,{nonce:0}),/payment|inability to pay|balance/i,'unfunded signer');
  assert.equal(await balance(recipient),pre);
  const signed=await tx().signAsync(owner,{nonce});
  const receipt=await submit(signed,'transfer');
  const event=receipt.events.find(e=>e.section==='balances'&&e.method==='Transfer');
  assert(event);
  assert.equal(event.data[0].toString(),owner.address);
  assert.equal(event.data[1].toString(),recipient.address);
  assert.equal(event.data[2].toBigInt(),amount);
  assert.equal(await balance(recipient)-pre,amount);
  const replay=await deny(signed,/stale|outdated|already imported|temporarily banned/i,'confirmed exact bytes replay');
  assert.equal((await api.rpc.system.accountNextIndex(owner.address)).toBigInt(),nonce.toBigInt()+1n);
  // An independently signed different payload with the consumed nonce must
  // fail transaction validation, not merely the pool's duplicate hash cache.
  const stale=await deny(await api.tx.balances.transferKeepAlive(recipient.address,amount+1n).signAsync(owner,{nonce}),/stale|outdated/i,'consumed nonce');
  assert.equal(await balance(recipient)-pre,amount);
  assert.equal(await peers(),0);
  console.log('OMEGAVAULT_PHASE_A_POLKADOT '+JSON.stringify({
    chain:'OmegaPolkadotLocal',runtime:api.runtimeVersion.specName.toString(),specVersion:api.runtimeVersion.specVersion.toNumber(),transactionVersion:api.runtimeVersion.transactionVersion.toNumber(),
    genesis,fundingHash:funded.hash,transactionHash:receipt.hash,blockHash:receipt.blockHash,blockNumber:receipt.height,finalizedHead:(await api.rpc.chain.getFinalizedHead()).toHex(),recipientPlanck:amount.toString(),
    ownerProof:true,wrongOwnerRejected:true,changedChallengeRejected:true,wrongGenesisRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,consumedNonceRejected:stale,peerCount:0
  }));
} finally {await api.disconnect()}
