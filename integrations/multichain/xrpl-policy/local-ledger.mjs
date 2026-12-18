import assert from 'node:assert/strict';
import {Wallet,multisign,hashes} from 'xrpl';
import {localXrpl,xrplRecoveryClient} from './client.mjs';
// Reconciled from the reviewed XRPL candidate, adding independent receipts,
// explicit reduced-semantics demonstration and shared SDK.
const client=localXrpl();await client.connect();
try {
 const info=(await client.request({command:'server_info'})).result.info;
 assert.equal(info.network_id??0,0);assert.equal(info.peers,0);
 await client.request({command:'ledger_accept'});
 const genesis=Wallet.fromSeed('snoPBrXtMeMyMHUVTgbuqAfg1SUTb'); // public standalone genesis fixture only
 const state=async account=>(await client.request({command:'account_info',account,ledger_index:'validated'})).result.account_data;
 assert(BigInt((await state(genesis.classicAddress)).Balance)>90000000000000000n);
 const owner=Wallet.generate(),replacement=Wallet.generate(),initial=Wallet.generate(),other=Wallet.generate(),outsider=Wallet.generate();
 const guardians=Array.from({length:3},()=>Wallet.generate());
 const account=owner.classicAddress;
 const initialSigner=new Wallet(initial.publicKey,initial.privateKey,{masterAddress:account});
 const replacementSigner=new Wallet(replacement.publicKey,replacement.privateKey,{masterAddress:account});
 const scope={owner:account,replacement:replacement.classicAddress,guardians:guardians.map(g=>g.classicAddress),threshold:2};
 const adapter=await xrplRecoveryClient({client,...scope});
 const evidence={buildVersion:info.build_version,scope,receipts:{},denials:{}};
 const accept=()=>client.request({command:'ledger_accept'});
 async function submit(label,blob,expected){
  const hash=hashes.hashSignedTx(blob);
  const response=await client.request({command:'submit',tx_blob:blob});
  const code=response.result.engine_result;
  assert((Array.isArray(expected)?expected:[expected]).includes(code),label+' '+code);
  if(code==='tesSUCCESS'){
   await accept();
   const tx=(await client.request({command:'tx',transaction:hash})).result;
   assert.equal(tx.validated,true);assert.equal(tx.meta.TransactionResult,'tesSUCCESS');
   const ledger=(await client.request({command:'ledger',ledger_index:tx.ledger_index})).result;
   assert.equal(ledger.validated,true);
   evidence.receipts[label]={hash,ledgerIndex:tx.ledger_index,ledgerHash:ledger.ledger_hash??ledger.ledger?.ledger_hash,code};
  }else{evidence.denials[label]={hash,code};}
  console.log(code==='tesSUCCESS'?'XRPL_CONFIRMED':'XRPL_DENIED',label,hash,code);
 }
 async function signed(wallet,fields){return wallet.sign(await client.autofill(fields)).tx_blob}
 const list=async()=> (await client.request({command:'account_objects',account,type:'signer_list',ledger_index:'validated'})).result.account_objects;
 for(const recipient of [owner,replacement,other])await submit('fund'+recipient.classicAddress,await signed(genesis,{TransactionType:'Payment',Account:genesis.classicAddress,Destination:recipient.classicAddress,Amount:'100000000'}),'tesSUCCESS');
 await assert.rejects(adapter.enroll(outsider.classicAddress));
 await submit('enroll',owner.sign(await adapter.enroll(account)).tx_blob,'tesSUCCESS');
 let objects=await list();assert.equal(objects.length,1);assert.equal(objects[0].SignerQuorum,2);assert.equal(objects[0].SignerEntries.length,3);
 await submit('setInitial',await signed(owner,{TransactionType:'SetRegularKey',Account:account,RegularKey:initial.classicAddress}),'tesSUCCESS');
 await submit('disableMaster',await signed(owner,{TransactionType:'AccountSet',Account:account,SetFlag:4}),'tesSUCCESS');
 assert((await state(account)).Flags&0x00100000);
 const revoked=await adapter.rotate(guardians[0].classicAddress);
 const revokedSigned=multisign(guardians.slice(0,2).map(g=>g.sign(revoked,true).tx_blob));
 await submit('ownerCancel',initialSigner.sign(await adapter.cancel(account)).tx_blob,'tesSUCCESS');
 assert.equal((await list()).length,0);
 await submit('cancelledAttempt',revokedSigned,['tefPAST_SEQ','tefNOT_MULTI_SIGNING','tefBAD_AUTH']);
 await submit('reenroll',initialSigner.sign(await adapter.enroll(account)).tx_blob,'tesSUCCESS');
 const rotate=await adapter.rotate(guardians[0].classicAddress);
 const partial=guardians.map(g=>g.sign(rotate,true).tx_blob);
 await submit('underQuorum',partial[0],'tefBAD_QUORUM');
 await submit('outsiderQuorum',multisign([partial[0],outsider.sign(rotate,true).tx_blob]),['tefBAD_SIGNATURE','tefBAD_AUTH','tefBAD_QUORUM']);
 const combined=multisign(partial.slice(0,2));
 // Native quorum can change the key immediately, notwithstanding owner activity.
 await submit('rotate',combined,'tesSUCCESS');
 assert.equal((await state(account)).RegularKey,replacement.classicAddress);
 await submit('signedReplay',combined,['tefALREADY','tefPAST_SEQ']);
 const before=BigInt((await state(replacement.classicAddress)).Balance);
 const payment=await client.autofill({TransactionType:'Payment',Account:account,Destination:replacement.classicAddress,Amount:'1000000'});
 await submit('oldKeyDenied',initialSigner.sign(payment).tx_blob,['tefBAD_AUTH','tefBAD_AUTH_MASTER']);
 await submit('replacementTransfer',replacementSigner.sign(payment).tx_blob,'tesSUCCESS');
 assert.equal(BigInt((await state(replacement.classicAddress)).Balance)-before,1000000n);
 // Native signer list is not constrained to the adapter's predesignated key.
 const arbitrary=await client.autofill({TransactionType:'SetRegularKey',Account:account,RegularKey:other.classicAddress,SigningPubKey:''},2);
 await submit('nativeArbitraryKey',multisign(guardians.slice(1,3).map(g=>g.sign(arbitrary,true).tx_blob)),'tesSUCCESS');
 assert.equal((await state(account)).RegularKey,other.classicAddress);
 evidence.receivedDrops='1000000';evidence.nativeArbitraryKey=true;evidence.nativeInactivityUnsupported=true;
 console.log('OMEGAVAULT_XRPL_RECOVERY '+JSON.stringify(evidence));
}finally{await client.disconnect()}
