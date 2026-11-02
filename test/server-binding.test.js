import test from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackBindHost, resolveServerBindHost } from '../src/api/server-binding.js';

test('test server binds loopback by default, including with unrelated env settings', () => {
  assert.equal(resolveServerBindHost({}), '127.0.0.1');
  assert.equal(resolveServerBindHost({ NODE_ENV: 'development' }), '127.0.0.1');
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    assert.ok(isLoopbackBindHost(host));
    assert.equal(resolveServerBindHost({ OMEGAVAULT_BIND_HOST: host }), host);
  }
});

test('non-loopback binding fails closed without exact unsafe-LAN acknowledgement', () => {
  for (const host of ['0.0.0.0', '::', '192.168.1.10', '10.0.0.2', 'example.org']) {
    assert.equal(isLoopbackBindHost(host), false);
    for (const ack of [undefined, '', 'yes', 'true', 'I_ACCEPT_UNAUTHENTICATED_HTT']) {
      assert.throws(() => resolveServerBindHost({
        OMEGAVAULT_BIND_HOST: host,
        OMEGAVAULT_ENABLE_UNSAFE_LAN: ack
      }), /refuses non-loopback HTTP binding/);
    }
    assert.equal(resolveServerBindHost({
      OMEGAVAULT_BIND_HOST: host,
      OMEGAVAULT_ENABLE_UNSAFE_LAN: 'I_ACCEPT_UNAUTHENTICATED_HTTP',
      OMEGAVAULT_OPERATOR_TOKEN: '0123456789abcdef'.repeat(4)
    }), host);
  }
});

test('empty explicit bind host fails rather than silently exposing the server', () => {
  for (const value of ['', '  ']) {
    assert.throws(() => resolveServerBindHost({ OMEGAVAULT_BIND_HOST: value }), /must not be empty/);
  }
});

test('LAN acknowledgement alone cannot expose an unauthenticated mutating API', () => {
  assert.throws(() => resolveServerBindHost({
    OMEGAVAULT_BIND_HOST: '0.0.0.0',
    OMEGAVAULT_ENABLE_UNSAFE_LAN: 'I_ACCEPT_UNAUTHENTICATED_HTTP'
  }), /requires OMEGAVAULT_OPERATOR_TOKEN/);
  assert.throws(() => resolveServerBindHost({
    OMEGAVAULT_BIND_HOST: '0.0.0.0',
    OMEGAVAULT_ENABLE_UNSAFE_LAN: 'I_ACCEPT_UNAUTHENTICATED_HTTP',
    OMEGAVAULT_OPERATOR_TOKEN: 'short'
  }), /32–256 character/);
});
