// Native OP-derived execution client, local dev consensus only; no rollup settlement claim.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,openSync,closeSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {Wallet,Transaction,verifyMessage,parseEther} from 'ethers';
const [kind,binary,genesisPath,work,loader,lib]=process.argv.slice(2);
assert.ok(['optimism','base'].includes(kind)&&binary&&genesisPath&&work);
assert.ok(kind==='optimism'?loader&&lib:!loader&&!lib);
const interfaces=readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim());
assert.deepEqual(interfaces,['lo']);
assert.ok(readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).every(l=>l.split(/\s+/)[0]==='lo'));
assert.ok(readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n').every(l=>!l||l.trim().split(/\s+/).at(-1)==='lo'));
const genesis=JSON.parse(readFileSync(genesisPath,'utf8'));
const chainId=kind==='optimism'?19881n:19883n;
assert.equal(BigInt(genesis.config.chainId),chainId);
assert.ok(genesis.config.optimism && genesis.config.bedrockBlock===0);
assert.ok(Object.keys(genesis.alloc).length>2000);
const port=kind==='optimism'?28548:28549, url='http://127.0.0.1:'+port;
mkdirSync(work,{mode:0o700});
const log=openSync(work+'/node.log','wx',0o600);
const args=['node','--dev','--chain',genesisPath,'--datadir',work+'/db','--disable-discovery','--disable-tx-gossip','--ipcdisable','--addr','127.0.0.1','--port','0','--http','--http.addr','127.0.0.1','--http.port',String(port),'--http.api','eth,net,web3','--authrpc.addr','127.0.0.1','--authrpc.port',String(port+100),'--dev.block-time','1s','--log.stdout.filter','info'];
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toLowerCase().endsWith('_proxy')));
const proc=spawn(loader||binary,loader?['--library-path',lib,binary,...args]:args,{env,stdio:['ignore',log,log]});
let error;proc.on('error',e=>{error=e});
const exited=once(proc,'exit');exited.catch(()=>{});
let id=0;
const rpc=async(method,params=[])=>{
 const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(5000)});
 const b=await response.json();if(b.error)throw Error(b.error.message);assert.ok('result' in b);return b.result;
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,predicate,ms=40000){const end=Date.now()+ms;let last;while(Date.now()<end){if(error)throw error;if(proc.exitCode!==null)throw Error('node exited '+proc.exitCode);try{last=await fn();if(predicate(last))return last;}catch(e){last=e;}await pause(300);}throw Error('timeout: '+String(last));}
const balance=async a=>BigInt(await rpc('eth_getBalance',[a,'latest']));
const receipt=async hash=>poll(()=>rpc('eth_getTransactionReceipt',[hash]),v=>!!v);
async function deny(raw,match,label){try{await rpc('eth_sendRawTransaction',[raw]);}catch(e){assert.match(e.message,match,label);return e.message;}assert.fail(label+' admitted');}
try {
 await poll(()=>rpc('eth_chainId'),v=>BigInt(v)===chainId);
 assert.equal(BigInt(await rpc('net_peerCount')),0n);
 const genesisHash=(await rpc('eth_getBlockByNumber',['0x0',false])).hash;
 const l1BlockAddress='0x4200000000000000000000000000000000000015';
 assert.notEqual(await rpc('eth_getCode',[l1BlockAddress,'latest']),'0x');
 const owner=Wallet.createRandom(),recipient=Wallet.createRandom(),outsider=Wallet.createRandom();
 // Upstream genesis funds local development account, never use this mnemonic on a live chain.
 const faucet=Wallet.fromPhrase('test test test test test test test test test test test junk');
 const baseGas=BigInt(await rpc('eth_gasPrice'));
 const rawFund=await faucet.signTransaction({type:0,chainId,nonce:Number(BigInt(await rpc('eth_getTransactionCount',[faucet.address,'latest']))),to:owner.address,value:parseEther('1'),gasPrice:baseGas*2n,gasLimit:100000n});
 const fund=await receipt(await rpc('eth_sendRawTransaction',[rawFund]));assert.equal(fund.status,'0x1');
 const before=await balance(recipient.address);
 const challenge=['OmegaVault Phase A isolated OP-derived EL ownership',kind,genesisHash,randomBytes(32).toString('hex')].join('|');
 const proof=await owner.signMessage(challenge);assert.equal(verifyMessage(challenge,proof),owner.address);assert.notEqual(verifyMessage(challenge+'!',proof),owner.address);assert.notEqual(verifyMessage(challenge,proof),outsider.address);
 const spec={type:0,chainId,nonce:0,to:recipient.address,value:parseEther('0.1'),gasPrice:BigInt(await rpc('eth_gasPrice'))*2n,gasLimit:100000n};
 const wrongChain=await deny(await owner.signTransaction({...spec,chainId:chainId+1n}),/chain id|invalid sender|chain ID/i,'wrong chain');
 const wrongSigner=await deny(await outsider.signTransaction(spec),/insufficient funds/i,'unfunded signer');
 assert.equal(await balance(recipient.address),before);
 const raw=await owner.signTransaction(spec),tx=Transaction.from(raw);assert.equal(tx.from,owner.address);assert.equal(tx.to,recipient.address);
 const hash=await rpc('eth_sendRawTransaction',[raw]);assert.equal(hash,tx.hash);
 const confirmed=await receipt(hash);assert.equal(confirmed.status,'0x1');assert.equal(await balance(recipient.address)-before,spec.value);
 const replay=await deny(raw,/nonce too low|already known|already imported/i,'replay');assert.equal(await balance(recipient.address)-before,spec.value);
 console.log('OMEGAVAULT_OP_EL '+JSON.stringify({kind,chainId:String(chainId),genesisHash,transactionHash:hash,blockHash:confirmed.blockHash,blockNumber:confirmed.blockNumber,recipientWei:String(spec.value),nativeL1BlockPredeploy:true,ownerProof:true,wrongChainRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,peerCount:0,pairedL1Consensus:false}));
}finally{proc.kill('SIGTERM');await Promise.race([exited.catch(()=>{}),pause(10000)]);if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGKILL');closeSync(log);}
