// Phase A only: native Nitro + exact-tag L1 deployment, no recovery logic.
import assert from 'node:assert/strict';
import {readFileSync,openSync,closeSync} from 'node:fs';
import {spawn,execFile,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Wallet,JsonRpcProvider,Contract,Interface,Transaction,verifyMessage,parseEther} from 'ethers';
const [nitro,work,source,machines,mode]=process.argv.slice(2);
assert(!mode||mode==='phase-b');
assert.ok(nitro && work && source && machines,'usage: node arbitrum-paired-transfer.mjs VERIFIED_NITRO NEW_DEPLOYMENT_DIR VERIFIED_CONTRACT_SOURCE VERIFIED_MACHINES');
assert.deepEqual(readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()),['lo']);
assert.ok(readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).every(l=>l.split(/\s+/)[0]==='lo'));
assert.ok(readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n').every(l=>!l||l.trim().split(/\s+/).at(-1)==='lo'));
const [info]=JSON.parse(readFileSync(work+'/chain-info.json'));
assert.equal(info['parent-chain-id'],19885);
assert.equal(info['chain-config'].chainId,412346);
const chainId=412346n, parent=new JsonRpcProvider('http://127.0.0.1:28560'), sequencer=new JsonRpcProvider('http://127.0.0.1:28561'), follower=new JsonRpcProvider('http://127.0.0.1:28562');
const key='0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // public Anvil-only test key
const owner=new Wallet(key,parent),recipient=Wallet.createRandom(),outsider=Wallet.createRandom();
assert.equal(info['chain-config'].arbitrum.InitialChainOwner.toLowerCase(),owner.address.toLowerCase());
const {inbox,'sequencer-inbox':sequencerInbox,'deployed-at':deployedAt}=info.rollup;
const abi=(name)=>JSON.parse(readFileSync(source+'/build/contracts/src/bridge/'+name+'.sol/'+name+'.json')).abi;
const iface=new Interface(abi('SequencerInbox'));
const event=iface.getEvent('SequencerBatchDelivered');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toLowerCase().endsWith('_proxy')));
const children=[];
function start(name,port,extra){
 const log=openSync(work+'/'+name+'.log','wx',0o600);
 const args=['--chain.name=omega-arb-local','--chain.info-files='+work+'/chain-info.json','--parent-chain.connection.url=http://127.0.0.1:28560','--persistent.chain='+work+'/'+name+'-db','--persistent.global-config='+work+'/'+name+'-config','--http.addr=127.0.0.1','--http.port='+port,'--http.api=eth,net,web3,arb','--ipc.path=','--node.dangerous.no-sequencer-coordinator','--node.dangerous.disable-blob-reader','--node.staker.enable=false','--node.block-validator.enable=false','--validation.wasm.root-path='+machines,'--node.parent-chain-reader.poll-interval=1s','--execution.parent-chain-reader.poll-interval=1s','--node.inbox-reader.check-delay=1s',...extra];
 const proc=spawn(nitro,args,{env,stdio:['ignore',log,log]});children.push({proc,log,name});proc.on('error',e=>{console.error(name,e.message)});
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let rpcId=0;
async function rpc(port,method,params=[]){
 const response=await fetch('http://127.0.0.1:'+port,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++rpcId,method,params}),signal:AbortSignal.timeout(5000)});
 const body=await response.json();if(body.error)throw Error(body.error.message);assert.ok('result' in body);return body.result;
}
async function poll(fn,ok,ms=120000){let last;for(const end=Date.now()+ms;Date.now()<end;){for(const c of children)if(c.proc.exitCode!==null)throw Error(c.name+' exited '+c.proc.exitCode);try{last=await fn();if(ok(last))return last;}catch(e){last=e.message;}await sleep(750);}throw Error('timed out: '+String(last));}
async function deny(raw,match){try{await rpc(28561,'eth_sendRawTransaction',[raw]);}catch(e){assert.match(String(e),match);return e.shortMessage||e.message;}assert.fail('unexpected admission');}
try{
 assert.equal((await parent.getNetwork()).chainId,19885n);
 assert.notEqual(await parent.getCode(inbox),'0x');
 assert.notEqual(await parent.getCode(sequencerInbox),'0x');
 // Mine funding before starting the batch poster, so its cached L1 nonce cannot conflict.
 const deposit=await new Contract(inbox,abi('Inbox'),owner).getFunction('depositEth()')({value:parseEther(mode==='phase-b'?'50':'5')});
 const depositReceipt=await poll(()=>rpc(28560,'eth_getTransactionReceipt',[deposit.hash]),r=>r?.status==='0x1');
 console.log('OMEGAVAULT_ARBITRUM_DEPOSIT '+JSON.stringify({transaction:deposit.hash,block:depositReceipt.blockNumber,blockHash:depositReceipt.blockHash}));
 start('sequencer',28561,['--node.sequencer','--execution.sequencer.enable','--node.delayed-sequencer.enable','--node.batch-poster.enable','--node.batch-poster.parent-chain-wallet.private-key='+key.slice(2),'--node.batch-poster.max-delay=2s','--node.batch-poster.poll-interval=1s','--node.batch-poster.post-4844-blobs=false','--node.batch-poster.l1-block-bound=ignore','--node.batch-poster.data-poster.wait-for-l1-finality=false',...(mode==='phase-b'?['--execution.sequencer.max-revert-gas-reject=0']:[])]);
 await poll(()=>rpc(28561,'eth_chainId'),v=>BigInt(v)===chainId);
 start('follower',28562,['--execution.forwarding-target=null','--node.sequencer=false','--execution.sequencer.enable=false','--node.batch-poster.enable=false']);
 await poll(()=>rpc(28562,'eth_chainId'),v=>BigInt(v)===chainId);
 await poll(()=>rpc(28561,'eth_getBalance',[owner.address,'latest']),b=>BigInt(b)>=parseEther(mode==='phase-b'?'50':'5'),180000);
 console.log('OMEGAVAULT_ARBITRUM_DEPOSIT_CREDITED '+await rpc(28561,'eth_getBalance',[owner.address,'latest']));
 if(mode==='phase-b'){
   assert.equal(createHash('sha256').update(readFileSync(nitro)).digest('hex'),'44b2f58269d77182ee247e54506bdd76299de7a961b6d95d829a8198f967d239');
   const runtime=execFileSync(nitro,['--version'],{encoding:'utf8'}).trim();assert.match(runtime,/^v3\.13\.0\+b72783f/);
   const path=fileURLToPath(new URL('../evm-policy/native-ledger.mjs',import.meta.url));
   const running=promisify(execFile)(process.execPath,[path,'arbitrum','public-anvil-development-key',work+'/chain-info.json'],{timeout:600000,maxBuffer:2**20,env:{...env,OMEGA_NITRO_VERSION:runtime}});
   running.child.stderr.pipe(process.stderr);
   const evidence=JSON.parse((await running).stdout);
   const receipts=Object.values({...evidence.receipts,...evidence.denials});
   await poll(()=>rpc(28562,'eth_getTransactionReceipt',[receipts.at(-1).hash]),r=>r?.blockHash===receipts.at(-1).block,180000);
   for(const r of receipts){
     const independent=await rpc(28562,'eth_getTransactionReceipt',[r.hash]);assert.equal(independent.blockHash,r.block);assert.equal(Number(BigInt(independent.status)),r.status);
   }
   assert.equal(await follower.getBalance(evidence.recovered.rescueAddress),BigInt(evidence.recovered.receivedWei));
   const logs=await parent.getLogs({address:sequencerInbox,topics:[event.topicHash],fromBlock:deployedAt,toBlock:'latest'});
   const batches=[];
   for(const log of logs){const receipt=await parent.getTransactionReceipt(log.transactionHash);const t=await parent.getTransaction(log.transactionHash);if(receipt?.status===1&&t?.from.toLowerCase()===owner.address.toLowerCase()&&t.to?.toLowerCase()===sequencerInbox.toLowerCase())batches.push({tx:receipt.hash,block:receipt.blockNumber,blockHash:receipt.blockHash,sequence:iface.parseLog(log).args[0].toString()});}
   assert(batches.length);Object.assign(evidence,{parentChainId:19885,deposit:deposit.hash,independentFollower:true,allReceiptStatusesVerified:true,batches});
   console.log('OMEGAVAULT_ARBITRUM_PHASE_B '+JSON.stringify(evidence));
 }else{
 const challenge='OmegaVault local Arbitrum Phase A '+recipient.address;
 assert.equal(verifyMessage(challenge,await owner.signMessage(challenge)),owner.address);
 const nonce=await sequencer.getTransactionCount(owner.address);
 const gasPrice=(await sequencer.getFeeData()).gasPrice;
 const amount=parseEther('0.1');
 const gasLimit=await sequencer.estimateGas({from:owner.address,to:recipient.address,value:amount});
 const tx={to:recipient.address,value:amount,chainId,nonce,gasLimit:gasLimit*2n,gasPrice,type:0};
 const wrongChain=await deny(await owner.signTransaction({...tx,chainId:chainId+1n}),/chain|signature/i);
 const unfunded=await deny(await outsider.signTransaction({...tx,nonce:0}),/funds|balance|gas/i);
 const raw=await owner.signTransaction(tx);assert.equal(Transaction.from(raw).from,owner.address);
 const submitted={hash:await rpc(28561,'eth_sendRawTransaction',[raw])};
 const receipt=await poll(()=>rpc(28561,'eth_getTransactionReceipt',[submitted.hash]),r=>r?.status==='0x1');
 const replay=await deny(raw,/nonce|known|already|replacement/i);
 const independentlyDerived=await poll(()=>rpc(28562,'eth_getTransactionReceipt',[submitted.hash]),r=>r?.status==='0x1',180000);
 assert.equal(independentlyDerived.blockHash,receipt.blockHash);
 assert.equal(await follower.getBalance(recipient.address),amount);
 assert.equal(await sequencer.getBalance(recipient.address),amount);
 const logs=await parent.getLogs({address:sequencerInbox,topics:[event.topicHash],fromBlock:deployedAt,toBlock:'latest'});
 const batches=[];
 for(const log of logs){const r=await parent.getTransactionReceipt(log.transactionHash);const t=await parent.getTransaction(log.transactionHash);if(r?.status===1 && t?.from.toLowerCase()===owner.address.toLowerCase() && t.to?.toLowerCase()===sequencerInbox.toLowerCase())batches.push({tx:r.hash,block:r.blockNumber,blockHash:r.blockHash,sequence:iface.parseLog(log).args[0].toString()});}
 assert.ok(batches.length,'no authorized L1 batch');
 console.log('OMEGAVAULT_ARBITRUM_PAIRED '+JSON.stringify({chainId:String(chainId),parentChainId:19885,deposit:deposit.hash,transaction:submitted.hash,block:receipt.blockNumber,blockHash:receipt.blockHash,recipient:recipient.address,receivedWei:String(amount),independentFollower:true,batches,wrongChain,unfunded,replay,scope:'local native rollup calldata batch derivation; no challenge/withdrawal or Ethereum PoS finality'}));
 }
}finally{
 await Promise.all(children.map(async({proc,log})=>{if(proc.exitCode===null){const exit=once(proc,'exit');proc.kill('SIGTERM');const t=setTimeout(()=>proc.kill('SIGKILL'),5000);await exit;clearTimeout(t);}closeSync(log);}));
 for(const p of [parent,sequencer,follower])p.destroy();
}
