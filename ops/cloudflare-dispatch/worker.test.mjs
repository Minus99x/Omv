import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSlot, dispatch } from './worker.mjs';

test('accepts four exact UTC slots', () => {
  for (const minute of [11, 26, 41, 56]) {
    assert.equal(validateSlot(Date.UTC(2026, 10, 3, 12, minute)), new Date(Date.UTC(2026, 10, 3, 12, minute)).toISOString());
  }
});
test('rejects off-slot and seconds', () => {
  for (const time of [Date.UTC(2026, 10, 3, 12, 12), Date.UTC(2026, 10, 3, 12, 11, 1), NaN]) {
    assert.throws(() => validateSlot(time));
  }
});
test('dispatches main without exposing token', async () => {
  let called = 0;
  const slot = await dispatch({ GITHUB_DISPATCH_TOKEN: 'test-secret' }, Date.UTC(2026, 10, 3, 12, 11), async (url, options) => {
    called++;
    assert.equal(url, 'https://api.github.com/repos/Minus99x/Omv/actions/workflows/omegavault-hourly-engineering.yml/dispatches');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer test-secret');
    assert.deepEqual(JSON.parse(options.body), { ref: 'main' });
    return { status: 204 };
  });
  assert.equal(called, 1);
  assert.equal(slot, '2026-11-03T12:11:00.000Z');
});
test('fails closed without token or on GitHub rejection', async () => {
  await assert.rejects(dispatch({}, Date.UTC(2026, 10, 3, 12, 11), () => { throw Error('must not call'); }), /Missing/);
  await assert.rejects(dispatch({ GITHUB_DISPATCH_TOKEN: 'secret' }, Date.UTC(2026, 10, 3, 12, 11), async () => ({ status: 403 })), /HTTP 403/);
});
