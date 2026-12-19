// Native Avalanche C-Chain local network; Phase A basic transfer, not recovery.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JsonRpcProvider, Wallet, Transaction, verifyMessage, parseEther, decodeBase58, toBeHex, dataSlice, sha256} from 'ethers';

const base = 'http://127.0.0.1:19650';
const rpc = new JsonRpcProvider(base + '/ext/bc/C/rpc', 43112, {staticNetwork: true});
const request = (method, params = []) => rpc.send(method, params);
const info = async (method, params = {}) => {
  const response = await fetch(base + '/ext/info', {method:'POST', headers: {'content-type':'application/json'}, body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.ok(response.ok);
  const body = await response.json();
  assert.ok(body.result, method + ' failed');
  return body.result;
};
const balance = async address => BigInt(await request('eth_getBalance', [address,'latest']));
const deny = async (bytes, expected, label) => {
  try { await request('eth_sendRawTransaction', [bytes]); }
  catch (error) {
    const reason = error.info?.error?.message ?? error.error?.message ?? error.shortMessage ?? '';
    assert.match(reason, expected, label);
    return reason;
  }
  assert.fail(label + ': unexpectedly admitted');
};
const confirm = async (hash, signer, recipient, value) => {
  const receipt = await rpc.waitForTransaction(hash,1,45_000);
  assert.equal(receipt.status,1);
  const tx = await request('eth_getTransactionByHash',[hash]);
  const block = await request('eth_getBlockByHash',[receipt.blockHash,false]);
  assert.equal(tx.from.toLowerCase(),signer.toLowerCase());
  assert.equal(tx.to.toLowerCase(),recipient.toLowerCase());
  assert.equal(BigInt(tx.value),value);
  assert.ok(block.transactions.includes(hash));
  return receipt;
};
try {
  assert.equal(BigInt(await request('eth_chainId')),43112n);
  assert.equal(String((await info('info.getNetworkID')).networkID),'12345');
  assert.equal((await info('info.isBootstrapped',{chain:'C'})).isBootstrapped,true);
  assert.equal((await info('info.peers')).peers.length,0);
  const genesis = (await request('eth_getBlockByNumber',['0x0',false])).hash;
  assert.equal(genesis,'0xa8ba8fe99b2affb0ed27d0d8c825f6292c3c6f5eb9d53707504bea02ac9c1a9b');
  // Only the official public local genesis funding fixture. Never accept a user
  // key or a live network. Source file SHA256 independently checked by launcher.
  const source = readFileSync(process.argv[2],'utf8');
  const encoded = source.match(/EWOQKeyStr\s*=\s*"([1-9A-HJ-NP-Za-km-z]+)"/)?.[1];
  assert.ok(encoded);
  const bytes = toBeHex(decodeBase58(encoded),36), key = dataSlice(bytes,0,32);
  assert.equal(dataSlice(sha256(key),28),dataSlice(bytes,32));
  const faucet = new Wallet(key);
  assert.equal(faucet.address,'0x8db97C7cEcE249c2b98bDC0226Cc4C2A57BF52FC');
  const owner=Wallet.createRandom(), recipient=Wallet.createRandom(), outsider=Wallet.createRandom();
  const challenge=['OmegaVault Phase A ownership','avalanche-local-c-chain',genesis,randomBytes(32).toString('hex')].join('|');
  const proof=await owner.signMessage(challenge);
  assert.equal(verifyMessage(challenge,proof),owner.address);
  assert.notEqual(verifyMessage(challenge,proof),outsider.address);
  assert.notEqual(verifyMessage(challenge+'|tamper',proof),owner.address);
  const make = async (signer,to,value) => ({type:0,chainId:43112,nonce:Number(BigInt(await request('eth_getTransactionCount',[signer.address,'latest']))),to,value,gasLimit:21000n,gasPrice:BigInt(await request('eth_gasPrice'))});
  const rawFunding=await faucet.signTransaction(await make(faucet,owner.address,parseEther('2')));
  const funding=await request('eth_sendRawTransaction',[rawFunding]);
  await confirm(funding,faucet.address,owner.address,parseEther('2'));
  assert.equal(await balance(owner.address),parseEther('2'));
  const before=await balance(recipient.address);
  const spec=await make(owner,recipient.address,parseEther('1'));
  const wrongChain=await deny(await owner.signTransaction({...spec,chainId:43113}),/chain id|invalid sender/i,'incorrect chain');
  const wrongSigner=await deny(await outsider.signTransaction({...spec,nonce:0}),/insufficient funds/i,'unfunded signer');
  assert.equal(await balance(recipient.address),before);
  const raw=await owner.signTransaction(spec);
  const decoded=Transaction.from(raw);
  assert.equal(decoded.from,owner.address);
  assert.equal(decoded.to,recipient.address);
  assert.equal(decoded.chainId,43112n);
  assert.equal(decoded.value,spec.value);
  const hash=await request('eth_sendRawTransaction',[raw]);
  assert.equal(hash,decoded.hash);
  const receipt=await confirm(hash,owner.address,recipient.address,spec.value);
  assert.equal((await balance(recipient.address))-before,spec.value);
  const replay=await deny(raw,/nonce too low|already known|already accepted/i,'confirmed replay');
  assert.equal((await balance(recipient.address))-before,spec.value);
  assert.equal((await info('info.peers')).peers.length,0);
  console.log('OMEGAVAULT_PHASE_A_AVALANCHE '+JSON.stringify({network:'Avalanche C-Chain',runtime:await info('info.getNodeVersion'),networkId:12345,chainId:43112,genesis,funding,transactionHash:hash,blockHash:receipt.blockHash,blockNumber:receipt.blockNumber,status:receipt.status,recipientWei:spec.value.toString(),ownerProof:true,wrongOwnerRejected:true,tamperedChallengeRejected:true,wrongChainRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,peerCount:0}));
} catch(error) {
  console.error('Integration failed:', error.code ?? error.name, error.shortMessage ?? error.message?.split('\n')[0]);
  process.exitCode=1;
} finally {rpc.destroy();}
