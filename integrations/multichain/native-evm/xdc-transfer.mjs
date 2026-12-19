// Phase A only: XDC XDPoS v2 disposable chain-specific transaction boundary.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { JsonRpcProvider, Wallet, Transaction, verifyMessage, parseEther } from 'ethers';

const chainId = 19880;
const rpc = new JsonRpcProvider('http://127.0.0.1:18547', chainId, { staticNetwork: true });
const request = (method, params = []) => rpc.send(method, params);
const balance = async address => BigInt(await request('eth_getBalance', [address, 'latest']));
const canonical = address => address.toLowerCase().replace(/^xdc/, '0x');
const deny = async (bytes, predicate, label) => {
  try { await request('eth_sendRawTransaction', [bytes]); }
  catch (error) {
    const reason = error.info?.error?.message ?? error.error?.message ?? error.shortMessage ?? '';
    assert.match(reason, predicate, label);
    return reason;
  }
  assert.fail(label + ': unexpectedly admitted transaction');
};
async function confirmed(hash) {
  for (let i = 0; i < 45; i++) {
    const receipt = await request('eth_getTransactionReceipt', [hash]);
    if (receipt && BigInt(await request('eth_blockNumber')) >= BigInt(receipt.blockNumber) + 2n) {
      assert.equal(BigInt(receipt.status), 1n);
      const block = await request('eth_getBlockByHash', [receipt.blockHash, false]);
      assert.ok(block.transactions.includes(hash));
      return receipt;
    }
    await sleep(1000);
  }
  assert.fail('no canonical receipt with two successor blocks');
}
try {
  assert.equal(BigInt(await request('eth_chainId')), BigInt(chainId));
  assert.equal(BigInt(await request('net_peerCount')), 0n);
  const genesis = (await request('eth_getBlockByNumber', ['0x0', false])).hash;
  const fixture = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  assert.equal(fixture.config.chainId, chainId);
  assert.equal(fixture.config.XDPoS.v2.switchBlock, 0);
  const faucet = new Wallet('0x' + readFileSync(process.argv[2], 'utf8').trim());
  assert.equal(fixture.extraData.slice(66, 106).toLowerCase(), faucet.address.slice(2).toLowerCase());
  const owner = Wallet.createRandom(), recipient = Wallet.createRandom(), outsider = Wallet.createRandom();
  const challenge = ['OmegaVault Phase A ownership', 'xdc-xdpos-v2-local', genesis, randomBytes(32).toString('hex')].join('|');
  const proof = await owner.signMessage(challenge);
  assert.equal(verifyMessage(challenge, proof), owner.address);
  assert.notEqual(verifyMessage(challenge, proof), outsider.address);
  assert.notEqual(verifyMessage(challenge + '|changed', proof), owner.address);
  const gasPrice = BigInt(await request('eth_gasPrice'));
  const fund = await faucet.signTransaction({type:0, chainId, nonce:Number(BigInt(await request('eth_getTransactionCount',[faucet.address,'latest']))), to:owner.address,value:parseEther('2'),gasLimit:21000n,gasPrice});
  const funding = await request('eth_sendRawTransaction', [fund]);
  await confirmed(funding);
  assert.equal(await balance(owner.address), parseEther('2'));
  const pre = await balance(recipient.address);
  const spec = {type:0, chainId, nonce:Number(BigInt(await request('eth_getTransactionCount',[owner.address,'latest']))), to:recipient.address,value:parseEther('1'),gasLimit:21000n,gasPrice};
  const wrongChain = await deny(await owner.signTransaction({...spec, chainId:chainId+1}), /chain id|chain ID|invalid sender/i, 'wrong chain');
  const wrongSigner = await deny(await outsider.signTransaction({...spec, nonce:0}), /insufficient funds/i, 'unfunded wrong signer');
  assert.equal(await balance(recipient.address), pre);
  const raw = await owner.signTransaction(spec);
  const decoded = Transaction.from(raw);
  assert.equal(decoded.from, owner.address);
  assert.equal(decoded.to, recipient.address);
  assert.equal(decoded.value, spec.value);
  assert.equal(decoded.chainId, BigInt(chainId));
  const hash = await request('eth_sendRawTransaction', [raw]);
  assert.equal(hash, decoded.hash);
  const receipt = await confirmed(hash);
  const tx = await request('eth_getTransactionByHash',[hash]);
  assert.equal(canonical(tx.from), owner.address.toLowerCase());
  assert.equal(canonical(tx.to), recipient.address.toLowerCase());
  assert.equal(BigInt(tx.value), spec.value);
  const delta = (await balance(recipient.address)) - pre;
  assert.equal(delta, spec.value);
  const replay = await deny(raw, /nonce too low|already known|known transaction/i, 'replayed confirmed transaction');
  assert.equal((await balance(recipient.address)) - pre, spec.value);
  assert.equal(BigInt(await request('net_peerCount')), 0n);
  console.log('OMEGAVAULT_PHASE_A_EVM ' + JSON.stringify({
    network:'XDC', runtime:await request('web3_clientVersion'), chainId, genesis, funding,
    transactionHash:hash, blockHash:receipt.blockHash, blockNumber:Number(BigInt(receipt.blockNumber)), status:Number(BigInt(receipt.status)),
    successorBlocks:2, recipientWei:delta.toString(), ownerProof:true, wrongOwnerRejected:true, changedChallengeRejected:true,
    wrongChainRejected:wrongChain, wrongSignerRejected:wrongSigner, replayRejected:replay, peerCount:0
  }));
} catch (error) {
  console.error('Integration failed:', error.code ?? error.name, error.shortMessage ?? error.message?.split('\n')[0]);
  process.exitCode = 1;
} finally { rpc.destroy(); }
