// Native OP/Base execution and consensus with exact upstream-generated L1 genesis on Anvil.
// L1 development execution only; no L1 beacon or batch settlement claim.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync,openSync,closeSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {Wallet,Transaction,verifyMessage,parseEther} from 'ethers';
const [kind,anvil,el,cl,l1Genesis,l2Genesis,rollupPath,work,loader,lib]=process.argv.slice(2);
const sequencerKey=process.env.OMEGA_SEQUENCER_KEY_FILE,batcherKey=process.env.OMEGA_BATCHER_KEY_FILE,batcherBin=process.env.OMEGA_BATCHER_BIN;
const phaseB=process.env.OMEGA_PHASE_B==='1';
const baseOpNode=kind==='base'&&process.env.OMEGA_BASE_CL==='op-node';
assert.ok(kind!=='base'||baseOpNode||sequencerKey,'Base Rust consensus requires the disposable genesis sequencer key');
assert.ok(Boolean(batcherKey)===Boolean(batcherBin));
assert.ok(['optimism','base'].includes(kind)&&anvil&&el&&cl&&l1Genesis&&l2Genesis&&rollupPath&&work);
assert.ok(kind==='optimism'?loader&&lib:!loader&&!lib);
assert.deepEqual(readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()),['lo']);
assert.ok(readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).every(l=>l.split(/\s+/)[0]==='lo'));
assert.ok(readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n').every(l=>!l||l.trim().split(/\s+/).at(-1)==='lo'));
const l1g=JSON.parse(readFileSync(l1Genesis,'utf8')), l2g=JSON.parse(readFileSync(l2Genesis,'utf8')), rollup=JSON.parse(readFileSync(rollupPath,'utf8'));
const l1chain=kind==='optimism'?19880:19882,chainId=BigInt(l1chain+1);
assert.equal(l1g.config.chainId,l1chain);assert.equal(BigInt(l2g.config.chainId),chainId);
assert.equal(Number(rollup.l1_chain_id),l1chain);assert.equal(BigInt(rollup.l2_chain_id),chainId);
assert.equal(Number(BigInt(l1g.timestamp)),rollup.genesis.l2_time);
mkdirSync(work,{mode:0o700}); const jwt=work+'/jwt';writeFileSync(jwt,randomBytes(32).toString('hex'),{mode:0o600});
const l1Port=28551,elPort=28552,authPort=28553,clPort=28554,baseBeaconPort=28555;
const l1url='http://127.0.0.1:'+l1Port,url='http://127.0.0.1:'+elPort,auth='http://127.0.0.1:'+authPort,clurl='http://127.0.0.1:'+clPort,beacon='http://127.0.0.1:'+baseBeaconPort;
const processes=[];
function start(name,binary,args,extraEnv={}){const log=openSync(work+'/'+name+'.log','wx',0o600);const p=spawn(binary,args,{cwd:work,env:{PATH:process.env.PATH,HOME:work,...extraEnv},stdio:['ignore',log,log]});const item={p,log,error:null,name};p.on('error',e=>{item.error=e});item.exited=once(p,'exit');item.exited.catch(()=>{});processes.push(item);return item;}
let id=0;
async function rpc(endpoint,method,params=[]){const res=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(5000)});const b=await res.json();if(b.error)throw Error(b.error.message);assert.ok('result' in b);return b.result;}
const pause=ms=>new Promise(r=>setTimeout(r,ms));const l2=(m,p=[])=>rpc(url,m,p);
async function poll(fn,pred,ms=60000){const end=Date.now()+ms;let last;while(Date.now()<end){for(const item of processes){if(item.error)throw item.error;if(item.p.exitCode!==null)throw Error(item.name+' exited '+item.p.exitCode);}try{last=await fn();if(pred(last))return last;}catch(e){last=e;}await pause(300);}throw Error('timeout: '+String(last));}
const balance=async a=>BigInt(await l2('eth_getBalance',[a,'latest']));
const receipt=async h=>poll(()=>l2('eth_getTransactionReceipt',[h]),v=>!!v);
async function deny(raw,match,label){try{await l2('eth_sendRawTransaction',[raw]);}catch(e){assert.match(e.message,match,label);return e.message;}assert.fail(label+' admitted');}
try {
 start('l1',anvil,['--init',l1Genesis,'--host','127.0.0.1','--port',String(l1Port),'--chain-id',String(l1chain),'--block-time','2','--hardfork','cancun','--accounts','0','--timestamp',String(rollup.genesis.l2_time),'--gas-limit','30000000','--base-fee','1000000000']);
 await poll(()=>rpc(l1url,'eth_chainId'),v=>BigInt(v)===BigInt(l1chain));
 const l1hash=(await rpc(l1url,'eth_getBlockByNumber',['0x0',false])).hash;assert.equal(l1hash,rollup.genesis.l1.hash,'exact upstream L1 genesis hash');
 const elargs=['node','--chain',l2Genesis,'--datadir',work+'/el','--disable-discovery','--ipcdisable','--addr','127.0.0.1','--port','0','--http','--http.addr','127.0.0.1','--http.port',String(elPort),'--http.api','eth,net,web3','--authrpc.addr','127.0.0.1','--authrpc.port',String(authPort),'--authrpc.jwtsecret',jwt];
 elargs.push(kind==='optimism'?'--disable-tx-gossip':'--rollup.disable-tx-pool-gossip');
 start('el',loader||el,loader?['--library-path',lib,el,...elargs]:elargs);
 await poll(()=>l2('eth_chainId'),v=>BigInt(v)===chainId);
 assert.equal((await l2('eth_getBlockByNumber',['0x0',false])).hash,rollup.genesis.l2.hash);
 if(kind==='optimism'||baseOpNode){
  start('cl',cl,['--l1',l1url,'--l1.beacon',beacon,'--l1.beacon.ignore','--l1.beacon.slot-duration-override','2','--l1.http-poll-interval','1s','--l2',auth,'--l2.jwt-secret',jwt,'--rollup.config',rollupPath,'--rollup.l1-chain-config',l1Genesis,'--sequencer.enabled','--sequencer.l1-confs','0','--p2p.disable','--rpc.addr','127.0.0.1','--rpc.port',String(clPort)]);
 }else{
  const config=work+'/l1-config.json';writeFileSync(config,JSON.stringify(l1g.config),{mode:0o600});
  // Base v1.2.0 RollupConfig requires this field even when no protocol versions
  // contract exists; upstream Default and local serde fixture use Address::ZERO.
  const baseRollup=work+'/base-rollup.json';
  writeFileSync(baseRollup,JSON.stringify({...rollup,protocol_versions_address:rollup.protocol_versions_address??'0x0000000000000000000000000000000000000000'}),{mode:0o600});
  start('cl',cl,['node','--chain',String(chainId),'--mode','Sequencer','--l1-eth-rpc',l1url,'--l1-beacon',beacon,'--l1-slot-duration-override','2','--l2-engine-rpc',auth,'--l2-engine-jwt-secret',jwt,'--l1-config-file',config,'--l2-config-file',baseRollup,'--sequencer.l1-confs','0','--p2p.sequencer.key.path',sequencerKey,'--p2p.no-discovery','--p2p.listen.ip','127.0.0.1','--p2p.listen.tcp','0','--p2p.listen.udp','0','--rpc.addr','127.0.0.1','--port',String(clPort)]);
 }
 await poll(()=>l2('eth_blockNumber'),v=>BigInt(v)>0n);
 assert.equal(BigInt(await l2('net_peerCount')),0n);
 assert.notEqual(await l2('eth_getCode',['0x4200000000000000000000000000000000000015','latest']),'0x');
 const owner=Wallet.createRandom(),recipient=Wallet.createRandom(),outsider=Wallet.createRandom();
 const faucet=Wallet.fromPhrase('test test test test test test test test test test test junk');
 let batcher=null;
 if(batcherBin){
  batcher=new Wallet(readFileSync(batcherKey,'utf8').trim());
  assert.equal(batcher.address.toLowerCase(),rollup.genesis.system_config.batcherAddr.toLowerCase());
  // Exact upstream L1 genesis has no funded dev faucet. Fund its isolated
  // test balance using the native Anvil fixture RPC, then transfer via actual
  // signed L1 transaction. Genesis hash remains the exact upstream hash.
  await rpc(l1url,'anvil_setBalance',[faucet.address,'0x'+parseEther('100').toString(16)]);
  const funding=await faucet.signTransaction({type:0,chainId:BigInt(l1chain),nonce:Number(BigInt(await rpc(l1url,'eth_getTransactionCount',[faucet.address,'latest']))),to:batcher.address,value:parseEther('10'),gasPrice:BigInt(await rpc(l1url,'eth_gasPrice'))*2n,gasLimit:21000n});
  const fundingHash=await rpc(l1url,'eth_sendRawTransaction',[funding]);
  assert.equal((await poll(()=>rpc(l1url,'eth_getTransactionReceipt',[fundingHash]),v=>!!v)).status,'0x1');
  start('batcher',batcherBin,['--l1-eth-rpc',l1url,'--l2-eth-rpc',url,'--rollup-rpc',clurl,'--data-availability-type','calldata','--throttle.unsafe-da-bytes-lower-threshold','0','--poll-interval','1s','--max-channel-duration','1','--num-confirmations','1','--sub-safety-margin','1','--rpc.addr','127.0.0.1','--rpc.port','28556'],{OP_BATCHER_PRIVATE_KEY:batcher.privateKey});
 }
 if(phaseB){
   assert(batcher,'Phase B requires actual L1 batcher');
   const path=fileURLToPath(new URL('../evm-policy/native-ledger.mjs',import.meta.url));
   const running=promisify(execFile)(process.execPath,[path,kind,'public-anvil-development-key',rollupPath],{timeout:600000,maxBuffer:2**20});
   running.child.stderr.pipe(process.stderr);
   const evidence=JSON.parse((await running).stdout),receipts=Object.values({...evidence.receipts,...evidence.denials});
   const last=Math.max(...receipts.map(x=>x.height));
   const state=await poll(()=>rpc(clurl,'optimism_syncStatus'),s=>BigInt(s.safe_l2.number)>=BigInt(last),180000);
   for(const r of receipts){const block=await l2('eth_getBlockByNumber',['0x'+BigInt(r.height).toString(16),false]);assert.equal(block.hash,r.block);assert(block.transactions.includes(r.hash));}
   assert.equal(await balance(evidence.recovered.rescueAddress),BigInt(evidence.recovered.receivedWei));
   const head=BigInt(await rpc(l1url,'eth_blockNumber')),batches=[];
   for(let n=1n;n<=head;n++){
     const block=await rpc(l1url,'eth_getBlockByNumber',['0x'+n.toString(16),true]);
     for(const tx of block.transactions){
       if(tx.from.toLowerCase()!==batcher.address.toLowerCase()||tx.to?.toLowerCase()!==rollup.batch_inbox_address.toLowerCase())continue;
       const r=await rpc(l1url,'eth_getTransactionReceipt',[tx.hash]);if(r?.status==='0x1'&&r.blockHash===block.hash&&tx.input!=='0x')batches.push({hash:tx.hash,blockHash:block.hash,blockNumber:r.blockNumber});
     }
   }
   assert(batches.length);Object.assign(evidence,{kind,l1chain,l1GenesisHash:l1hash,safeL2:state.safe_l2,l1Head:state.head_l1,consensusImplementation:kind==='base'&&!baseOpNode?'base-consensus':'op-node',allReceiptBlocksCanonical:true,batchSettlementVerified:true,settlement:{batcher:batcher.address,batchInbox:rollup.batch_inbox_address,batches}});
   console.log('OMEGAVAULT_OP_PHASE_B '+JSON.stringify(evidence));
 }else{
 const fund=await faucet.signTransaction({type:0,chainId,nonce:Number(BigInt(await l2('eth_getTransactionCount',[faucet.address,'latest']))),to:owner.address,value:parseEther('1'),gasPrice:BigInt(await l2('eth_gasPrice'))*2n,gasLimit:100000n});
 assert.equal((await receipt(await l2('eth_sendRawTransaction',[fund]))).status,'0x1');
 const before=await balance(recipient.address);
 const challenge=['OmegaVault Phase A paired rollup ownership',kind,l1hash,rollup.genesis.l2.hash,randomBytes(32).toString('hex')].join('|');
 const proof=await owner.signMessage(challenge);assert.equal(verifyMessage(challenge,proof),owner.address);assert.notEqual(verifyMessage(challenge+'!',proof),owner.address);assert.notEqual(verifyMessage(challenge,proof),outsider.address);
 const spec={type:0,chainId,nonce:0,to:recipient.address,value:parseEther('0.1'),gasPrice:BigInt(await l2('eth_gasPrice'))*2n,gasLimit:100000n};
 const wrongChain=await deny(await owner.signTransaction({...spec,chainId:chainId+1n}),/chain id|invalid sender/i,'wrong chain');
 const wrongSigner=await deny(await outsider.signTransaction(spec),/insufficient funds/i,'unfunded signer');
 assert.equal(await balance(recipient.address),before);
 const raw=await owner.signTransaction(spec),tx=Transaction.from(raw);assert.equal(tx.from,owner.address);assert.equal(tx.to,recipient.address);
 const hash=await l2('eth_sendRawTransaction',[raw]);assert.equal(hash,tx.hash);
 const conf=await receipt(hash);assert.equal(conf.status,'0x1');assert.equal(await balance(recipient.address)-before,spec.value);
 const replay=await deny(raw,/nonce too low|already known|already imported/i,'replay');
 assert.equal(await balance(recipient.address)-before,spec.value);
 let state=await poll(()=>rpc(clurl,'optimism_syncStatus'),s=>BigInt(s.unsafe_l2.number)>=BigInt(conf.blockNumber));
 let settlement=null;
 if(batcher){
  state=await poll(()=>rpc(clurl,'optimism_syncStatus'),s=>BigInt(s.safe_l2.number)>=BigInt(conf.blockNumber),180000);
  assert.equal((await l2('eth_getBlockByNumber',[conf.blockNumber,false])).hash,conf.blockHash);
  const head=BigInt(await rpc(l1url,'eth_blockNumber'));
  const batches=[];
  for(let n=1n;n<=head;n++){
   const block=await rpc(l1url,'eth_getBlockByNumber',['0x'+n.toString(16),true]);
   for(const tx of block.transactions){
    if(tx.from.toLowerCase()!==batcher.address.toLowerCase()||tx.to?.toLowerCase()!==rollup.batch_inbox_address.toLowerCase())continue;
    const r=await rpc(l1url,'eth_getTransactionReceipt',[tx.hash]);
    if(r?.status==='0x1'&&r.blockHash===block.hash&&tx.input!=='0x')batches.push({hash:tx.hash,blockHash:block.hash,blockNumber:r.blockNumber});
   }
  }
  assert.ok(batches.length>0,'no accepted native batch inbox transaction');
  settlement={batcher:batcher.address,batchInbox:rollup.batch_inbox_address,batches,receiptBlockCanonical:true};
 }
 console.log('OMEGAVAULT_PAIRED_ROLLUP '+JSON.stringify({kind,l1chain,chainId:String(chainId),l1GenesisHash:l1hash,l2GenesisHash:rollup.genesis.l2.hash,transactionHash:hash,blockHash:conf.blockHash,blockNumber:conf.blockNumber,recipientWei:String(spec.value),ownerProof:true,wrongChainRejected:wrongChain,wrongSignerRejected:wrongSigner,replayRejected:replay,unsafeL2:state.unsafe_l2,safeL2:state.safe_l2,l1Head:state.head_l1,pairedNativeConsensus:true,consensusImplementation:kind==='base'&&!baseOpNode?'base-consensus':'op-node',batchSettlementVerified:!!settlement,settlement}));
 }
}finally{for(const item of processes.reverse()){item.p.kill('SIGTERM');await Promise.race([item.exited.catch(()=>{}),pause(5000)]);if(item.p.exitCode===null&&item.p.signalCode===null)item.p.kill('SIGKILL');closeSync(item.log);}}
