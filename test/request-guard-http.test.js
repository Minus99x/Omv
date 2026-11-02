import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateOperatorToken } from '../src/api/request-guard.js';

process.env.OMEGAVAULT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omv-http-boundary-'));
const { createOmegaVaultServer } = await import('../src/server.js');

const owner = '0x' + '11'.repeat(20);
const destination = '0x' + '22'.repeat(20);
const contact = '0x' + '33'.repeat(20);
const payload = JSON.stringify({ chainId: 'ethereum', owner, rescueDestination: destination,
  trustedContacts: [contact], threshold: 1, inactivityDays: 30 });

function httpCall(port, { url = '/api/vaults', method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path: url,
      headers: { host: '127.0.0.1:' + port, ...headers }
    }, res => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('reject DNS rebinding Host headers without treating public vaults as authoritative', async t => {
  const server = createOmegaVaultServer({ operatorToken: null });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  assert.equal((await httpCall(port, {url:'/api/health'})).status, 200);
  for (const host of ['attacker.example:' + port, '127.0.0.1:1', 'user@127.0.0.1:' + port]) {
    const response = await httpCall(port, { url:'/api/health', headers:{ host } });
    assert.ok([400,403].includes(response.status), host + ' must fail closed');
  }
});

test('mutating requests enforce JSON, same-site fetch metadata, and same-origin checks', async t => {
  const server = createOmegaVaultServer({ operatorToken: null });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const headers = { 'content-type': 'application/json' };
  const request = opts => httpCall(port, { method: 'POST', body:payload, headers, ...opts });
  assert.equal((await request({headers:{...headers,'origin':'https://attacker.example'}})).status,403);
  assert.equal((await request({headers:{...headers,'origin':'null'}})).status,403);
  assert.equal((await request({headers:{...headers,'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await request({headers:{...headers,'referer':'https://attacker.example/page'}})).status,403);
  assert.equal((await request({headers:{'content-type':'text/plain'}})).status,415);
  const accepted = await request({headers:{...headers,origin:'http://127.0.0.1:'+port}});
  assert.equal(accepted.status,201);
  assert.equal(accepted.body.vault.owner.toLowerCase(),owner);
});

test('operator API token is rejected on mismatch, never returned, and protects vault reads and writes', async t => {
  const token = '0123456789abcdef'.repeat(4);
  assert.equal(validateOperatorToken(token), token);
  assert.throws(() => validateOperatorToken('short'), /32–256/);
  const server = createOmegaVaultServer({operatorToken:token});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  assert.equal((await httpCall(port,{url:'/api/config'})).body.operatorApiTokenRequired,true);
  assert.equal((await httpCall(port)).status,401);
  const mismatch = await httpCall(port, {headers:{'x-omegavault-operator-token':token.slice(0,-1)+'x'}});
  assert.equal(mismatch.status,401);
  assert.equal(JSON.stringify(mismatch).includes(token),false);
  assert.equal((await httpCall(port, {headers:{'x-omegavault-operator-token':token}})).status,200);
  assert.equal((await httpCall(port, {method:'POST',body:payload,headers:{'content-type':'application/json'}})).status,401);
  assert.equal((await httpCall(port, {method:'POST',body:payload,headers:{
    'content-type':'application/json','x-omegavault-operator-token':token
  }})).status,201);
});
