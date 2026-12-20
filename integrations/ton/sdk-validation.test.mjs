// Integration-only regression for the pinned Zod security update. The loopback
// endpoint is a response fixture, not a blockchain, ledger, or receipt proof.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { TonClient, TonClient4, WalletContractV4, WalletContractV5R1 } from '@ton/ton';
import { keyPairFromSeed } from '@ton/crypto';
const require = createRequire(import.meta.url);
const address = WalletContractV4.create({workchain: 0, publicKey: keyPairFromSeed(randomBytes(32)).publicKey}).address;
const block = { workchain: -1, shard: '-9223372036854775808', seqno: 1, fileHash: 'file', rootHash: 'root' };
const blockRpc = { '@type': 'ton.blockIdExt', workchain: -1, shard: block.shard, seqno: 1, root_hash: 'root', file_hash: 'file' };
const rpcAccount = { balance: '100000000', state: 'active', data: '', code: '', last_transaction_id: {'@type': 'internal.transactionId', lt: '1', hash: 'hash'}, block_id: blockRpc, sync_utime: 1 };
const parsed = { address: address.toString(), lt: '1', hash: 'hash', prevTransaction: { lt: '0', hash: 'prev' }, time: 1, outMessagesCount: 0, oldStatus: 'active', newStatus: 'active', fees: '1', update: { oldHash: 'old', newHash: 'new' }, inMessage: null, outMessages: [], parsed: { seqno: 1, body: null, status: 'success', dest: address.toString(), kind: 'in', amount: '100000000', resolvedAddress: address.toString(), bounced: false, mentioned: [] }, operation: { address: address.toString(), items: [], op: { type: 'deposit', options: {memo: 'fixture'} } } };

test('pinned patched Zod works through both upstream TON HTTP clients', async () => {
  assert.equal(require('zod/package.json').version,'4.6.6');
  assert.equal(require('@ton/ton/package.json').version,'16.3.0');
  assert.equal(typeof WalletContractV5R1.create, 'function');
  let mode = 'valid';
  const seen = [];
  const server = createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push([req.method,req.url]);
    let data;
    if (req.method === 'POST' && req.url === '/jsonRPC') {
      const request = JSON.parse(body);
      assert.equal(request.method,'getAddressInformation');
      data = {ok:true,result:mode === 'bad-rpc' ? {...rpcAccount,balance:[]} : rpcAccount};
    } else if (req.method === 'GET' && req.url.includes('/tx/parsed/')) {
      const transaction = structuredClone(parsed);
      if (mode === 'bad-option') transaction.operation.op.options.memo = 12;
      if (mode === 'no-options') delete transaction.operation.op.options;
      data = {blocks:[block],transactions:[transaction]};
    } else if (req.method === 'GET' && req.url === '/block/latest') {
      data = mode === 'bad-block' ? null : {last:block,init:{fileHash:'file',rootHash:'root'},stateRootHash:'state',now:1};
    } else { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify(data));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  try {
    const client = new TonClient({endpoint: `${endpoint}/jsonRPC`});
    const client4 = new TonClient4({endpoint});
    assert.equal(await client.getBalance(address), 100000000n);
    assert.equal((await client4.getLastBlock()).last.seqno,1);
    const read = () => client4.getAccountTransactionsParsed(address,1n,Buffer.alloc(32));
    assert.deepEqual((await read()).transactions[0].operation.op.options,{memo:'fixture'});
    mode = 'no-options';
    assert.equal((await read()).transactions[0].operation.op.options,undefined);
    mode = 'bad-option';
    await assert.rejects(read,/Mailformed response/);
    mode = 'bad-rpc';
    await assert.rejects(client.getBalance(address),/Malformed response/);
    mode = 'bad-block';
    await assert.rejects(client4.getLastBlock(),/Mailformed response/);
    assert.equal(seen.length,7);
    console.log(JSON.stringify({zod:'4.6.6',ton:'16.3.0',loopbackRequests:seen.length,positive:['rpc balance','last block','parsed options','optional absent'],negative:['wrong record value type','wrong balance type','null block']}));
  } finally { await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
});
