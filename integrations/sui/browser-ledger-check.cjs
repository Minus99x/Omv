// Browser-to-ledger acceptance test with an installed disposable Wallet Standard extension.
// Extension signatures originate in its service worker; separate CLI signatures
// originate in the official executable. Every ledger effect comes from Sui.
const {chromium}=require('playwright');
const {createExtensionFixture}=require('./extension-fixture.cjs');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {setTimeout:sleep}=require('node:timers/promises');
(async()=>{
  assert.equal(process.env.OMEGAVAULT_ISOLATED_LEDGER,'1','Run only in the network-disabled ledger container');
  const line=readFileSync(process.argv[2],'utf8').split('\n').find(l=>l.startsWith('OMEGAVAULT_VAULT '));
  assert(line,'Verified policy ledger output required');
  const {pkg:packageId,chainIdentifier,deployment,mutablePublicationRejected,receipts:ledgerReceipts}=JSON.parse(line.slice('OMEGAVAULT_VAULT '.length));
  const {SuiGrpcClient}=await import('@mysten/sui/grpc');
  const {Ed25519Keypair}=await import('@mysten/sui/keypairs/ed25519');
  const {getFaucetHost,requestSuiFromFaucetV2}=await import('@mysten/sui/faucet');
  const {readVault}=await import('./vault-state.mjs');
  const {readClosure,readHistoricalClosure}=await import('./recovery-receipt.mjs');
  const client=new SuiGrpcClient({network:'localnet',baseUrl:'http://127.0.0.1:9000'});
  assert.equal((await client.getChainIdentifier()).chainIdentifier,chainIdentifier);
  const destination=new Ed25519Keypair().toSuiAddress();
  const balance=async address=>BigInt((await client.getBalance({owner:address})).balance.balance);
  const confirmed=async digest=>{
    const result=await client.getTransaction({digest,include:{effects:true}});
    assert.equal(result.$kind,'Transaction');
    assert.equal(result.Transaction.effects.transactionDigest,digest);
    assert.equal(result.Transaction.status.success,true);
    assert.equal(result.Transaction.effects.status.success,true);
    return result.Transaction.effects.changedObjects;
  };
  const shared=changes=>changes.find(o=>o.outputOwner?.$kind==='Shared'&&o.idOperation==='Created').objectId;
  const {startLocalRecoveryHost}=await import('./recovery-host.mjs');
  const rpcCalls=[];
  assert.equal(deployment.immutable,true);
  assert.equal(mutablePublicationRejected,true);
  const {publishDigest,moduleSha256}=deployment;
  await assert.rejects(startLocalRecoveryHost({packageId,chainIdentifier,publishDigest:ledgerReceipts.publishMutable,moduleSha256}),/atomic immutable publication/);
  const host=await startLocalRecoveryHost({packageId,chainIdentifier,publishDigest,moduleSha256,onRpc:path=>rpcCalls.push(path)});
  let browser,extension;
  try{
    const invalid=await fetch(host.origin+'/sui.rpc.v2.TransactionExecutionService/ExecuteTransaction',
      {method:'POST',headers:{origin:'https://external.invalid','content-type':'application/grpc-web+proto'},body:Buffer.alloc(0)});
    assert.equal(invalid.status,403);assert.equal(rpcCalls.length,0);
    extension=createExtensionFixture(host.origin);
    browser=await chromium.launchPersistentContext('',{channel:'chromium',executablePath:process.env.CHROMIUM_PATH,
      viewport:{width:375,height:800},ignoreDefaultArgs:['--disable-extensions'],args:['--no-sandbox','--disable-extensions-except='+extension.dir,'--load-extension='+extension.dir]});
    const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker',{timeout:15000});
    assert(worker.url().startsWith('chrome-extension://'));
    const accounts=await worker.evaluate(()=>globalThis.fixturePublic.accounts);
    const [owner,g1,g2,g3]=accounts.map(a=>a.address);
  for(const recipient of [owner,g1,g2,g3]){
    await requestSuiFromFaucetV2({host:getFaucetHost('localnet'),recipient});
    for(let i=0;i<45&&await balance(recipient)<100000000n;i++)await sleep(500);
    assert(await balance(recipient)>=100000000n,'Faucet funding not confirmed');
  }

    const p=browser.pages()[0]??await browser.newPage();
    p.on('pageerror',error=>console.error('Browser error:',error.message));
    await p.goto(host.origin);
    await p.getByRole('button',{name:'Connect Owner wallet',exact:true}).waitFor({timeout:20000});
    async function consent(trigger,approved=true){
      const opened=browser.waitForEvent('page',{timeout:15000});
      await trigger.click();
      const walletPage=await opened;
      await walletPage.waitForURL('chrome-extension://**/approve.html?**');
      const decision=walletPage.getByRole('button',{name:approved?'Approve in wallet':'Decline in wallet',exact:true});
      const closed=walletPage.waitForEvent('close',{timeout:15000});
      await decision.click({timeout:15000});
      await closed;
    }
    const select=async(name,address,page=p)=>{
      const row=page.getByRole('button',{name:name+' · '+address,exact:true});
      if(!await row.count())await page.getByRole('button',{name:'Connect '+name,exact:true}).click();
      await row.click();
    };
    const panel=p.locator('#panel');
    const receipts={};
    async function reviewAndSend(label){
      await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
      await consent(p.getByRole('button',{name:'Request signature'}));
      await p.getByText('Signed. Not submitted.').waitFor();
      const display=await p.locator('#submit p').textContent();
      const digest=display.match(/Transaction ([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
      assert(digest,'Reviewed digest missing');
      const count=rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length;
      await p.getByRole('button',{name:'Submit signed local transaction'}).click();
      await p.getByText('Local transaction confirmed.',{exact:true}).waitFor({timeout:25000});
      assert.equal(rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length,count+1);
      receipts[label]=digest;
      console.log('BROWSER_LEDGER',label,digest);
      return confirmed(digest);
    }
    const existing=async(kind,vault)=>{
      await p.getByRole('button',{name:'Open existing vault actions'}).click();
      await panel.locator('[name=kind]').selectOption(kind);
      await panel.getByLabel('Vault ID').fill(vault);
    };
    async function enroll(label,value,unit,asset){
      await select('Owner wallet',owner);
      if(asset){
        await p.locator('#policy').getByLabel('Non-SUI coin type (optional)').fill(asset.type);
        await p.getByRole('button',{name:'Find owned coins of this type'}).click();
        await p.getByRole('button',{name:'Use '+asset.amount+' base units · '+asset.id,exact:true}).click();
        assert.equal(await p.locator('#policy').getByLabel('Whole owned coin ID (required for non-SUI)').inputValue(),asset.id);
        assert.equal(await p.locator('#policy').getByLabel('Amount in base units',{exact:true}).inputValue(),asset.amount);
      }else await p.getByLabel('Amount in MIST',{exact:true}).fill('1000000');
      await p.getByLabel('Fixed rescue address').fill(destination);
      await p.getByLabel('Guardian addresses, one per line').fill(g1+'\n'+g2+'\n'+g3);
      await p.getByLabel('Required approvals').fill('2');
      await p.locator('#policy').getByLabel('Inactivity period',{exact:true}).fill(value);
      await p.locator('#policy select[name=delayUnit]').selectOption(unit);
      await p.getByRole('button',{name:'Start owner and guardian proofs'}).click();
      const proof=p.getByRole('button',{name:'Sign enrollment key proof'});
      if(label==='enroll'){await consent(proof,false);await p.getByText('Proof not accepted. Check the wallet and enrollment session.').waitFor();}
      await consent(proof);await p.getByText('Owner: verified · Guardians: 0/3 · Active').waitFor();
      await select('Guardian one',g1);await consent(proof);await p.getByText('Owner: verified · Guardians: 1/3 · Active').waitFor();
      await select('Guardian two',g2);await consent(proof);await p.getByText('Owner: verified · Guardians: 2/3 · Active').waitFor();
      if(label==='recoverEnroll'){
        // Independent application/tab session has no owner context or enrollment
        // state. Only the exact exported challenge crosses the boundary.
        await select('Owner wallet',owner);
        await p.getByLabel('Guardian challenge address').fill(g3);
        await p.getByRole('button',{name:'Export guardian challenge'}).click();
        const challenge=await p.getByLabel('Challenge to share').inputValue();
        assert(challenge.includes(g3));
        const before=rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length;
        const q=await browser.newPage();
        try{
          await q.goto(host.origin);
          await q.getByRole('button',{name:'Connect Guardian three',exact:true}).waitFor({timeout:20000});
          await select('Guardian three',g3,q);
          await q.getByText('No enrollment session.',{exact:true}).waitFor();
          await q.getByLabel('Received challenge').fill(challenge.replace('1000000','1000001'));
          await q.getByRole('button',{name:'Review received challenge'}).click();
          await q.getByText('Challenge rejected. Check scope, policy, account and expiration.').waitFor();
          assert(await q.getByRole('button',{name:'Sign received key proof'}).isDisabled());
          await q.getByLabel('Received challenge').fill(challenge);
          await q.getByRole('button',{name:'Review received challenge'}).click();
          assert.equal(await q.locator('#exchange-details').textContent(),challenge);
          await consent(q.getByRole('button',{name:'Sign received key proof'}));
          await q.getByText('Signed response ready to return. No transaction sent.').waitFor();
          const response=await q.getByLabel('Signed response to return').inputValue();
          assert.equal(JSON.parse(response).message,challenge);
          await p.getByLabel('Guardian signed response').fill(response);
          await p.getByRole('button',{name:'Import guardian proof'}).click();
          await p.getByText('Guardian proof imported. No transaction sent.').waitFor();
          await p.getByText('Owner: verified · Guardians: 3/3 · Active').waitFor();
          await p.getByLabel('Guardian signed response').fill(response);
          await p.getByRole('button',{name:'Import guardian proof'}).click();
          await p.getByText('Guardian proof rejected. Check the originating session, participant and expiration.').waitFor();
          assert.equal(rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length,before);
        }finally{await q.close();}
      }else{
        await select('Guardian three',g3);await consent(proof);await p.getByText('Owner: verified · Guardians: 3/3 · Active').waitFor();
        await select('Owner wallet',owner);
      }
      await p.getByRole('button',{name:'Prepare verified enrollment'}).click();
      const id=shared(await reviewAndSend(label));
      const state=await readVault(client,packageId,id);
      assert.equal(state.owner,owner);assert.equal(state.destination,destination);
      assert.deepEqual([...state.guardians].sort(),[g1,g2,g3].sort());
      assert.equal(state.threshold,'2');assert.equal(state.funds.balance,asset?.amount??'1000000');
      if(asset){assert.equal(state.coinType,asset.type);assert.equal(state.funds.id,asset.id);}
      assert.equal(state.delay_ms,unit==='days'?'86400000':'5000');
      return id;
    }
    async function statusSnapshot(expected){
      const before=rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length;
      await panel.getByRole('button',{name:'Read current vault status'}).click();
      const status=panel.locator('#snapshot');
      await status.waitFor();
      for(let i=0;i<40&&!(await status.textContent()).includes(expected[0]);i++)await sleep(250);
      for(const line of expected)assert((await status.textContent()).includes(line),line);
      assert.equal(await p.getByRole('button',{name:'Request signature'}).count(),0);
      assert.equal(rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length,before);
    }
    const enrolled=await enroll('enroll','1','days');
    const cancelled=await readVault(client,packageId,enrolled);
    await existing('cancel',enrolled);
    await statusSnapshot(['Inactivity not yet met','Approvals 0/2 required (3 enrolled)','Recovery conditions not met at read','Selected wallet: Owner']);
    const executed=()=>rpcCalls.filter(v=>v.endsWith('/ExecuteTransaction')).length;
    const beforeCancel=executed();
    await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
    await consent(p.getByRole('button',{name:'Request signature'}),false);
    await p.getByText('Signature unavailable. Prepare a new review.').waitFor();
    assert.equal(await p.getByRole('button',{name:'Submit signed local transaction'}).count(),0);
    assert.equal(executed(),beforeCancel);
    // Approve the next request but explicitly disconnect before submitting.
    await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
    await consent(p.getByRole('button',{name:'Request signature'}));
    await p.getByText('Signed. Not submitted.').waitFor();
    await p.getByRole('button',{name:'Disconnect selected wallet',exact:true}).click();
    await p.getByText('No account selected.',{exact:true}).waitFor();
    await p.getByRole('button',{name:'Owner wallet · '+owner,exact:true}).waitFor({state:'detached'});
    assert.equal(await p.getByRole('button',{name:'Submit signed local transaction'}).count(),0);
    assert.equal(executed(),beforeCancel);
    assert.deepEqual(await readVault(client,packageId,enrolled),cancelled);
    await select('Owner wallet',owner);await existing('cancel',enrolled);await reviewAndSend('cancel');
    await p.getByText('Cancellation confirmed',{exact:true}).waitFor();
    await readClosure(client,chainIdentifier,receipts.cancel,cancelled,'cancel');
    // No seeded fixture: both enrollment and recovery originate exclusively in
    // the connected application. Localnet seconds use the same signed policy.
    const recovery=await enroll('recoverEnroll','5','seconds');
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',recovery);await reviewAndSend('priorApproval');
    const prior=await readVault(client,packageId,recovery);
    assert.deepEqual(prior.approvals,[g1]);
    await select('Owner wallet',owner);await existing('heartbeat',recovery);await reviewAndSend('heartbeat');
    const reset=await readVault(client,packageId,recovery);
    assert.equal(reset.round,'1');assert.deepEqual(reset.approvals,[]);
    assert(BigInt(reset.eligible_ms)>BigInt(prior.eligible_ms));
    assert.equal(await balance(destination),0n);
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',recovery);await reviewAndSend('approve1');
    const first=await readVault(client,packageId,recovery);assert.deepEqual(first.approvals,[g1]);assert.equal(await balance(destination),0n);
    await select('Guardian two',g2);await existing('approve',recovery);await reviewAndSend('approve2');
    const quorum=await readVault(client,packageId,recovery);assert.deepEqual([...quorum.approvals].sort(),[g1,g2].sort());
    await select('Guardian three',g3);await existing('recover',recovery);
    await statusSnapshot(['Inactivity met','Approvals 2/2 required (3 enrolled)','Recovery conditions met at read','Selected wallet: Guardian (not approved)']);
    assert(!quorum.approvals.includes(g3));
    await select('Guardian two',g2);await existing('recover',recovery);await reviewAndSend('recover');
    await p.getByText('Recovery confirmed',{exact:true}).waitFor();
    const closure=await readClosure(client,chainIdentifier,receipts.recover,quorum,'recover');
    assert.equal(closure.recipient,destination);assert.equal(await balance(destination),1000000n);
    // A read-only result must survive loss of the entire application session.
    const beforeLookup=executed();
    await p.reload();
    await p.getByText('No account selected.',{exact:true}).waitFor();
    async function lookup(vault,digest,expected){
      await p.getByLabel('Receipt vault ID').fill(vault);
      await p.getByLabel('Receipt transaction digest').fill(digest);
      await p.getByRole('button',{name:'Verify historical receipt'}).click();
      await p.locator('#historical-result').getByText(expected,{exact:true}).waitFor({timeout:20000});
    }
    await lookup(enrolled,receipts.cancel,'Cancellation confirmed');
    assert((await p.locator('#historical-result').textContent()).includes(owner));
    await lookup(recovery,receipts.recover,'Recovery confirmed');
    const historic=await readHistoricalClosure(client,chainIdentifier,packageId,recovery,receipts.recover);
    assert.equal(historic.recipient,destination);assert.equal(historic.enrolledMist,'1000000');
    assert.equal(historic.vaultVersion,quorum.version);
    assert((await p.locator('#historical-result').textContent()).includes(destination));
    const denial='Historical receipt not confirmed. Check the vault, transaction and ledger history.';
    await lookup(enrolled,receipts.recover,denial);
    await lookup(recovery,receipts.approve2,denial);
    assert.equal(executed(),beforeLookup);
    assert.deepEqual(await worker.evaluate(()=>globalThis.fixturePublic.stats),{proof:8,sign:9,declined:2});
    assert.equal(new Set(Object.values(receipts)).size,8);
    // Independent CLI-only account route: the app has no connected provider
    // for these three accounts. Fixture enrollment is an SDK transaction;
    // the actual guardian quorum, recovery and cancellation run in the UI.
    const {disposableCliSigner}=await import('./disposable-cli-signer.mjs');
    const {vaultAction}=await import('./vault-actions.mjs');
    const {disposableOwsSigner}=await import('./disposable-ows-signer.mjs');
    async function externalCase(factory,ows=false){
    const cliKeys=Array.from({length:3},()=>new Ed25519Keypair());
    const [cliOwner,cliG1,cliG2]=cliKeys.map(k=>k.toSuiAddress());
    const cliDestination=new Ed25519Keypair().toSuiAddress(),cliReceipts={};
    for(const recipient of [cliOwner,cliG1,cliG2]){
      await requestSuiFromFaucetV2({host:getFaucetHost('localnet'),recipient});
      for(let i=0;i<45&&await balance(recipient)<100000000n;i++)await sleep(500);
      assert(await balance(recipient)>=100000000n);
    }
    const cli=factory(cliKeys),enrollmentProofs={};
    let cliWrongSignerRejected=false,cliEditedReviewInvalidated=false;
    try{
      async function fixtureVault(label){
        if(ows){
          const policy=p.locator('#policy'),before=executed();
          await policy.getByLabel('External owner address (only for external signing)').fill(cliOwner);
          await policy.getByLabel('Amount in MIST').fill('1000000');
          await policy.getByLabel('Fixed rescue address').fill(cliDestination);
          await policy.getByLabel('Guardian addresses, one per line').fill([cliG1,cliG2].join('\n'));
          await policy.getByLabel('Required approvals').fill('2');
          await policy.getByLabel('Inactivity period').fill('1');
          await policy.getByLabel('Inactivity unit').selectOption('seconds');
          await policy.getByRole('button',{name:'Start external owner and guardian proofs'}).click();
          const proof=p.locator('#external-proof'),participant=proof.getByLabel('Proof participant'),
            challenge=proof.getByLabel('External enrollment challenge'),response=proof.getByLabel('External signed enrollment JSON'),
            accept=proof.getByRole('button',{name:'Import external key proof'});
          await participant.waitFor();
          const ownerMessage=await challenge.inputValue();
          await response.fill(cli.proofResponse(cliG1,ownerMessage));await accept.click();
          await proof.getByText('External key proof rejected. Check signer, scope and expiration.').waitFor();
          let ownerResponse;
          for(const actor of [cliOwner,cliG1,cliG2]){
            await participant.selectOption(actor);
            const message=await challenge.inputValue(),signed=cli.proofResponse(actor,message);
            if(actor===cliOwner)ownerResponse=signed;
            await response.fill(signed);await accept.click();
            await proof.getByText('External key proof verified. No transaction sent.').waitFor();
          }
          await participant.selectOption(cliOwner);await response.fill(ownerResponse);await accept.click();
          await proof.getByText('External key proof rejected. Check signer, scope and expiration.').waitFor();
          await p.getByText('Owner: verified · Guardians: 2/2 · Active').waitFor();
          assert.equal(executed(),before);
          await p.getByRole('button',{name:'Prepare verified enrollment'}).click();
          assert.equal(await panel.locator('[name=kind]').inputValue(),'enroll');
          await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
          const reviewed=p.getByLabel('Reviewed BCS transaction');await reviewed.waitFor();
          const bytes=await reviewed.inputValue();
          await p.getByText('Open Wallet Standard (OWS) 1.4.5',{exact:true}).click();
          assert.equal(await p.getByLabel('Reviewed transaction hex').inputValue(),Buffer.from(bytes,'base64').toString('hex'));
          await importSignature(cli.sign(cliOwner,bytes));
          await p.getByText('Signed. Not submitted.').waitFor();assert.equal(executed(),before);
          const digest=(await p.locator('#submit p').textContent()).match(/Transaction ([1-9A-HJ-NP-Za-km-z]+)/)?.[1];assert(digest);
          await p.getByRole('button',{name:'Submit signed local transaction'}).click();
          await p.getByText('Local transaction confirmed.',{exact:true}).waitFor({timeout:25000});
          assert.equal(executed(),before+1);
          cliReceipts[label]=digest;enrollmentProofs[label]={allKeysVerified:true,wrongSignerRejected:true,replayRejected:true,policyHash:ownerMessage.split('\n')[8],browserEnrolled:true};
          const id=shared(await confirmed(digest)),state=await readVault(client,packageId,id);
          assert.equal(state.owner,cliOwner);assert.equal(state.destination,cliDestination);
          assert.deepEqual([...state.guardians].sort(),[cliG1,cliG2].sort());assert.equal(state.threshold,'2');assert.equal(state.funds.balance,'1000000');
          return id;
        }
        const tx=vaultAction(packageId,cliOwner,{kind:'enroll',destination:cliDestination,
          guardians:[cliG1,cliG2],threshold:2n,delayMs:1000n,amountMist:1000000n});
        const bytes=await tx.build({client}),digest=await tx.getDigest();
        const {signature}=await cliKeys[0].signTransaction(bytes);
        await client.executeTransaction({transaction:bytes,signatures:[signature]});await client.waitForTransaction({digest});
        cliReceipts[label]=digest;
        return shared(await confirmed(digest));
      }
      const cliVault=await fixtureVault('enroll'),cliCancelVault=await fixtureVault('enrollCancel');
      const cliAddress=p.getByLabel('External CLI signer address');
      async function begin(actor,kind,vault){
        await cliAddress.fill(actor);
        await p.getByRole('button',{name:'Open external CLI vault actions'}).click();
        assert.equal(await panel.locator('[name=kind] option[value=enroll]').count(),0);
        await panel.locator('[name=kind]').selectOption(kind);
        await panel.getByLabel('Vault ID').fill(vault);
        await panel.getByRole('button',{name:'Prepare unsigned transaction'}).click();
        const bcs=p.getByLabel('Reviewed BCS transaction');await bcs.waitFor();
        assert.equal(await p.getByRole('button',{name:'Request signature'}).count(),0);
        const bytes=await bcs.inputValue();
        assert((await p.getByLabel('Offline Sui CLI command').inputValue()).includes(actor+' --data '+bytes));
        return bytes;
      }
      async function importSignature(output){
        await p.getByLabel('Signed CLI JSON').fill(output);
        await p.getByRole('button',{name:'Verify imported CLI signature'}).click();
      }
      async function cliSend(label,actor,kind,vault){
        const before=executed(),bytes=await begin(actor,kind,vault);
        await importSignature(cli.sign(actor,bytes));
        await p.getByText('Signed. Not submitted.').waitFor();
        assert.equal(executed(),before);
        const display=await p.locator('#submit p').textContent();
        const digest=display.match(/Transaction ([1-9A-HJ-NP-Za-km-z]+)/)?.[1];assert(digest);
        await p.getByRole('button',{name:'Submit signed local transaction'}).click();
        await p.getByText('Local transaction confirmed.',{exact:true}).waitFor({timeout:25000});
        assert.equal(executed(),before+1);await confirmed(digest);cliReceipts[label]=digest;
      }
      await sleep(1200);
      let before=executed(),bytes=await begin(cliG1,'approve',cliVault);
      await importSignature(cli.sign(cliG2,bytes));
      await p.getByText('CLI signature rejected. Prepare a new review.').waitFor();
      assert.equal(executed(),before);assert.equal(await p.getByRole('button',{name:'Submit signed local transaction'}).count(),0);
      cliWrongSignerRejected=true;
      bytes=await begin(cliG1,'approve',cliVault);await importSignature(cli.sign(cliG1,bytes));
      await p.getByText('Signed. Not submitted.').waitFor();
      await cliAddress.fill(cliG2);
      await p.getByRole('button',{name:'Submit signed local transaction'}).waitFor({state:'detached'});
      assert.equal(executed(),before);cliEditedReviewInvalidated=true;
      if(ows){
        await cliSend('priorApproval',cliG1,'approve',cliVault);
        const prior=await readVault(client,packageId,cliVault);
        await cliSend('heartbeat',cliOwner,'heartbeat',cliVault);
        const reset=await readVault(client,packageId,cliVault);
        assert.equal(reset.round,'1');assert.deepEqual(reset.approvals,[]);
        assert(BigInt(reset.eligible_ms)>BigInt(prior.eligible_ms));
        await sleep(1200);
      }
      await cliSend('approve1',cliG1,'approve',cliVault);
      await cliSend('approve2',cliG2,'approve',cliVault);
      const cliState=await readVault(client,packageId,cliVault);
      assert.equal(await balance(cliDestination),0n);
      await cliSend('recover',cliG2,'recover',cliVault);
      const cliClosure=await readClosure(client,chainIdentifier,cliReceipts.recover,cliState,'recover');
      assert.equal(cliClosure.recipient,cliDestination);assert.equal(await balance(cliDestination),1000000n);
      const cancelState=await readVault(client,packageId,cliCancelVault);
      await cliSend('cancel',cliOwner,'cancel',cliCancelVault);
      await readClosure(client,chainIdentifier,cliReceipts.cancel,cancelState,'cancel');
      assert.equal(await balance(cliDestination),1000000n);
      assert.deepEqual(await worker.evaluate(()=>globalThis.fixturePublic.stats),{proof:8,sign:9,declined:2});
      const result={cliVault,cliCancelVault,cliDestination,cliWrongSignerRejected,cliEditedReviewInvalidated,cliReceipts,receivedMist:String(await balance(cliDestination)),enrollmentProofs};
      console.log(ows?'OWS_BROWSER_LEDGER':'CLI_BROWSER_LEDGER',JSON.stringify(result));
      return result;
    }finally{cli.dispose();}
    }
    const cli=await externalCase(disposableCliSigner),ows=await externalCase(disposableOwsSigner,true);
    // Separate test-only mint, then actual discovered whole-coin browser enrollment.
    // The fixture publisher cannot sign any policy transaction for the extension account.
    const {immutablePublication}=await import('./immutable-deployment.mjs');
    const {Transaction}=await import('@mysten/sui/transactions');
    const {coinType}=await import('./coin-type.mjs');
    const {prepareLocalReview}=await import('./wallet-review.mjs');
    const {localSubmission}=await import('./local-submission.mjs');
    const {fromBase64}=await import('@mysten/sui/utils');
    const fixtureKey=new Ed25519Keypair(),fixtureOwner=fixtureKey.toSuiAddress();
    await requestSuiFromFaucetV2({host:getFaucetHost('localnet'),recipient:fixtureOwner});
    for(let i=0;i<45&&await balance(fixtureOwner)<2000000000n;i++)await sleep(500);
    assert(await balance(fixtureOwner)>=2000000000n);
    async function fixtureSend(tx){
      tx.setSender(fixtureOwner);
      const request=await prepareLocalReview({client,transaction:tx,account:fixtureOwner,chainIdentifier});
      const payload=await request.accept(await fixtureKey.signTransaction(fromBase64(request.bytes)));
      await localSubmission({client,request,payload}).submit();
      return {digest:request.digest,changes:await confirmed(request.digest)};
    }
    const mint=await fixtureSend(immutablePublication(readFileSync(process.env.OMEGA_ASSET_MODULE??'/tmp/test-asset/build/omega_test_asset/bytecode_modules/omega_test_asset.mv')).transaction);
    const assetPackage=mint.changes.find(o=>o.outputState==='PackageWrite').objectId;
    const assetType=coinType(assetPackage+'::omega_test_asset::OMEGA_TEST_ASSET');
    const coins=(await client.listCoins({owner:fixtureOwner,coinType:assetType})).objects;
    assert.deepEqual(coins.map(c=>String(c.balance)).sort(),['713','911']);
    const transfer=new Transaction();transfer.transferObjects(coins.map(c=>transfer.object(c.objectId)),owner);
    const funded=await fixtureSend(transfer);
    assert.equal((await client.listCoins({owner,coinType:assetType})).objects.length,2);
    const asset=(amount)=>({type:assetType,amount,id:coins.find(c=>String(c.balance)===amount).objectId});
    const typedRecovery=await enroll('typedEnroll','5','seconds',asset('713'));
    const typedInitial=await readVault(client,packageId,typedRecovery);
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',typedRecovery);await reviewAndSend('typedPrior');
    await select('Owner wallet',owner);await existing('heartbeat',typedRecovery);await reviewAndSend('typedHeartbeat');
    const typedReset=await readVault(client,packageId,typedRecovery);
    assert.equal(typedReset.round,'1');assert.deepEqual(typedReset.approvals,[]);
    assert(BigInt(typedReset.eligible_ms)>BigInt(typedInitial.eligible_ms));
    await sleep(5500);
    await select('Guardian one',g1);await existing('approve',typedRecovery);await reviewAndSend('typedApprove1');
    await select('Guardian two',g2);await existing('approve',typedRecovery);await reviewAndSend('typedApprove2');
    await existing('recover',typedRecovery);
    await statusSnapshot(['Inactivity met','Approvals 2/2 required (3 enrolled)','713 base units of '+assetType]);
    await reviewAndSend('typedRecover');
    await p.getByText('Recovery confirmed',{exact:true}).waitFor();
    const typedRecovered=await readHistoricalClosure(client,chainIdentifier,packageId,typedRecovery,receipts.typedRecover);
    assert.equal(typedRecovered.coin,asset('713').id);assert.equal(typedRecovered.enrolledBaseUnits,'713');
    assert.equal(typedRecovered.coinType,assetType);assert.equal(typedRecovered.recipient,destination);
    const typedCancel=await enroll('typedEnrollCancel','1','days',asset('911'));
    await existing('cancel',typedCancel);await reviewAndSend('typedCancel');
    const typedCancelled=await readHistoricalClosure(client,chainIdentifier,packageId,typedCancel,receipts.typedCancel);
    assert.equal(typedCancelled.coin,asset('911').id);assert.equal(typedCancelled.coinType,assetType);
    assert.equal(typedCancelled.enrolledBaseUnits,'911');assert.equal(typedCancelled.recipient,owner);
    const destCoins=(await client.listCoins({owner:destination,coinType:assetType})).objects;
    assert.deepEqual(destCoins.map(c=>[c.objectId,String(c.balance)]),[[asset('713').id,'713']]);
    const ownerCoins=(await client.listCoins({owner,coinType:assetType})).objects;
    assert.deepEqual(ownerCoins.map(c=>[c.objectId,String(c.balance)]),[[asset('911').id,'911']]);
    await p.reload();await p.getByText('No account selected.',{exact:true}).waitFor();
    const beforeTypedLookup=executed();
    await lookup(typedRecovery,receipts.typedRecover,'Recovery confirmed');
    assert((await p.locator('#historical-result').textContent()).includes(assetType));
    assert((await p.locator('#historical-result').textContent()).includes('713'));
    await lookup(typedCancel,receipts.typedCancel,'Cancellation confirmed');
    assert((await p.locator('#historical-result').textContent()).includes('911'));
    assert.equal(executed(),beforeTypedLookup);
    const typedBrowser={assetType,mintDigest:mint.digest,fundingDigest:funded.digest,receivedBaseUnits:'713',cancelledBaseUnits:'911',
      recovered:typedRecovered,cancelled:typedCancelled,heartbeatReset:true,wholeCoinDiscovery:true,historicalAfterReload:true,
      receipts:Object.fromEntries(Object.entries(receipts).filter(([label])=>label.startsWith('typed')))};
    await p.close();
    console.log('OMEGAVAULT_BROWSER_LEDGER '+JSON.stringify({sha:process.env.GITHUB_SHA,chainIdentifier,packageId,immutableDeployment:true,publishDigest,moduleSha256,
      enrolled,recovery,heartbeatReset:true,recoveryEnrolledByBrowser:true,recreatedWalletAccountRecords:true,independentGuardianProofExchange:true,exchangeTamperRejected:true,exchangeReplayRejected:true,receivedMist:'1000000',readOnlyStatus:true,historicalReceiptAfterReload:true,historicalWrongVaultRejected:true,historicalNonClosureRejected:true,historicalVaultVersion:historic.vaultVersion,historicalCoinVersion:historic.coinVersion,guardianCount:3,threshold:2,nonApprovingGuardian:g3,receipts:Object.fromEntries(Object.entries(receipts).filter(([label])=>!label.startsWith('typed'))),provider:'installed-disposable-wallet-standard-extension',extensionConsent:true,declinedProof:true,declinedTransaction:true,disconnectInvalidatedSignature:true,standaloneHost:true,crossOriginDenied:true,rpcCalls:rpcCalls.length,cliReceipts:cli.cliReceipts,cliWrongSignerRejected:cli.cliWrongSignerRejected,cliEditedReviewInvalidated:cli.cliEditedReviewInvalidated,cliReceivedMist:cli.receivedMist,
      owsProvider:'open-wallet-standard-1.4.5',owsReceipts:ows.cliReceipts,owsWrongSignerRejected:ows.cliWrongSignerRejected,owsEditedReviewInvalidated:ows.cliEditedReviewInvalidated,owsReceivedMist:ows.receivedMist,owsEnrollmentProofs:ows.enrollmentProofs,owsHeartbeatReset:true,typedBrowser}));
  }finally{await browser?.close();extension?.dispose();await host.close()}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
