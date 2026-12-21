// Independent native escrow boundary test, never a recovery implementation.
// Uses published XRPL empty-preimage fixture, not a secret or real asset.
import assert from 'node:assert/strict';
import {Wallet, hashes} from 'xrpl';
import {localXrpl} from './client.mjs';

const client=localXrpl();
await client.connect();
const account=w=>w.classicAddress;
const state=async w=>(await client.request({command:'account_info',account:account(w),ledger_index:'validated'})).result.account_data;
const balance=async w=>BigInt((await state(w)).Balance);
const ledger=async()=> (await client.request({command:'ledger',ledger_index:'validated'})).result;
const closeTime=async()=>Number((await ledger()).ledger.close_time);
const accept=async()=>client.request({command:'ledger_accept'});
const evidence={schema:'omegavault.xrpl-escrow-counterexample.v1',receipts:{},denials:{},canonicalRecovery:false};
try {
  const info=(await client.request({command:'server_info'})).result.info;
  assert.equal(info.build_version,'3.1.3');
  assert.equal(info.network_id??0,0);
  assert.equal(info.peers,0);
  await accept();
  const genesis=Wallet.fromSeed('snoPBrXtMeMyMHUVTgbuqAfg1SUTb'); // official public standalone genesis only
  assert((await balance(genesis))>90000000000000000n);
  evidence.buildVersion=info.build_version;
  const owner=Wallet.generate(), rescue=Wallet.generate(), outsider=Wallet.generate();
  const guardians=Array.from({length:3},()=>Wallet.generate());
  assert.equal(new Set([owner,rescue,outsider,...guardians].map(account)).size,6);
  evidence.scope={owner:account(owner),destination:account(rescue),outsider:account(outsider),guardians:guardians.map(account),threshold:2};

  async function submit(label,w,fields,expected=['tesSUCCESS']) {
    const tx=await client.autofill({Account:account(w),...fields});
    const blob=w.sign(tx).tx_blob;
    const hash=hashes.hashSignedTx(blob);
    const result=(await client.request({command:'submit',tx_blob:blob})).result;
    const code=result.engine_result;
    assert(expected.includes(code),label+': '+code+' '+result.engine_result_message);
    const entry={hash,code,account:account(w),sequence:tx.Sequence};
    // tec outcomes consume fees and a sequence; prove their ledger result too.
    if(code==='tesSUCCESS'||code.startsWith('tec')){
      await accept();
      const confirmed=(await client.request({command:'tx',transaction:hash})).result;
      assert.equal(confirmed.validated,true);
      assert.equal(confirmed.meta.TransactionResult,code);
      const l=(await client.request({command:'ledger',ledger_index:confirmed.ledger_index})).result;
      assert.equal(l.validated,true);
      Object.assign(entry,{ledgerIndex:confirmed.ledger_index,ledgerHash:l.ledger_hash??l.ledger.ledger_hash,closeTime:l.ledger.close_time});
    }
    (code==='tesSUCCESS'?evidence.receipts:evidence.denials)[label]=entry;
    return {tx,blob,hash,code};
  }
  for (const [label,w] of [['owner',owner],['rescue',rescue],['outsider',outsider]]) {
    await submit('fund_'+label,genesis,{TransactionType:'Payment',Destination:account(w),Amount:'100000000'});
  }
  await submit('ownerGuardianEnrollment',owner,{TransactionType:'SignerListSet',SignerQuorum:2,SignerEntries:guardians.map(w=>({SignerEntry:{Account:account(w),SignerWeight:1}}))});
  const signerLists=(await client.request({command:'account_objects',account:account(owner),type:'signer_list',ledger_index:'validated'})).result.account_objects;
  assert.equal(signerLists.length,1);
  assert.equal(signerLists[0].SignerQuorum,2);
  assert.equal(signerLists[0].SignerEntries.length,3);
  assert(!signerLists[0].SignerEntries.some(s=>s.SignerEntry.Account===account(outsider)));

  // Exact public PREIMAGE-SHA-256 example from XRP Ledger EscrowCreate /
  // EscrowFinish references; the empty preimage is intentionally public.
  const Condition='A0258020E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855810100';
  const Fulfillment='A0028000';
  const amount='1000000';
  const finishAfter=(await closeTime())+60;
  const cancelAfter=finishAfter+100;
  const created=await submit('ownerEscrow',owner,{TransactionType:'EscrowCreate',Destination:account(rescue),Amount:amount,FinishAfter:finishAfter,CancelAfter:cancelAfter,Condition});
  const seq=created.tx.Sequence;
  const escrows=async()=> (await client.request({command:'account_objects',account:account(owner),type:'escrow',ledger_index:'validated'})).result.account_objects;
  const objects=await escrows();
  assert.equal(objects.length,1);
  const original=objects[0];
  assert.equal(original.Destination,account(rescue));assert.equal(original.Amount,amount);
  assert.equal(original.FinishAfter,finishAfter);assert.equal(original.CancelAfter,cancelAfter);
  const finish={TransactionType:'EscrowFinish',Owner:account(owner),OfferSequence:seq,Condition,Fulfillment,Fee:'1000'};
  const cancel={TransactionType:'EscrowCancel',Owner:account(owner),OfferSequence:seq};
  assert((await closeTime())<finishAfter);
  await submit('earlyFinish',outsider,finish,['tecNO_PERMISSION']);
  await submit('ownerEarlyCancel',owner,cancel,['tecNO_PERMISSION']);
  await submit('ownerActivity',owner,{TransactionType:'AccountSet',Domain:'6F6D6567617661756C74'});
  const after=(await escrows())[0];
  assert.equal(after.index,original.index);
  assert.equal(after.FinishAfter,original.FinishAfter);
  assert.equal(after.CancelAfter,original.CancelAfter);
  assert.equal(after.Destination,original.Destination);
  const activityTime=await closeTime();
  assert(activityTime<finishAfter,'owner activity occurred too late');
  evidence.immutableTiming={finishAfter,cancelAfter,activityTime,unchanged:true};
  async function reach(time) {
    for(let i=0;i<300;i++){
      if((await closeTime())>=time)return;
      await accept();
    }
    throw Error('Standalone ledger did not progress to requested close time');
  }
  await reach(finishAfter+1);
  assert((await closeTime())<cancelAfter);
  await submit('wrongFulfillment',outsider,{...finish,Fulfillment:'A003800100'},['tecCRYPTOCONDITION_ERROR']);
  await submit('missingFulfillment',outsider,{TransactionType:'EscrowFinish',Owner:account(owner),OfferSequence:seq},['tecCRYPTOCONDITION_ERROR']);
  const before=await balance(rescue);
  const attackerBefore=await balance(outsider);
  const completed=await submit('outsiderFinishWithoutGuardianQuorum',outsider,finish);
  assert.equal((await balance(rescue))-before,BigInt(amount));
  assert.equal(attackerBefore-(await balance(outsider)),1000n);
  assert.equal((await escrows()).length,0);
  const replay=(await client.request({command:'submit',tx_blob:completed.blob})).result.engine_result;
  assert(['tefALREADY','tefPAST_SEQ'].includes(replay),replay);
  evidence.denials.signedReplay={hash:completed.hash,code:replay};
  evidence.receivedDrops=amount;
  evidence.quorumEnforced=false;
  evidence.ownerHeartbeatResetsEscrow=false;
  evidence.ownerImmediateCancellation=false;

  // Separately demonstrate expiry-only cancellation by a non-owner.
  const expiry=(await closeTime())+40;
  const e2=await submit('secondConditionalEscrow',owner,{TransactionType:'EscrowCreate',Destination:account(rescue),Amount:amount,CancelAfter:expiry,Condition});
  await reach(expiry+1);
  const ownerBefore=await balance(owner);
  await submit('outsiderCancelAfterExpiry',outsider,{TransactionType:'EscrowCancel',Owner:account(owner),OfferSequence:e2.tx.Sequence});
  assert.equal((await balance(owner))-ownerBefore,BigInt(amount));
  assert.equal((await escrows()).length,0);
  evidence.expiredReturnDrops=amount;
  evidence.outsiderExpiryCancellation=true;
  evidence.peerCount=(await client.request({command:'server_info'})).result.info.peers;
  assert.equal(evidence.peerCount,0);
  console.log('OMEGAVAULT_XRPL_ESCROW '+JSON.stringify(evidence));
} finally { await client.disconnect(); }
