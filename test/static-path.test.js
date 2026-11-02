import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveStaticFile } from '../src/api/static-path.js';

test('static serving rejects encoded sibling traversal and outside symlinks', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omv-static-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pub = path.join(root, 'public');
  const sibling = path.join(root, 'public-other');
  fs.mkdirSync(pub);
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(pub, 'index.html'), 'synthetic public data');
  fs.writeFileSync(path.join(sibling, 'fixture.txt'), 'synthetic non-public data');
  assert.equal(resolveStaticFile(pub, '/'), path.join(pub, 'index.html'));
  assert.equal(resolveStaticFile(pub, '/index.html'), path.join(pub, 'index.html'));
  for (const pathname of ['/..%2fpublic-other/fixture.txt', '/%2e%2e%2fpublic-other/fixture.txt', '/%00', '/%zz']) {
    assert.throws(() => resolveStaticFile(pub, pathname));
  }
  fs.symlinkSync(path.join(sibling, 'fixture.txt'), path.join(pub, 'linked.txt'));
  assert.throws(() => resolveStaticFile(pub, '/linked.txt'), /symlink escapes/);
});
