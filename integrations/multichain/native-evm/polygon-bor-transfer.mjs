// Native Bor with upstream generated genesis and actual genesis validator.
// Paired mode requires actual Heimdall span and milestone confirmation; standalone is weaker.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync,openSync,closeSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {Wallet,Transaction,verifyMessage,parseEther} from 'ethers';
const [binary,genesisPath,disposableValidatorKey,work,mode]=process.argv.slice(2);
assert.ok(!mode||['paired','paired-policy'].includes(mode));
const paired=mode==='paired'||mode==='paired-policy';
assert.ok(binary&&genesisPath&&disposableValidatorKey&&work);
assert.deepEqual(readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()),['lo']);
assert.ok(readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).every(l=>l.split(/\s+/)[0]==='lo'));
assert.ok(readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n').every(l=>!l||l.trim().split(/\s+/).at(-1)==='lo'));
const genesis=JSON.parse(readFileSync(genesisPath,'utf8')), chainId=19884n;
assert.equal(BigInt(genesis.config.chainId),chainId);
assert.ok(genesis.config.bor);
const validator=new Wallet(readFileSync(disposableValidatorKey,'utf8').trim());
assert.ok(Object.keys(genesis.alloc).some(a=>a.toLowerCase().replace(/^0x/,'')===validator.address.toLowerCase().slice(2)));
mkdirSync(work,{mode:0o700});mkdirSync(work+'/keystore',{mode:0o700});
const password=randomBytes(32).toString('hex');
writeFileSync(work+'/password',password+'\n',{mode:0o600});
writeFileSync(work+'/keystore/validator',await validator.encrypt(password),{mode:0o600});
const log=openSync(work+'/node.log','wx',0o600),port=28550,url='http://127.0.0.1:'+port;
const args=['server','--chain',genesisPath,'--datadir',work,'--keystore',work+'/keystore','--mine','--miner.etherbase',validator.address,'--unlock',validator.address,'--password',work+'/password','--allow-insecure-unlock','--maxpeers','0','--nodiscover','--nat','none','--bind','127.0.0.1','--port','0','--ipcdisable','--http','--http.addr','127.0.0.1','--http.port',String(port),'--http.api','eth,net,web3,bor','--authrpc.addr','127.0.0.1','--authrpc.port',String(port+100),'--cache','128','--syncmode','full'];
let heimdallSpan=null;
if(paired){
 args.push('--bor.heimdall','http://127.0.0.1:1317','--bor.heimdallgRPC','127.0.0.1:9090');
 const response=await fetch('http://127.0.0.1:1317/bor/spans/0',{signal:AbortSignal.timeout(5000)});
 assert.ok(response.ok);
 heimdallSpan=(await response.json()).span;
 assert.ok(heimdallSpan);
 assert.equal(String(heimdallSpan.bor_chain_id),String(chainId));
 assert.ok(heimdallSpan.validator_set.validators.some(v=>v.signer.toLowerCase().replace(/^0x/,'')===validator.address.toLowerCase().slice(2)));
}else args.push('--bor.withoutheimdall');
const proc=spawn(binary,args,{env:{PATH:process.env.PATH,HOME:work},stdio:['ignore',log,log]});
let error;proc.on('error',e=>{error=e});const exited=once(proc,'exit');exited.catch(()=>{});
let id=0;
async function rpc(method,params=[]){const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(5000)});const b=await res.json();if(b.error)throw Error(b.error.message);assert.ok('result' in b);return b.result;}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,pred,ms=35000){const end=Date.now()+ms;let last;while(Date.now()<end){if(error)throw error;if(proc.exitCode!==null)throw Error('Bor exited '+proc.exitCode);try{last=await fn();if(pred(last))return last;}catch(e){last=e;}await pause(300);}throw Error('timeout: '+String(last));}
const balance=async a=>BigInt(await rpc('eth_getBalance',[a,'latest']));
const receipt=async h=>poll(()=>rpc('eth_getTransactionReceipt',[h]),v=>!!v);
async function deny(raw,match,label){try{await rpc('eth_sendRawTransaction',[raw]);}catch(e){assert.match(e.message,match,label);return e.message;}assert.fail(label+' admitted');}
try {
 await poll(()=>rpc('eth_chainId'),v=>BigInt(v)===chainId);
 await poll(()=>rpc('eth_blockNumber'),v=>BigInt(v)>0n);
 assert.equal(BigInt(await rpc('net_peerCount')),0n);
 const genesisHash=(await rpc('eth_getBlockByNumber',['0x0',false])).hash;
 for(const a of [genesis.config.bor.validatorContract,genesis.config.bor.stateReceiverContract]) assert.notEqual(await rpc('eth_getCode',[a,'latest']),'0x');
 if(mode==='paired-policy'){
  const policyPath=fileURLToPath(new URL('../evm-policy/native-ledger.mjs',import.meta.url));
  const {stdout}=await promisify(execFile)(process.execPath,[policyPath,'polygon',disposableValidatorKey,genesisPath],{timeout:600000,maxBuffer:2**20});
  const e=JSON.parse(stdout);assert.equal(e.genesis,genesisHash);assert.equal(e.chainId,Number(chainId));assert.equal(e.verified,true);
  const receipts=Object.values({...e.receipts,...e.denials});
  const last=Math.max(...receipts.map(x=>x.height));
  const m=await poll(async()=>{
   const response=await fetch('http://127.0.0.1:1317/milestones/latest',{signal:AbortSignal.timeout(5000)});
   if(!response.ok)return null;
   const body=await response.json();return body.milestone??body;
  },m=>m&&m.end_block!==undefined&&BigInt(m.end_block)>=BigInt(last),90000);
  const end=await rpc('eth_getBlockByNumber',['0x'+BigInt(m.end_block).toString(16),false]);
  const digest=/^(0x)?[0-9a-fA-F]{64}$/.test(m.hash)?'0x'+m.hash.replace(/^0x/,'').toLowerCase():'0x'+Buffer.from(m.hash,'base64').toString('hex');
  assert.equal(digest,end.hash.toLowerCase());
  for(const r of receipts){
   const b=await rpc('eth_getBlockByNumber',['0x'+BigInt(r.height).toString(16),false]);
   assert.equal(b.hash,r.block);assert(b.transactions.includes(r.hash));
  }
  e.pairedHeimdall=true;e.milestone={startBlock:String(m.start_block),endBlock:String(m.end_block),endHash:digest,allReceiptBlocksCanonical:true};e.l1CheckpointVerified=false;
  console.log('OMEGAVAULT_POLYGON_PHASE_B '+JSON.stringify(e));
 }else{
 const owner=Wallet.createRandom(),recipient=Wallet.createRandom(),other=Wallet.createRandom();
 const gasPrice=BigInt(await rpc('eth_gasPrice'))*2n;
 const fund=await validator.signTransaction({type:0,chainId,nonce:Number(BigInt(await rpc('eth_getTransactionCount',[validator.address,'latest']))),to:owner.address,value:parseEther('1'),gasPrice,gasLimit:21000n});
 assert.equal((await receipt(await rpc('eth_sendRawTransaction',[fund]))).status,'0x1');
 const before=await balance(recipient.address);
 const challenge=['OmegaVault Phase A isolated Polygon Bor ownership',genesisHash,randomBytes(32).toString('hex')].join('|');
 const proof=await owner.signMessage(challenge);assert.equal(verifyMessage(challenge,proof),owner.address);assert.notEqual(verifyMessage(challenge+'!',proof),owner.address);assert.notEqual(verifyMessage(challenge,proof),other.address);
 const spec={type:0,chainId,nonce:0,to:recipient.address,value:parseEther('0.1'),gasPrice:BigInt(await rpc('eth_gasPrice'))*2n,gasLimit:21000n};
 const wrongChain=await deny(await owner.signTransaction({...spec,chainId:chainId+1n}),/chain id|invalid sender/i,'wrong chain');
 const wrongSigner=await deny(await other.signTransaction(spec),/insufficient funds/i,'unfunded signer');
 assert.equal(await balance(recipient.address),before);
 const raw=await owner.signTransaction(spec),tx=Transaction.from(raw);assert.equal(tx.from,owner.address);assert.equal(tx.to,recipient.address);
 const hash=await rpc('eth_sendRawTransaction',[raw]);assert.equal(hash,tx.hash);
 const confirmed=await receipt(hash);assert.equal(confirmed.status,'0x1');assert.equal(await balance(recipient.address)-before,spec.value);
 const replay=await deny(raw,/nonce too low|already known|already imported/i,'replay');assert.equal(await balance(recipient.address)-before,spec.value);
 let milestone=null;
 if(paired){
  const m=await poll(async()=>{
   const response=await fetch('http://127.0.0.1:1317/milestones/latest',{signal:AbortSignal.timeout(5000)});
   if(!response.ok)return null;
   const body=await response.json();return body.milestone??body;
  },m=>m&&m.end_block!==undefined&&BigInt(m.end_block)>=BigInt(confirmed.blockNumber),60000);
  const nativeEnd=await rpc('eth_getBlockByNumber',['0x'+BigInt(m.end_block).toString(16),false]);
  const canonical=await rpc('eth_getBlockByNumber',[confirmed.blockNumber,false]);
  assert.equal(canonical.hash,confirmed.blockHash);
  // Heimdall's protobuf JSON can represent a hash as hex or base64 bytes.
  const digest=/^(0x)?[0-9a-fA-F]{64}$/.test(m.hash)?'0x'+m.hash.replace(/^0x/,'').toLowerCase():'0x'+Buffer.from(m.hash,'base64').toString('hex');
  assert.equal(digest,nativeEnd.hash.toLowerCase());
  milestone={startBlock:String(m.start_block),endBlock:String(m.end_block),endHash:digest,receiptBlockCanonical:true};
 }
 console.log('OMEGAVAULT_BOR '+JSON.stringify({chainId:String(chainId),genesisHash,transactionHash:hash,blockHash:confirmed.blockHash,blockNumber:confirmed.blockNumber,recipientWei:String(spec.value),nativeValidatorAndStateReceiver:true,genesisValidatorAuthorization:true,ownerProof:true,wrongChainRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,peerCount:0,pairedHeimdall:mode==='paired',heimdallSpanId:heimdallSpan?.id??null,milestone,l1CheckpointVerified:false}));
 }
} finally {proc.kill('SIGTERM');await Promise.race([exited.catch(()=>{}),pause(10000)]);if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGKILL');closeSync(log);}
