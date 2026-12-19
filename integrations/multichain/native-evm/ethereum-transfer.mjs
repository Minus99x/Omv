// Phase A: ordinary Ethereum native account/transaction integration, no recovery policy.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { JsonRpcProvider, Wallet, Transaction, verifyMessage, parseEther } from 'ethers';

const url = 'http://127.0.0.1:18545';
const rpc = new JsonRpcProvider(url, 1337, { staticNetwork: true });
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
  assert.equal(BigInt(await request('eth_chainId')), 1337n);
  assert.equal(BigInt(await request('net_peerCount')), 0n);
  const genesis = (await request('eth_getBlockByNumber', ['0x0', false])).hash;
  const [faucet] = await request('eth_accounts');
  assert.ok(faucet);
  const owner = Wallet.createRandom(), recipient = Wallet.createRandom(), outsider = Wallet.createRandom();
  const challenge = ['OmegaVault Phase A ownership', 'ethereum-geth-dev', genesis, randomBytes(32).toString('hex')].join('|');
  const proof = await owner.signMessage(challenge);
  assert.equal(verifyMessage(challenge, proof), owner.address);
  assert.notEqual(verifyMessage(challenge, proof), outsider.address);
  assert.notEqual(verifyMessage(challenge + '|changed', proof), owner.address);
  const funding = await request('eth_sendTransaction', [{from: faucet, to: owner.address, value: '0x' + parseEther('2').toString(16)}]);
  const funded = await rpc.waitForTransaction(funding, 1, 30_000);
  assert.equal(funded.status, 1);
  assert.equal(await balance(owner.address), parseEther('2'));
  const pre = await balance(recipient.address);
  const nonce = Number(BigInt(await request('eth_getTransactionCount', [owner.address, 'latest'])));
  const gasPrice = BigInt(await request('eth_gasPrice'));
  const spec = { type: 0, chainId: 1337, nonce, to: recipient.address, value: parseEther('1'), gasLimit: 21000n, gasPrice };
  const wrongChain = await deny(await owner.signTransaction({...spec, chainId: 1338}), /chain id|chain ID|invalid sender/i, 'wrong chain');
  const wrongSigner = await deny(await outsider.signTransaction({...spec, nonce: 0}), /insufficient funds/i, 'unfunded wrong signer');
  assert.equal(await balance(recipient.address), pre);
  const raw = await owner.signTransaction(spec);
  const decoded = Transaction.from(raw);
  assert.equal(decoded.from, owner.address);
  assert.equal(decoded.to, recipient.address);
  assert.equal(decoded.value, parseEther('1'));
  assert.equal(decoded.chainId, 1337n);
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
    network: 'Ethereum', runtime: await request('web3_clientVersion'), chainId: 1337, genesis, funding,
    transactionHash: sent, blockHash: receipt.blockHash, blockNumber: receipt.blockNumber, status: receipt.status,
    recipientWei: delta.toString(), ownerProof: true, wrongOwnerRejected: true, changedChallengeRejected: true,
    wrongChainRejected: wrongChain, wrongSignerRejected: wrongSigner, replayRejected: replay, peerCount: 0
  }));
} catch (error) {
  // Do not print RPC payloads (which may contain serialized signatures).
  console.error('Integration failed:', error.code ?? error.name, error.shortMessage ?? error.message?.split('\n')[0]);
  process.exitCode = 1;
} finally { rpc.destroy(); }
