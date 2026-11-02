import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';

const root = new URL('../.github/workflows/', import.meta.url);

function patchedNode(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false; // floating and partial versions are unsafe
  const [major, minor, patch] = version.split('.').map(Number);
  if (major === 22) return minor > 23 || (minor === 23 && patch >= 4);
  if (major === 24) return minor > 22 || (minor === 22 && patch >= 1);
  if (major === 26) return minor > 12 || (minor === 12 && patch >= 1);
  return false; // require review before adding another runtime line
}

test('every OmegaVault GitHub workflow using Node has a patched, non-floating runtime', () => {
  let checked = 0;
  for (const name of readdirSync(root).filter(file => /\.ya?ml$/.test(file))) {
    const body = readFileSync(new URL(name, root), 'utf8');
    if (!/actions\/setup-node@/.test(body)) continue;
    const versions = [...body.matchAll(/node-version:\s*['"]?([^'"\s#]+)/g)].map(m => m[1]);
    assert.ok(versions.length > 0, name + ' must declare an explicit Node version');
    for (const version of versions) {
      assert.ok(patchedNode(version), name + ' uses unpatched/unreviewed Node ' + version);
    }
    assert.doesNotMatch(body, /actions\/setup-node@v\d+(?:\s|$)/m,
      name + ' must pin setup-node to an inspected upstream SHA');
    checked++;
  }
  assert.ok(checked >= 18, 'workflow security scan unexpectedly skipped most Node workflows');
});

test('development branch cannot reintroduce the retired duplicate Git-writer workflow', () => {
  assert.equal(
    existsSync(new URL('../.github/workflows/omegavault-hourly-engineering.yml', import.meta.url)),
    false,
    'the only authorized unattended writer is the separate SHA-pinned worker invoked by main'
  );
});
