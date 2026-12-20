// Phase B: shared canonical vectors on independently pinned native EVM clients.
// Only explicitly configured isolated network fixtures; no external RPC.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JsonRpcProvider,Wallet,Interface,parseEther,keccak256,Transaction,getCreateAddress,decodeBase58,toBeHex,dataSlice,sha256} from "ethers";
import {artifact as parisArtifact,compileVault} from "./compile.mjs";

const [network,fixture,genesisFixture]=process.argv.slice(2);
const artifact=network==="xdc"?compileVault("byzantium"):parisArtifact;
const profiles={
  xdc:{name:"XDC",endpoint:"http://127.0.0.1:18547",chainId:19880,version:/2\.7\.1/,delay:30n},
  bsc:{name:"BNB Smart Chain",endpoint:"http://127.0.0.1:18546",chainId:714,version:/v1\.8\.3/,genesis:"0x24ee72b4b5ace8183dbd3979312a395f8f06a611582d0926ad6971a92f4c33f4",delay:24n},
  polygon:{name:"Polygon",endpoint:"http://127.0.0.1:28550",chainId:19884,version:/2\.13\.0/,delay:30n},
  arbitrum:{name:"Arbitrum One",endpoint:"http://127.0.0.1:28561",chainId:412346,version:/Nitro|Geth|arbitrum/i,delay:24n},
  optimism:{name:"Optimism",endpoint:"http://127.0.0.1:28552",chainId:19881,version:/reth/i,delay:24n},
  base:{name:"Base",endpoint:"http://127.0.0.1:28552",chainId:19883,version:/reth/i,delay:24n},
  avalanche:{name:"Avalanche C-Chain",endpoint:"http://127.0.0.1:19650/ext/bc/C/rpc",chainId:43112,genesis:"0xa8ba8fe99b2affb0ed27d0d8c825f6292c3c6f5eb9d53707504bea02ac9c1a9b",delay:12n}
};
const rollup=["arbitrum","optimism","base"].includes(network);
const profile=profiles[network];assert(profile&&fixture,"unknown isolated ledger profile");
assert.equal(readFileSync("/proc/net/dev","utf8").split("\n").slice(2).filter(Boolean).map(l=>l.split(":")[0].trim()).join(","),"lo");
const chainId=profile.chainId;
const p=new JsonRpcProvider(profile.endpoint,chainId,{staticNetwork:true});
const rpc=(method,params=[])=>p.send(method,params);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const hex=v=>"0x"+BigInt(v).toString(16);
assert.equal(BigInt(await rpc("eth_chainId")),BigInt(chainId));
const info=async(method,params={})=>{
  const r=await fetch("http://127.0.0.1:19650/ext/info",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
  assert(r.ok);const b=await r.json();assert(b.result);return b.result;
};
const isolated=async()=>{
  if(network==="avalanche")assert.equal((await info("info.peers")).peers.length,0);
  else if(network==="arbitrum"){
    // Nitro's native JSON-RPC does not expose net_peerCount.
    assert.equal(readFileSync("/proc/net/route","utf8").trim().split("\n").length,1);
    assert(readFileSync("/proc/net/ipv6_route","utf8").trim().split("\n").every(l=>l.trim().split(/\s+/).at(-1)==="lo"));
  }else assert.equal(await rpc("net_peerCount"),"0x0");
};
await isolated();
let runtime;
if(network==="avalanche"){
  assert.equal(String((await info("info.getNetworkID")).networkID),"12345");
  assert.equal((await info("info.isBootstrapped",{chain:"C"})).isBootstrapped,true);
  runtime=await info("info.getNodeVersion");assert.equal(runtime.version,"avalanchego/1.15.4");assert.equal(runtime.vmVersions.evm,"avalanchego/1.15.4");
}else if(network==="arbitrum"){
  runtime=process.env.OMEGA_NITRO_VERSION;
  assert.match(runtime,/^v3\.13\.0\+b72783f/);
}else{runtime=await rpc("web3_clientVersion");assert.match(runtime,profile.version);}
const genesis=(await rpc("eth_getBlockByNumber",["0x0",false])).hash;
if(network==="xdc"){
  const conf=JSON.parse(readFileSync(genesisFixture,"utf8"));assert.equal(conf.config.chainId,chainId);assert.equal(conf.config.XDPoS.v2.switchBlock,0);
}else if(network==="polygon"){
  const conf=JSON.parse(readFileSync(genesisFixture,"utf8"));
  assert.equal(BigInt(conf.config.chainId),BigInt(chainId));assert(conf.config.bor);
  for(const a of [conf.config.bor.validatorContract,conf.config.bor.stateReceiverContract]){
    assert.notEqual(await rpc("eth_getCode",[a,"latest"]),"0x");
  }
}else if(network==="arbitrum"){
  const [conf]=JSON.parse(readFileSync(genesisFixture,"utf8"));
  assert.equal(conf["parent-chain-id"],19885); assert.equal(conf["chain-config"].chainId,chainId);
  assert(conf["chain-config"].arbitrum.EnableArbOS);
}else if(network==="optimism"||network==="base"){
  const conf=JSON.parse(readFileSync(genesisFixture,"utf8"));
  assert.equal(Number(conf.l2_chain_id),chainId);
  assert.equal(genesis,conf.genesis.l2.hash);
  assert.notEqual(await rpc("eth_getCode",["0x4200000000000000000000000000000000000015","latest"]),"0x");
}else assert.equal(genesis,profile.genesis);
const iface=new Interface(artifact.abi);
const owner=Wallet.createRandom(), gs=Array.from({length:3},()=>Wallet.createRandom()), outsider=Wallet.createRandom(), rescue=Wallet.createRandom();
const [g1,g2,g3]=gs;
const amount=parseEther("1"), delay=profile.delay, price=BigInt(await rpc("eth_gasPrice"));
const receipt=async hash=>{
  for(let i=0;i<240;i++){
    const rec=await rpc("eth_getTransactionReceipt",[hash]);
    if(rec)return rec;
    await wait(200);
  }
  throw Error("receipt timeout "+hash);
};
const bal=async a=>BigInt(await rpc("eth_getBalance",[a,"latest"]));
const nonce=async a=>Number(BigInt(await rpc("eth_getTransactionCount",[a,"pending"])));
const latest=async()=>await rpc("eth_getBlockByNumber",["latest",false]);
const waitEligible=async eligible=>{
  for(let i=0;i<360;i++){if(BigInt((await latest()).timestamp)>=eligible)return;
    if(network==="avalanche"||network==="arbitrum"){
      await wait(1000);
      const raw=await dev.signTransaction({chainId,type:0,nonce:await nonce(dev.address),to:dev.address,value:0n,gasLimit:rollup?1000000n:21000n,gasPrice:await txPrice()});
      assert.equal((await receipt(await rpc("eth_sendRawTransaction",[raw]))).status,"0x1");
    }else await wait(250);
  }
  throw Error("clock timeout");
};
const evidence={runtime,network:profile.name,chainId,genesis,compiler:artifact.compiler,evmVersion:network==="xdc"?"byzantium":"paris",creationHash:artifact.creationHash,receipts:{},denials:{}};
const txPrice=async()=>(["avalanche","polygon","xdc"].includes(network)||rollup)?2n*BigInt(await rpc("eth_gasPrice")):price;
let dev;
if(network==="avalanche"){
  const encoded=readFileSync(fixture,"utf8").match(/EWOQKeyStr\s*=\s*"([1-9A-HJ-NP-Za-km-z]+)"/)?.[1];assert(encoded);
  const bytes=toBeHex(decodeBase58(encoded),36),key=dataSlice(bytes,0,32);
  assert.equal(dataSlice(sha256(key),28),dataSlice(bytes,32));
  dev=new Wallet(key);assert.equal(dev.address,"0x8db97C7cEcE249c2b98bDC0226Cc4C2A57BF52FC");
}else if(network==="xdc"){
  dev=new Wallet("0x"+readFileSync(fixture,"utf8").trim());
  const conf=JSON.parse(readFileSync(genesisFixture,"utf8"));assert.equal(conf.extraData.slice(66,106).toLowerCase(),dev.address.slice(2).toLowerCase());
}else if(network==="polygon"){
  dev=new Wallet(readFileSync(fixture,"utf8").trim());
  const conf=JSON.parse(readFileSync(genesisFixture,"utf8"));
  assert(Object.keys(conf.alloc).some(a=>a.toLowerCase().replace(/^0x/,"")===dev.address.toLowerCase().slice(2)));
  const r=await fetch("http://127.0.0.1:1317/bor/spans/0");assert(r.ok);
  const span=(await r.json()).span;assert.equal(String(span.bor_chain_id),String(chainId));
  assert(span.validator_set.validators.some(v=>v.signer.toLowerCase().replace(/^0x/,"")===dev.address.toLowerCase().slice(2)));
  evidence.heimdallSpanId=span.id;
}else if(rollup){
  // Fixed, public Anvil development fixture only, not a supplied wallet key.
  assert.equal(fixture,"public-anvil-development-key");
  dev=Wallet.fromPhrase("test test test test test test test test test test test junk");
  assert.equal(dev.address,"0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  assert(await bal(dev.address)>=parseEther("30"));
}else{
  dev=await Wallet.fromEncryptedJson(readFileSync(fixture,"utf8"),"");assert.equal(dev.address,"0x59b02D4d2F94ea5c55230715a58EBb0b703bCD4B");
}
for(const actor of [owner,...gs,outsider]){
  const raw=await dev.signTransaction({chainId,type:0,nonce:await nonce(dev.address),to:actor.address,value:parseEther("5"),gasLimit:rollup?1000000n:21000n,gasPrice:await txPrice()});
  const hash=await rpc("eth_sendRawTransaction",[raw]);
  assert.equal((await receipt(hash)).status,"0x1");
  console.error("FUNDED",actor.address,hash);
}
async function tx(label,actor,{to,data,value=0n},ok=true){
  const n=await nonce(actor.address);
  const raw=await actor.signTransaction({chainId,type:0,nonce:n,gasPrice:await txPrice(),gasLimit:3_000_000n,to,
    data,value});
  const hash=keccak256(raw);
  assert.equal(Transaction.from(raw).from,actor.address);
  assert.equal(await rpc("eth_sendRawTransaction",[raw]),hash);
  const rec=await receipt(hash);
  if(rec.status!==(ok?"0x1":"0x0"))console.error("UNEXPECTED_NATIVE_RECEIPT",label,JSON.stringify(rec));
  assert.equal(rec.status,ok?"0x1":"0x0",label);
  const block=await rpc("eth_getBlockByHash",[rec.blockHash,false]);
  assert.ok(block.transactions.includes(hash),label+" inclusion");
  const result={hash,block:rec.blockHash,height:Number(BigInt(rec.blockNumber)),seconds:Number(BigInt(block.timestamp)),
    from:rec.from,to:rec.to,gasUsed:BigInt(rec.gasUsed).toString(),effectiveGasPrice:BigInt(rec.effectiveGasPrice).toString(),status:Number(BigInt(rec.status))};
  if(rec.contractAddress)result.contractAddress=rec.contractAddress;
  if(rec.l1Fee!==undefined)result.l1Fee=BigInt(rec.l1Fee).toString();
  if(rec.gasUsedForL1!==undefined)result.gasUsedForL1=BigInt(rec.gasUsedForL1).toString();
  (ok?evidence.receipts:evidence.denials)[label]=result;
  console.error("NATIVE_EVM",label,hash,result.status,result.height);
  if(!ok){
    // Exact reverted transaction included; derive revert reason from an
    // independent eth_call against its parent state when possible (not a receipt).
    try{await rpc("eth_call",[{from:actor.address,to,data,value:hex(value)},hex(BigInt(rec.blockNumber)-1n)])}
    catch(e){const d=e?.info?.error?.data??e?.data; if(typeof d==="string"){try{result.parentStateError=iface.parseError(d)?.name??d.slice(0,10)}catch{}}}
  }
  return {raw,rec};
}
const deploy=async(label,actor,contacts,ok=true)=>{
  const n=await nonce(actor.address);
  const data=artifact.bytecode+iface.encodeDeploy([rescue.address,contacts,2,delay]).slice(2);
  const {rec}=await tx(label,actor,{data,value:amount},ok);
  if(!ok)return;
  const addr=getCreateAddress({from:actor.address,nonce:n});
  assert.equal(rec.contractAddress.toLowerCase(),addr.toLowerCase());
  assert.notEqual(await rpc("eth_getCode",[addr,"latest"]),"0x");
  return addr;
};
const get=async(v,name,args=[])=>{
  const r=await rpc("eth_call",[{to:v,data:iface.encodeFunctionData(name,args)},"latest"]);
  return iface.decodeFunctionResult(name,r)[0];
};
const act=(label,actor,v,name,round=1n,ok=true)=>tx(label,actor,{to:v,data:iface.encodeFunctionData(name,[round])},ok);
const state=async v=>({owner:await get(v,"owner"),rescue:await get(v,"rescue"),round:String(await get(v,"round")),
  eligibleAt:String(await get(v,"eligibleAt")),approvals:String(await get(v,"approvals")),status:String(await get(v,"status")),balance:String(await bal(v))});
const guardians=gs.map(x=>x.address);
await deploy("duplicateEnrollment",owner,[g1.address,g1.address],false);
await deploy("ownerAsGuardian",owner,[owner.address,g1.address],false);
const vault=await deploy("enroll",owner,guardians);
evidence.enrolled=await state(vault);
assert.equal(evidence.enrolled.owner,owner.address);
assert.equal(evidence.enrolled.rescue,rescue.address);
assert.equal(await get(vault,"threshold"),2n);
for(const g of gs)assert.equal(await get(vault,"isGuardian",[g.address]),true);
assert.equal(await bal(vault),amount);
await act("earlyApproval",g1,vault,"approve",1n,false);
assert.ok(BigInt(evidence.denials.earlyApproval.seconds)<BigInt(evidence.enrolled.eligibleAt));
await act("earlyRecover",g1,vault,"recover",1n,false);
await act("outsiderHeartbeat",outsider,vault,"heartbeat",1n,false);
await waitEligible(await get(vault,"eligibleAt"));
await act("outsiderApproval",outsider,vault,"approve",1n,false);
await act("firstApproval",g1,vault,"approve");
await act("duplicateApproval",g1,vault,"approve",1n,false);
await act("underQuorum",g1,vault,"recover",1n,false);
await act("heartbeat",owner,vault,"heartbeat");
evidence.afterHeartbeat=await state(vault);
assert.equal(evidence.afterHeartbeat.round,"2");
assert.equal(evidence.afterHeartbeat.approvals,"0");
assert.ok(BigInt(evidence.afterHeartbeat.eligibleAt)>BigInt(evidence.enrolled.eligibleAt));
await act("staleApproval",g2,vault,"approve",1n,false);
await act("resetEarly",g1,vault,"approve",2n,false);
assert.ok(BigInt(evidence.denials.resetEarly.seconds)<BigInt(evidence.afterHeartbeat.eligibleAt));
await waitEligible(await get(vault,"eligibleAt"));
await act("resetUnderQuorum",g1,vault,"recover",2n,false);
await act("freshApproval1",g1,vault,"approve",2n);
await act("freshApproval2",g2,vault,"approve",2n);
assert.equal(await get(vault,"approvals"),2n);
await act("outsiderRecover",outsider,vault,"recover",2n,false);
const wrong=new Interface(["function recover(uint256,address)"]);
await tx("wrongDestination",g1,{to:vault,data:wrong.encodeFunctionData("recover",[2n,outsider.address])},false);
await act("guardianCancel",g1,vault,"cancel",2n,false);
const before=await bal(rescue.address);
const {raw}=await act("recover",g3,vault,"recover",2n);
assert.equal(await bal(rescue.address)-before,amount);
assert.equal(await bal(vault),0n);
assert.equal(await get(vault,"status"),1n);
let replayRejected=false;
try{await rpc("eth_sendRawTransaction",[raw])}catch{replayRejected=true}
assert.ok(replayRejected);
await act("freshReplay",g1,vault,"recover",2n,false);
assert.equal(await bal(rescue.address)-before,amount);
evidence.recovered={...(await state(vault)),rescueAddress:rescue.address,receivedWei:amount.toString(),exactSignedReplayRejected:replayRejected};
const canceled=await deploy("enrollCancel",owner,guardians);
const ownerBefore=await bal(owner.address);
const cancel=await act("cancel",owner,canceled,"cancel");
const fee=BigInt(cancel.rec.gasUsed)*BigInt(cancel.rec.effectiveGasPrice)
  + (["optimism","base"].includes(network)?BigInt(cancel.rec.l1Fee??0)+BigInt(cancel.rec.operatorFee??0)
    + (cancel.rec.operatorFee===undefined?BigInt(cancel.rec.operatorFeeConstant??0)+BigInt(cancel.rec.operatorFeeScalar??0)*BigInt(cancel.rec.gasUsed)/1000000n:0n):0n);
assert.equal(await bal(owner.address)-ownerBefore+fee,amount);
assert.equal(await get(canceled,"status"),2n);
assert.equal(await bal(canceled),0n);
await act("canceledRecover",g1,canceled,"recover",1n,false);
await act("canceledHeartbeat",owner,canceled,"heartbeat",1n,false);
evidence.canceled={...(await state(canceled)),returnedWei:amount.toString(),cancelFeeWei:fee.toString()};
if(network==="xdc"){
 const all=Object.values({...evidence.receipts,...evidence.denials});const h=Math.max(...all.map(r=>r.height));
 for(let i=0;i<90&&Number(BigInt(await rpc("eth_blockNumber")))<h+2;i++)await wait(1000);
 assert(Number(BigInt(await rpc("eth_blockNumber")))>=h+2);
 for(const r of all){assert.equal((await rpc("eth_getBlockByNumber",[hex(r.height),false])).hash,r.block);}
 evidence.successorBlocks=2; evidence.maxVerifiedReceiptBlock=h;
}
await isolated();
evidence.verified=true;
console.log(JSON.stringify(evidence,null,2));
await p.destroy();
