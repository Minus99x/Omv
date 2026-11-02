import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const install = readFileSync(new URL('../scripts/install-aiken-verified.sh', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/dev-verification.yml', import.meta.url), 'utf8');

test('vulnerable npm Aiken installer and its shrinkwrap dependency tree are absent', () => {
  assert.equal(pkg.devDependencies?.['@aiken-lang/aiken'], undefined);
  assert.equal(lock.packages[''].devDependencies?.['@aiken-lang/aiken'], undefined);
  assert.equal(Object.keys(lock.packages).filter(path => path.startsWith('node_modules/@aiken-lang/aiken')).length, 0);
});

test('pinned release archive has checksum validation before safe single-file extraction', () => {
  assert.match(install, /c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13/);
  assert.match(install, /faea24b60ca753c3efe65ff1bd1db62622088575e1702349c5b84a75ab26b4bc/);
  assert.match(install, /sha256sum --check/);
  assert.match(install, /--proto-redir '=https'/);
  assert.match(install, /tar\.extractfile\(/);
  assert.doesNotMatch(install, /curl[^\\n]*\\|\\s*(?:sh|bash)/);
  assert.doesNotMatch(install, /tar\\s+[-x]/);
});

test('CI verifies compiler without running npm lifecycle scripts, scans all dependencies', () => {
  assert.match(pkg.scripts['check:cardano'], /aiken fmt --check/);
  assert.doesNotMatch(pkg.scripts['check:cardano'], /node_modules\/\.bin\/aiken/);
  assert.match(workflow, /Install checksum-verified Aiken binary for Cardano compiler checks/);
  assert.match(workflow, /name: Verified Aiken 1\\.1\\.24 compiler binary/);
  assert.match(workflow, /bash scripts\\/install-aiken-verified\\.sh/);
  assert.doesNotMatch(workflow, /^\\s+- run: npm ci\\s*$/m);
  assert.match(workflow, /npm audit --audit-level=high/);
  assert.doesNotMatch(workflow, /npm audit --omit=dev/);
});
