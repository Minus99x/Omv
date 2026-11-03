/**
 * Stellar Bell / Protocol 30 (CAP-88) compatibility regression.
 * CAP-88 retains whole-second minSeqAge and time bounds even though
 * adjacent ledgers may close within the same second.
 * These are injected, read-only Horizon fixtures, not live chain proofs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import { createStellarTestnetHorizonHttpTransport } from '../src/chains/stellar/horizon-http-transport.js';

const account = Keypair.fromRawEd25519Seed(Uint8Array.from({length:32},()=>1)).publicKey();
const originTime = Date.parse('2026-11-03T16:59:59.000Z');
const sequenceTime = String(Math.floor(originTime / 1000));
const ledgerTime = offset => new Date(originTime + offset).toISOString();
const j = data => ({ok:true,status:200,json:async()=>structuredClone(data)});

function routePolls(offsets,{sameLedger=false,sameHash=false}={}) {
  const fetches=[];
  const fetchImpl=async url=>{
    fetches.push(url);
    const iteration=Math.floor((fetches.length-1)/2);
    if (url==='https://horizon-testnet.stellar.org/accounts/'+account) {
      return j({account_id:account,sequence:'1001',sequence_time:sequenceTime,sequence_ledger:599});
    }
    assert.equal(url,'https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1');
    assert.ok(iteration < offsets.length,'Unexpected extra Horizon polling');
    return j({_embedded:{records:[{
      sequence:sameLedger?600:600+iteration,
      closed_at:ledgerTime(offsets[iteration]),
      hash:(sameHash?1:iteration+1).toString(16).padStart(64,'0')
    }]}});
  };
  return {fetches,fetchImpl};
}

const waitArgs={
  sourceAccount:account,
  minAccountSequenceAge:'1',
  currentSequence:'1001',
  recoverySequence:'5000'
};

test('Protocol 30 consecutive ledgers within a second do NOT satisfy one-second inactivity', async()=>{
  const {fetches,fetchImpl}=routePolls([0,250,900]);
  let sleeps=0;
  const transport=createStellarTestnetHorizonHttpTransport({
    fetchImpl,maxEligibilityAttempts:3,pollIntervalMs:0,
    sleep:async()=>{sleeps++;}
  });
  await assert.rejects(transport.waitUntilEligible(waitArgs),/not established after 3 Horizon observations/);
  assert.equal(fetches.length,6);
  assert.equal(sleeps,2);
});

test('Protocol 30 minSeqAge becomes eligible only at next whole-second boundary', async()=>{
  const {fetches,fetchImpl}=routePolls([250,950,1000]);
  const transport=createStellarTestnetHorizonHttpTransport({
    fetchImpl,maxEligibilityAttempts:3,pollIntervalMs:0,sleep:async()=>{}
  });
  const result=await transport.waitUntilEligible(waitArgs);
  assert.equal(result.eligible,true);
  assert.equal(result.latestLedger,'602');
  assert.equal(result.sequenceTime,sequenceTime);
  assert.equal(result.observedAt,ledgerTime(1000));
  assert.equal(fetches.length,6);
});

test('Protocol 30 transport does not accept a W-contract strkey as a classic account', async()=>{
  let fetches=0;
  const transport=createStellarTestnetHorizonHttpTransport({
    fetchImpl:async()=>{fetches++;throw new Error('No network allowed');}
  });
  await assert.rejects(transport.loadAccount('W'.repeat(56)),/valid Stellar G-address/);
  assert.equal(fetches,0);
});

test('Protocol 30 same ledger hash and height with substituted millisecond close time fails closed', async()=>{
  const {fetches,fetchImpl}=routePolls([0,250],{sameLedger:true,sameHash:true});
  const transport=createStellarTestnetHorizonHttpTransport({
    fetchImpl,maxEligibilityAttempts:2,pollIntervalMs:0,sleep:async()=>{}
  });
  await assert.rejects(transport.waitUntilEligible(waitArgs),/latest-ledger observations regressed or conflicted/);
  assert.equal(fetches.length,4);
});
