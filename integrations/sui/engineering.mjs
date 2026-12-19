import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
function decide(next, passed, detail) {
  const report = {sha: process.env.GITHUB_SHA || 'local', next, passed, detail};
  console.log('OMEGAVAULT ' + JSON.stringify(report));
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '### Sui engineering decision\n\n' + next + ' — ' + detail + '\n');
  }
  process.exitCode = passed ? 0 : 1;
}
function run(command, args, timeout) {
  return spawnSync(command, args, {cwd, timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
}
function check() {
  if (process.argv[2] === '--asset-ledger') {
    const result=run(process.execPath,['asset-ledger.mjs'],150000);
    console.log(result.stdout);
    if(result.stderr||result.error)console.error(result.stderr||result.error);
    const line=result.stdout?.split('\n').find(l=>l.startsWith('OMEGAVAULT_ASSET_LEDGER '));
    const prior=readFileSync(process.argv[3],'utf8').split('\n').find(l=>l.startsWith('OMEGAVAULT_VAULT '));
    if(result.status!==0||!line||!prior)return decide('repair-typed-asset-ledger',false,'Missing typed asset ledger result');
    const proof=JSON.parse(line.slice('OMEGAVAULT_ASSET_LEDGER '.length)),ledger=JSON.parse(prior.slice('OMEGAVAULT_VAULT '.length));
    const good=['publish','publishFixture','enroll','first','heartbeat','newFirst','newSecond','recover','enrollCancel','cancel'];
    const denied=['early','underQuorum','stale','resetEarly','duplicate','resetQuorum','unauthorizedCancel'];
    const digests=[...good.map(k=>proof.receipts?.[k]),...denied.map(k=>proof.denials?.[k])];
    if(proof.sha!==(process.env.GITHUB_SHA||'local')||proof.chainIdentifier!==ledger.chainIdentifier||
      proof.deployment?.immutable!==true||proof.deployment.packageId!==proof.packageId||
      proof.deployment.publishDigest!==proof.receipts?.publish||proof.fixturePackageId===proof.packageId||
      proof.coinType!==proof.fixturePackageId+'::omega_test_asset::OMEGA_TEST_ASSET'||
      proof.receivedBaseUnits!=='713'||proof.cancelledBaseUnits!=='911'||proof.recovered?.enrolledBaseUnits!=='713'||proof.cancelled?.enrolledBaseUnits!=='911'||
      proof.recovered.coinType!==proof.coinType||proof.cancelled.coinType!==proof.coinType||
      proof.recovered.digest!==proof.receipts.recover||proof.cancelled.digest!==proof.receipts.cancel||
      proof.recovered.vault===proof.cancelled.vault||proof.recovered.coin===proof.cancelled.coin||
      proof.recovered.recipient===proof.cancelled.recipient||proof.replayUnchanged!==true||proof.wholeCoinProofs!==true||proof.heartbeatReset!==true||
      !digests.every(d=>typeof d==='string'&&d.length>30)||new Set(digests).size!==digests.length)
      return decide('repair-typed-asset-ledger',false,'Typed asset receipt, genesis or policy evidence mismatch');
    return decide('verify-enrollment-ui-and-wallet-provider',true,'Non-SUI native receipt confirms whole-coin enrollment, recovery, cancellation, heartbeat and replay invariants');
  }
  if (process.argv[2] === '--browser-ledger') {
    const result=run(process.execPath,['browser-ledger-check.cjs',process.argv[3]],260000);
    console.log(result.stdout);
    if(result.stderr||result.error)console.error(result.stderr||result.error);
    const receipt=result.stdout?.split('\n').find(line=>line.startsWith('OMEGAVAULT_BROWSER_LEDGER '));
    if(result.status!==0||!receipt)return decide('repair-browser-ledger',false,'Browser ledger proof missing');
    const proof=JSON.parse(receipt.slice('OMEGAVAULT_BROWSER_LEDGER '.length));
    const ledgerLine=readFileSync(process.argv[3],'utf8').split('\n').find(line=>line.startsWith('OMEGAVAULT_VAULT '));
    if(!ledgerLine)return decide('repair-browser-ledger',false,'Missing native deployment receipt');
    const ledger=JSON.parse(ledgerLine.slice('OMEGAVAULT_VAULT '.length));
    if(ledger.deployment?.immutable!==true||ledger.pkg!==proof.packageId||ledger.chainIdentifier!==proof.chainIdentifier||
      ledger.deployment.publishDigest!==proof.publishDigest||ledger.deployment.moduleSha256!==proof.moduleSha256)
      return decide('repair-browser-ledger',false,'Browser deployment evidence mismatch');
    const labels=['enroll','cancel','recoverEnroll','priorApproval','heartbeat','approve1','approve2','recover'];
    if(proof.sha!==(process.env.GITHUB_SHA||'local')||proof.receivedMist!=='1000000'||
      !proof.chainIdentifier||!proof.packageId||proof.immutableDeployment!==true||!proof.publishDigest||!/^[0-9a-f]{64}$/.test(proof.moduleSha256)||proof.enrolled===proof.recovery||
      proof.provider!=='installed-disposable-wallet-standard-extension'||proof.extensionConsent!==true||proof.declinedProof!==true||proof.declinedTransaction!==true||proof.disconnectInvalidatedSignature!==true||proof.standaloneHost!==true||proof.crossOriginDenied!==true||proof.readOnlyStatus!==true||proof.historicalReceiptAfterReload!==true||proof.historicalWrongVaultRejected!==true||proof.historicalNonClosureRejected!==true||!proof.historicalVaultVersion||!proof.historicalCoinVersion||proof.guardianCount!==3||proof.threshold!==2||!proof.nonApprovingGuardian||proof.heartbeatReset!==true||proof.recoveryEnrolledByBrowser!==true||proof.recreatedWalletAccountRecords!==true||proof.independentGuardianProofExchange!==true||proof.exchangeTamperRejected!==true||proof.exchangeReplayRejected!==true||!(proof.rpcCalls>0)||
      !labels.every(label=>typeof proof.receipts?.[label]==='string'&&proof.receipts[label].length>30)||
      new Set(labels.map(label=>proof.receipts[label])).size!==labels.length)
      return decide('repair-browser-ledger',false,'Browser evidence missing or mismatched');
    const cliLabels=['enroll','enrollCancel','approve1','approve2','recover','cancel'];
    if(proof.cliReceivedMist!=='1000000'||proof.cliWrongSignerRejected!==true||proof.cliEditedReviewInvalidated!==true||
      !cliLabels.every(label=>typeof proof.cliReceipts?.[label]==='string'&&proof.cliReceipts[label].length>30)||
      new Set(cliLabels.map(label=>proof.cliReceipts[label])).size!==cliLabels.length||
      cliLabels.some(label=>Object.values(proof.receipts).includes(proof.cliReceipts[label])))
      return decide('repair-cli-browser-ledger',false,'Missing independent browser CLI transaction evidence');
    const owsLabels=[...cliLabels,'priorApproval','heartbeat'];
    if(proof.owsProvider!=='open-wallet-standard-1.4.5'||proof.owsReceivedMist!=='1000000'||
      proof.owsWrongSignerRejected!==true||proof.owsEditedReviewInvalidated!==true||proof.owsHeartbeatReset!==true||
      !['enroll','enrollCancel'].every(label=>proof.owsEnrollmentProofs?.[label]?.allKeysVerified===true&&
        proof.owsEnrollmentProofs[label].wrongSignerRejected===true&&proof.owsEnrollmentProofs[label].replayRejected===true&&proof.owsEnrollmentProofs[label].browserEnrolled===true&&typeof proof.owsEnrollmentProofs[label].policyHash==='string')||
      !owsLabels.every(label=>typeof proof.owsReceipts?.[label]==='string'&&proof.owsReceipts[label].length>30)||
      new Set(owsLabels.map(label=>proof.owsReceipts[label])).size!==owsLabels.length||
      owsLabels.some(label=>[...Object.values(proof.receipts),...Object.values(proof.cliReceipts)].includes(proof.owsReceipts[label])))
      return decide('repair-ows-browser-ledger',false,'Missing independent OWS signing and recovery evidence');
    const typed=proof.typedBrowser,typedLabels=['typedEnroll','typedPrior','typedHeartbeat','typedApprove1','typedApprove2','typedRecover','typedEnrollCancel','typedCancel'];
    const typedDigests=typedLabels.map(k=>typed?.receipts?.[k]);
    if(!typed||typed.receivedBaseUnits!=='713'||typed.cancelledBaseUnits!=='911'||typed.wholeCoinDiscovery!==true||typed.heartbeatReset!==true||typed.historicalAfterReload!==true||
      typed.recovered?.coinType!==typed.assetType||typed.cancelled?.coinType!==typed.assetType||
      typed.recovered?.enrolledBaseUnits!=='713'||typed.cancelled?.enrolledBaseUnits!=='911'||
      typed.recovered?.recipient===typed.cancelled?.recipient||typed.recovered?.vault===typed.cancelled?.vault||typed.recovered?.coin===typed.cancelled?.coin||
      typed.recovered?.digest!==typed.receipts?.typedRecover||typed.cancelled?.digest!==typed.receipts?.typedCancel||
      ![typed.mintDigest,typed.fundingDigest,...typedDigests].every(d=>typeof d==='string'&&d.length>30)||
      new Set([typed.mintDigest,typed.fundingDigest,...typedDigests,...Object.values(proof.receipts),...Object.values(proof.cliReceipts),...Object.values(proof.owsReceipts)]).size!==typedDigests.length+2+labels.length+cliLabels.length+owsLabels.length)
      return decide('repair-typed-browser-ledger',false,'Missing typed browser whole-coin discovery, closure or recovery evidence');
    return decide('verify-independent-wallet-standard-provider',true,'Typed whole-coin browser recovery and cancellation, independent Open Wallet Standard native signer with browser-enrolled key proofs, official CLI, installed disposable Wallet Standard extension, and native policy recovery confirmed; independent Wallet Standard browser extension remains unverified');
  }
  if (process.argv[2] === '--browser') {
    const result=run(process.execPath,['recovery-app-check.cjs'],120000);
    console.log(result.stdout);
    if(result.stderr||result.error)console.error(result.stderr||result.error);
    if(result.status!==0||!result.stdout?.includes('PASS: Wallet Standard registry,'))
      return decide('repair-browser-host',false,'Browser application integration failed or tooling unavailable');
    return decide('verify-installed-wallet-provider',true,'Browser application host and SDK signatures verified with simulated wallet and RPC; installed wallet against isolated ledger still required');
  }
  if (process.argv[2] === '--ledger') {
    const result = run('timeout', ['180',process.execPath,'vault-ledger.mjs'], 190000);
    console.log(result.stdout);
    if (result.stderr) console.error(result.stderr);
    const receipt = result.stdout?.split('\n').find(line => line.startsWith('OMEGAVAULT_VAULT '));
    if (result.status !== 0 || !receipt) return decide('repair-vault',false,'Missing native recovery proof');
    const proof = JSON.parse(receipt.slice('OMEGAVAULT_VAULT '.length));
    const names = ['publish','publishMutable','enroll','early','first','heartbeat','stale','second','duplicate',
      'resetQuorum','fresh','recover','reenroll','unauthorizedCancel','cancel'];
    const digests = names.map(name => proof.receipts?.[name]);
    if (!proof.chainIdentifier || proof.receivedMist !== '1000000' || proof.consumed === proof.cancelled ||
        !digests.every(d => typeof d === 'string' && d.length > 30) ||
        new Set(digests).size !== names.length) return decide('repair-vault',false,'Incomplete vault receipts');
    for (const label of ['recover','cancel']) {
      const replay = proof.replayChecks?.[label];
      if (!replay?.unchangedCoinVersion || replay.digest !== proof.receipts[label])
        return decide('repair-replay',false,'Missing replay evidence');
      const closed=proof.closedChecks?.[label];
      if (!closed?.unchangedCoinVersion || typeof closed.digest !== 'string' || closed.digest.length <= 30 ||
          digests.includes(closed.digest) || closed.unchangedCoinVersion !== replay.unchangedCoinVersion ||
          !['validator-object-rejection','confirmed-input-deleted'].includes(closed.rejection))
        return decide('repair-fresh-closed-vault-attempt',false,'Missing fresh closed-vault denial evidence');
    }
    if(proof.closedChecks.recover.digest===proof.closedChecks.cancel.digest)
      return decide('repair-fresh-closed-vault-attempt',false,'Distinct attempts required');
    if(proof.deployment?.immutable!==true||proof.deployment.packageId!==proof.pkg||
      proof.deployment.chainIdentifier!==proof.chainIdentifier||proof.deployment.publishDigest!==proof.receipts.publish||
      !/^[0-9a-f]{64}$/.test(proof.deployment.moduleSha256)||proof.mutablePublicationRejected!==true||proof.wrongModuleRejected!==true)
      return decide('repair-immutable-deployment',false,'Missing native immutable publication evidence');
    const signedLabels=['publish','publishMutable','enroll','first','heartbeat','second','fresh','recover','reenroll','cancel'];
    if(!signedLabels.every(label=>proof.signedSubmissionReceipts?.[label]===proof.receipts[label]))
      return decide('repair-wallet-submission',false,'Missing verified local submission receipts');
    if(proof.wrongCliSignerRejected!==true||!['first','heartbeat','second','fresh','recover','cancel'].every(label=>proof.cliSignedSubmissionReceipts?.[label]===proof.receipts[label]))
      return decide('repair-cli-signing',false,'Missing independent Sui CLI signing receipts or wrong-signer denial');
    for(const [label,vault] of [['enroll',proof.consumed],['reenroll',proof.cancelled]]){
      const enrollment=proof.enrollmentProofs?.[label];
      if(!enrollment || !/^[a-f0-9]{64}$/.test(enrollment.policyHash) || enrollment.verifiedGuardians!==2 ||
        enrollment.ownerVerified!==true || enrollment.chainIdentifier!==proof.chainIdentifier ||
        enrollment.packageId!==proof.pkg || enrollment.amountMist!==proof.receivedMist ||
        enrollment.digest!==proof.receipts[label] || enrollment.vaultId!==vault)
        return decide('repair-enrollment-proof-ledger',false,'Missing genesis-bound enrollment proof and vault receipt');
    }
    return decide('verify-enrollment-ui-and-wallet-provider',true,'Immutable native deployment, scoped enrollment proofs, recovery, cancellation, replay denial, Wallet Standard and native CLI signed submissions confirmed');
  }
  const install = run('npm', ['ci','--ignore-scripts','--no-audit','--no-fund'], 180000);
  if (install.status !== 0) {
    console.error(install.error || install.stderr);
    return decide('repair-install', false, 'Locked SDK installation failed');
  }
  const suite = run(process.execPath, ['--test','--test-reporter=tap'], 120000);
  console.log(suite.stdout);
  if (suite.stderr || suite.error) console.error(suite.error || suite.stderr);
  const passed = Number(suite.stdout?.match(/^# pass (\d+)$/m)?.[1] || 0);
  if (suite.status !== 0 || passed < 18 || !/^# skipped 0$/m.test(suite.stdout) ||
      !/^# todo 0$/m.test(suite.stdout) || !/^ok \d+ - SDK transaction signatures gate submission/m.test(suite.stdout)) {
    return decide('repair-sdk', false, 'Missing or failing Sui regression coverage');
  }
  const runner = existsSync(new URL('./localnet.mjs', import.meta.url));
  return decide(runner ? 'verify-localnet' : 'implement-localnet', true,
    passed + ' offline tests passed. Ledger, recovery policy and UI remain unverified by this check.');
}
check();
