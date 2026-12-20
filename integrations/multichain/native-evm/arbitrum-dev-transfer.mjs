// Phase A: native ArbOS development sequencer, intentionally without L1.
// Never claim rollup settlement or production Arbitrum execution.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Wallet, Transaction, verifyMessage, parseEther, Interface } from 'ethers';
const [nitro,work]=process.argv.slice(2);
assert.ok(nitro && work, 'usage: node arbitrum-dev-transfer.mjs VERIFIED_NITRO NEW_WORK_DIR');
const interfaces=readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim());
assert.deepEqual(interfaces,['lo']);
assert.ok(readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).every(l=>l.split(/\s+/)[0]==='lo'));
assert.ok(readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n').every(l=>!l||l.trim().split(/\s+/).at(-1)==='lo'));
mkdirSync(work,{mode:0o700});
const owner=Wallet.createRandom(), recipient=Wallet.createRandom(), outsider=Wallet.createRandom();
const chainId=412346n, url='http://127.0.0.1:28547';
const log=openSync(work+'/nitro.log','wx',0o600);
const args=['--chain.name=arb-dev-test','--init.dev-init','--init.empty=false','--init.dev-init-address='+owner.address,'--persistent.chain='+work+'/db','--persistent.global-config='+work+'/config','--http.addr=127.0.0.1','--http.port=28547','--http.api=eth,net,web3,arb','--ipc.path=','--node.sequencer','--execution.sequencer.enable','--node.dangerous.no-l1-listener','--node.dangerous.no-sequencer-coordinator','--node.parent-chain-reader.enable=false','--node.staker.enable=false','--node.batch-poster.enable=false','--node.block-validator.enable=false'];
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toLowerCase().endsWith('_proxy')));
const proc=spawn(nitro,args,{env,stdio:['ignore',log,log]});
let spawnError;proc.on('error',e=>{spawnError=e});
const exited=once(proc,'exit');exited.catch(()=>{});
let id=0;
const rpc=async(method,params=[])=>{
 const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(5000)});
 const body=await response.json();if(body.error)throw Error(body.error.message);assert.ok('result' in body);return body.result;
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,predicate,ms=60000){const end=Date.now()+ms;let last;while(Date.now()<end){if(spawnError)throw spawnError;if(proc.exitCode!==null)throw Error('Nitro exited '+proc.exitCode);try{last=await fn();if(predicate(last))return last;}catch(e){last=e;}await pause(300);}throw Error('timeout: '+String(last));}
const balance=async address=>BigInt(await rpc('eth_getBalance',[address,'latest']));
async function deny(raw,match,label){try {await rpc('eth_sendRawTransaction',[raw]);}catch(e){assert.match(e.message,match,label);return e.message;}assert.fail(label+' admitted');}
try {
 await poll(()=>rpc('eth_chainId'),v=>BigInt(v)===chainId);
 assert.equal(BigInt(await rpc('eth_chainId')),chainId);
 const genesis=(await rpc('eth_getBlockByNumber',['0x0',false])).hash;
 // ArbSys is the native ArbOS system precompile at 0x64.
 const arb=new Interface(['function arbOSVersion() view returns (uint256)','function arbChainID() view returns (uint256)']);
 const call=async name=>arb.decodeFunctionResult(name,await rpc('eth_call',[{to:'0x0000000000000000000000000000000000000064',data:arb.encodeFunctionData(name)},'latest']))[0];
 const arbOS=await call('arbOSVersion');assert.ok(arbOS>0n);assert.equal(await call('arbChainID'),chainId);
 const challenge=['OmegaVault Phase A local ArbOS ownership',genesis,randomBytes(32).toString('hex')].join('|');
 const proof=await owner.signMessage(challenge);assert.equal(verifyMessage(challenge,proof),owner.address);assert.notEqual(verifyMessage(challenge+'!',proof),owner.address);assert.notEqual(verifyMessage(challenge,proof),outsider.address);
 assert.ok(await balance(owner.address)>parseEther('1'));
 const before=await balance(recipient.address);
 const nonce=Number(BigInt(await rpc('eth_getTransactionCount',[owner.address,'latest'])));
 const spec={type:0,chainId,nonce,to:recipient.address,value:parseEther('0.1'),gasPrice:BigInt(await rpc('eth_gasPrice')),gasLimit:1_000_000n};
 const wrongChain=await deny(await owner.signTransaction({...spec,chainId:chainId+1n}),/chain id|invalid sender/i,'wrong chain');
 const wrongSigner=await deny(await outsider.signTransaction({...spec,nonce:0}),/insufficient funds/i,'unfunded signer');
 assert.equal(await balance(recipient.address),before);
 const raw=await owner.signTransaction(spec),decoded=Transaction.from(raw);assert.equal(decoded.from,owner.address);assert.equal(decoded.to,recipient.address);assert.equal(decoded.chainId,chainId);
 const hash=await rpc('eth_sendRawTransaction',[raw]);assert.equal(hash,decoded.hash);
 const receipt=await poll(()=>rpc('eth_getTransactionReceipt',[hash]),v=>!!v);
 assert.equal(receipt.status,'0x1');assert.equal(receipt.from.toLowerCase(),owner.address.toLowerCase());assert.equal(receipt.to.toLowerCase(),recipient.address.toLowerCase());
 assert.equal(await balance(recipient.address)-before,spec.value);
 const replay=await deny(raw,/nonce too low|already known|already imported/i,'replay');
 assert.equal(await balance(recipient.address)-before,spec.value);
 console.log('OMEGAVAULT_ARBITRUM_DEV '+JSON.stringify({chainId:String(chainId),arbOSVersion:String(arbOS),genesis,transactionHash:hash,blockHash:receipt.blockHash,blockNumber:receipt.blockNumber,recipientWei:String(spec.value),ownerProof:true,wrongChainRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,l1Settlement:false}));
}finally{proc.kill('SIGTERM');await Promise.race([exited.catch(()=>{}),pause(10000)]);if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGKILL');closeSync(log);}
