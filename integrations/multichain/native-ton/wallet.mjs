// Local disposable TON Wallet V4 R2 infrastructure glue. No recovery policy.
import { readFileSync } from 'node:fs';
import { WalletContractV4 } from '@ton/ton';
import { keyPairFromSeed } from '@ton/crypto';
import { Address, beginCell, external, internal, SendMode, storeMessage, toNano } from '@ton/core';
const req = JSON.parse(readFileSync(0, 'utf8'));
const key = keyPairFromSeed(Buffer.from(req.seed, 'hex'));
const wallet = WalletContractV4.create({workchain: 0, publicKey: key.publicKey});
if (req.op === 'init') {
  console.log(JSON.stringify({address:wallet.address.toRawString(), code:wallet.init.code.toBoc().toString('base64'), data:wallet.init.data.toBoc().toString('base64')}));
} else if (req.op === 'transfer') {
  const signer = req.wrongSeed ? keyPairFromSeed(Buffer.from(req.wrongSeed, 'hex')) : key;
  const body = wallet.createTransfer({seqno:req.seqno, secretKey:signer.secretKey, timeout:req.timeout, sendMode:SendMode.PAY_GAS_SEPARATELY, messages:[internal({to:Address.parseRaw(req.recipient),value:toNano('0.1'),bounce:false})]});
  const message = beginCell().store(storeMessage(external({to:wallet.address,body}))).endCell();
  console.log(JSON.stringify({boc:message.toBoc().toString('base64'),hash:message.hash().toString('hex')}));
} else throw Error('unknown operation');
