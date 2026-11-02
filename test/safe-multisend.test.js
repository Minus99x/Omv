import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { decodeSafeMultiSend, inspectSafeMultiSend } from '../src/chains/evm/safe-multisend.js';

// Independent synthetic byte layout using Buffer, following Safe's packed format.
const uint = n => Buffer.from(BigInt(n).toString(16).padStart(64, '0'), 'hex');
const record = (op, address, value, data = Buffer.alloc(0)) => Buffer.concat([
  Buffer.from([op]), Buffer.from(address.repeat(20), 'hex'), uint(value), uint(data.length), data
]);
function wrap(payload) {
  return '0x' + Buffer.concat([Buffer.from('8d80ff0a', 'hex'), uint(32), uint(payload.length), payload,
    Buffer.alloc((32 - payload.length % 32) % 32)]).toString('hex');
}
const batch = wrap(Buffer.concat([record(0, '11', 2n ** 200n, Buffer.from('abcd', 'hex')), record(1, '22', 0)]));

test('decodes every batch member without losing uint256 precision and flags delegatecall', () => {
  const report = inspectSafeMultiSend(batch);
  assert.deepEqual(report.transactions, [
    {operation: 0, to: '0x' + '11'.repeat(20), value: (2n ** 200n).toString(), data: '0xabcd'},
    {operation: 1, to: '0x' + '22'.repeat(20), value: '0', data: '0x'}
  ]);
  assert.deepEqual(report.delegateCallIndexes, [1]);
  assert.equal(report.transactionSubmissionAuthorized, false);
  assert.equal(report.recoveryEligibilityVerified, false);
  assert.throws(() => report.transactions.push({}), TypeError);
  assert.throws(() => { report.transactions[0].to = 'other'; }, TypeError);
});

test('empty batch is valid syntax and grants no authority', () => {
  assert.deepEqual(decodeSafeMultiSend(wrap(Buffer.alloc(0))), []);
  assert.equal(inspectSafeMultiSend(wrap(Buffer.alloc(0))).transactionSubmissionAuthorized, false);
});

test('rejects malformed ABI, aliases, trailing bytes and nonzero padding', () => {
  const bad = [null, '', '0x1', batch.slice(2), '0xzz', batch.replace('8d80ff0a', '00000000'),
    batch.slice(0, 10) + uint(64).toString('hex') + batch.slice(74),
    batch.slice(0, 74) + 'ff'.repeat(32) + batch.slice(138),
    batch + '00'.repeat(32), batch.slice(0, -2), batch.slice(0, -2) + '01'];
  for (const value of bad) assert.throws(() => decodeSafeMultiSend(value));
});

test('rejects truncated packed headers and data instead of silently hiding operations', () => {
  for (let length = 1; length < 85; length++) {
    assert.throws(() => decodeSafeMultiSend(wrap(Buffer.alloc(length))), /header/);
  }
  const header = record(0, '11', 0);
  uint(2n ** 255n).copy(header, 53);
  assert.throws(() => decodeSafeMultiSend(wrap(header)), /transaction data/);
  assert.throws(() => decodeSafeMultiSend(wrap(record(2, '11', 0))), /operation/);
});

test('bounds untrusted inspection work', () => {
  assert.throws(() => decodeSafeMultiSend('0x' + '00'.repeat(1024 * 1024 + 1)), /at most/);
  assert.throws(() => decodeSafeMultiSend(wrap(Buffer.concat(Array(1001).fill(record(0, '11', 0))))), /Too many/);
});

test('preserves nested calldata as opaque rather than declaring it safe', () => {
  const report = inspectSafeMultiSend(wrap(record(0, '33', 0, Buffer.from(batch.slice(2), 'hex'))));
  assert.equal(report.transactions[0].data, batch);
  assert.match(report.caveat, /Inner calldata is opaque/);
  assert.equal(report.recoveryEligibilityVerified, false);
});

test('offline CLI prints inspection and fails closed for malformed input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omv-safe-'));
  try {
    const file = join(dir, 'public.hex');
    writeFileSync(file, batch + '\n');
    const script = new URL('../scripts/inspect-safe-multisend.js', import.meta.url);
    const run = () => spawnSync(process.execPath, [script.pathname, file], {encoding:'utf8'});
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(ok.stdout).delegateCallIndexes, [1]);
    writeFileSync(file, '0xdeadbeef');
    const bad = run();
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
  } finally { rmSync(dir, {recursive:true, force:true}); }
});
