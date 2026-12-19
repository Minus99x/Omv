// Phase A: ordinary BNB Smart Chain native account/transaction integration, no recovery policy.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JsonRpcProvider, Wallet, Transaction, verifyMessage, parseEther } from 'ethers';

const url = 'http://127.0.0.1:18546';
const rpc = new JsonRpcProvider(url, 714, { staticNetwork: true });
const request = (method, params = []) => rpc.send(method, params);
const balance = async address => BigInt(await request('eth_getBalance', [address, 'latest']));
const deny = async (bytes, predicate, label) => {
  try { await request('eth_sendRawTransaction', [bytes]); }
  catch (error) {
    const reason = error.info?.error?.message ?? error.error?.message ?? error.shortMessage ?? '';
    assert.match(reason, predicate, label);
    return reason;
  }
  assert.fail(label + ': unexpectedly admitted transaction');
};
try {
  assert.equal(BigInt(await request('eth_chainId')), 714n);
  assert.equal(BigInt(await request('net_peerCount')), 0n);
  const genesis = (await request('eth_getBlockByNumber', ['0x0', false])).hash;
  assert.equal(genesis,'0x24ee72b4b5ace8183dbd3979312a395f8f06a611582d0926ad6971a92f4c33f4');
  const faucet=await Wallet.fromEncryptedJson(readFileSync(process.argv[2],'utf8'),'');
  assert.equal(faucet.address,'0x59b02D4d2F94ea5c55230715a58EBb0b703bCD4B');
  const owner = Wallet.createRandom(), recipient = Wallet.createRandom(), outsider = Wallet.createRandom();
  const challenge = ['OmegaVault Phase A ownership', 'bsc-parlia-local', genesis, randomBytes(32).toString('hex')].join('|');
  const proof = await owner.signMessage(challenge);
  assert.equal(verifyMessage(challenge, proof), owner.address);
  assert.notEqual(verifyMessage(challenge, proof), outsider.address);
  assert.notEqual(verifyMessage(challenge + '|changed', proof), owner.address);
  const fundingRaw=await faucet.signTransaction({type:0,chainId:714,nonce:Number(BigInt(await request('eth_getTransactionCount',[faucet.address,'latest']))),to:owner.address,value:parseEther('2'),gasLimit:21000n,gasPrice:BigInt(await request('eth_gasPrice'))});
  const funding = await request('eth_sendRawTransaction',[fundingRaw]);
  const funded = await rpc.waitForTransaction(funding, 1, 30_000);
  assert.equal(funded.status, 1);
  assert.equal(await balance(owner.address), parseEther('2'));
  const pre = await balance(recipient.address);
  const nonce = Number(BigInt(await request('eth_getTransactionCount', [owner.address, 'latest'])));
  const gasPrice = BigInt(await request('eth_gasPrice'));
  const spec = { type: 0, chainId: 714, nonce, to: recipient.address, value: parseEther('1'), gasLimit: 21000n, gasPrice };
  const wrongChain = await deny(await owner.signTransaction({...spec, chainId: 715}), /chain id|chain ID|invalid sender/i, 'wrong chain');
  const wrongSigner = await deny(await outsider.signTransaction({...spec, nonce: 0}), /insufficient funds/i, 'unfunded wrong signer');
  assert.equal(await balance(recipient.address), pre);
  const raw = await owner.signTransaction(spec);
  const decoded = Transaction.from(raw);
  assert.equal(decoded.from, owner.address);
  assert.equal(decoded.to, recipient.address);
  assert.equal(decoded.value, parseEther('1'));
  assert.equal(decoded.chainId, 714n);
  const sent = await request('eth_sendRawTransaction', [raw]);
  assert.equal(sent, decoded.hash);
  const receipt = await rpc.waitForTransaction(sent, 1, 30_000);
  assert.equal(receipt.status, 1);
  const chainTx = await request('eth_getTransactionByHash', [sent]);
  const block = await request('eth_getBlockByHash', [receipt.blockHash, false]);
  assert.ok(block.transactions.includes(sent));
  assert.equal(chainTx.from.toLowerCase(), owner.address.toLowerCase());
  assert.equal(chainTx.to.toLowerCase(), recipient.address.toLowerCase());
  assert.equal(BigInt(chainTx.value), spec.value);
  const delta = (await balance(recipient.address)) - pre;
  assert.equal(delta, spec.value);
  const replay = await deny(raw, /nonce too low|already known/i, 'replayed confirmed transaction');
  assert.equal((await balance(recipient.address)) - pre, spec.value);
  assert.equal(BigInt(await request('net_peerCount')), 0n);
  console.log('OMEGAVAULT_PHASE_A_EVM ' + JSON.stringify({
    network: 'BNB Smart Chain', runtime: await request('web3_clientVersion'), chainId: 714, genesis, funding,
    transactionHash: sent, blockHash: receipt.blockHash, blockNumber: receipt.blockNumber, status: receipt.status,
    recipientWei: delta.toString(), ownerProof: true, wrongOwnerRejected: true, changedChallengeRejected: true,
    wrongChainRejected: wrongChain, wrongSignerRejected: wrongSigner, replayRejected: replay, peerCount: 0
  }));
} catch (error) {
  // Do not print RPC payloads (which may contain serialized signatures).
  console.error('Integration failed:', error.code ?? error.name, error.shortMessage ?? error.message?.split('\n')[0]);
  process.exitCode = 1;
} finally { rpc.destroy(); }
