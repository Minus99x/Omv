import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Static job-boundary guard. The workflow itself is executed by GitHub Actions;
// this test keeps later refactors from making unrelated chain verification depend
// on an early Cardano failure or accidentally bypassing failing security gates.
const workflow = readFileSync(new URL('../.github/workflows/dev-verification.yml', import.meta.url), 'utf8');

function jobBody(name) {
  const entries = [...workflow.matchAll(/^  ([a-z][a-z0-9-]*):\s*$/gm)];
  const index = entries.findIndex(entry => entry[1] === name);
  assert.ok(index >= 0, name + ' must remain an independent GitHub Actions job');
  const beginning = entries[index].index;
  const end = index + 1 < entries.length ? entries[index+1].index : workflow.length;
  return workflow.slice(beginning, end);
}

test('Cardano Scalus, Bitcoin and Stellar run independent jobs with no masked failures', () => {
  const commands = {
    'cardano-scalus-independent':['npm ci', 'scalus@1.3.0', 'npm run test:cardano:scalus'],
    'bitcoin-independent':['npm ci', 'npm run test:bitcoin-recovery', 'npm run test:bitcoin-native', 'npm run test:bitcoin-signet-cli'],
    'stellar-independent':['npm ci', 'npm run test:stellar-recovery', 'npm run test:stellar-native']
  };
  for (const [name, required] of Object.entries(commands)) {
    const body = jobBody(name);
    assert.doesNotMatch(body, /^\s+needs:/m, name + ' must not depend on another chain');
    assert.doesNotMatch(body, /^\s+continue-on-error:/m, name + ' may not mask a failing verification');
    assert.match(body, /runs-on:\s*ubuntu-latest/);
    for (const command of required) assert.ok(body.includes(command), name + ' must retain ' + command);
  }
});

test('existing complete OmegaVault verification remains a required, unmasked CI job', () => {
  assert.match(workflow, /push:[\s\S]*?branches:[\s\S]*?'dev\/\*\*'/);
  const body = jobBody('verify');
  for (const command of ['npm run test:cardano:scalus','npm run test:bitcoin-recovery',
    'npm run test:stellar-recovery','npm test','npm run check']) {
    assert.ok(body.includes(command), 'complete verification must retain ' + command);
  }
  assert.doesNotMatch(body, /^\s+continue-on-error:/m);
});

test('verification covers pull requests and audit branches without cross-branch cancellation', () => {
  assert.match(workflow, /^  pull_request:/m);
  assert.match(workflow, /'audit\/\*\*'/);
  assert.ok(workflow.includes('github.event.pull_request.number || github.ref'));
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /pull_request_target:/);
});

test('unsigned security regressions and runtime advisory gate are independent', () => {
  const body = jobBody('preuse-unsigned');
  assert.doesNotMatch(body, /^\s+(needs|continue-on-error):/m);
  for (const command of ['npm ci --ignore-scripts', 'npm run test:preuse-unsigned', 'npm audit --audit-level=high']) {
    assert.ok(body.includes(command));
  }
  for (const match of workflow.matchAll(/uses: (actions\/(?:checkout|setup-node))@([^\s]+)/g)) {
    assert.match(match[2], /^[a-f0-9]{40}$/);
  }
});

test('every development verification job uses patched Node 22 with no older fallback', () => {
  const jobs = ['preuse-unsigned', 'aiken-binary-independent', 'cardano-scalus-independent', 'bitcoin-independent',
    'stellar-independent', 'verify'];
  assert.equal((workflow.match(/node-version:\s*'22\.23\.4'/g) || []).length, jobs.length,
    'each job must pin the minimum patched Node 22 runtime');
  assert.doesNotMatch(workflow, /node-version:\s*'(?:22\.(?:0|[1-9]|1[0-9]|2[0-2])\.|22\.23\.[0-3])/);
  for (const name of jobs) {
    assert.match(jobBody(name), /node-version:\s*'22\.23\.4'/,
      name + ' must use the patched Node.js runtime');
  }
});
