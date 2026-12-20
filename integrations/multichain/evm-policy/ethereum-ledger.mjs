// Phase B: native transaction execution, disposable dev chain only.
import assert from "node:assert/strict";
import {JsonRpcProvider,Wallet,Interface,parseEther,keccak256,Transaction,getCreateAddress} from "ethers";
import {artifact} from "./compile.mjs";

const endpoint="http://127.0.0.1:18545";
const p=new JsonRpcProvider(endpoint,1337,{staticNetwork:true});
const rpc=(method,params=[])=>p.send(method,params);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const hex=v=>"0x"+BigInt(v).toString(16);
assert.equal(await rpc("eth_chainId"),"0x539");
assert.equal(await rpc("net_peerCount"),"0x0");
assert.match(await rpc("web3_clientVersion"),/^Geth\/v1\.16\.5/);
const genesis=(await rpc("eth_getBlockByNumber",["0x0",false])).hash;
const iface=new Interface(artifact.abi);
const owner=Wallet.createRandom(), gs=Array.from({length:3},()=>Wallet.createRandom()), outsider=Wallet.createRandom(), rescue=Wallet.createRandom();
const [g1,g2,g3]=gs;
const amount=parseEther("1"), delay=12n, price=2_000_000_000n;
const receipt=async hash=>{
  for(let i=0;i<100;i++){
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
  for(let i=0;i<180;i++){if(BigInt((await latest()).timestamp)>=eligible)return;await wait(250)}
  throw Error("clock timeout");
};
const evidence={runtime:await rpc("web3_clientVersion"),chainId:1337,genesis,compiler:artifact.compiler,creationHash:artifact.creationHash,receipts:{},denials:{}};
const dev=(await rpc("eth_accounts"))[0];
assert.ok(dev);
for(const actor of [owner,...gs,outsider]){
  const hash=await rpc("eth_sendTransaction",[{from:dev,to:actor.address,value:hex(parseEther("5")),gas:"0x5208"}]);
  assert.equal((await receipt(hash)).status,"0x1");
}
async function tx(label,actor,{to,data,value=0n},ok=true){
  const n=await nonce(actor.address);
  const raw=await actor.signTransaction({chainId:1337,type:0,nonce:n,gasPrice:price,gasLimit:3_000_000n,to,
    data,value});
  const hash=keccak256(raw);
  assert.equal(Transaction.from(raw).from,actor.address);
  assert.equal(await rpc("eth_sendRawTransaction",[raw]),hash);
  const rec=await receipt(hash);
  assert.equal(rec.status,ok?"0x1":"0x0",label);
  const block=await rpc("eth_getBlockByHash",[rec.blockHash,false]);
  assert.ok(block.transactions.includes(hash),label+" inclusion");
  const result={hash,block:rec.blockHash,height:Number(BigInt(rec.blockNumber)),seconds:Number(BigInt(block.timestamp)),
    from:rec.from,to:rec.to,gasUsed:BigInt(rec.gasUsed).toString(),effectiveGasPrice:BigInt(rec.effectiveGasPrice).toString(),status:Number(BigInt(rec.status))};
  if(rec.contractAddress)result.contractAddress=rec.contractAddress;
  (ok?evidence.receipts:evidence.denials)[label]=result;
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
evidence.recovered={...(await state(vault)),receivedWei:amount.toString(),exactSignedReplayRejected:replayRejected};
const canceled=await deploy("enrollCancel",owner,guardians);
const ownerBefore=await bal(owner.address);
const cancel=await act("cancel",owner,canceled,"cancel");
const fee=BigInt(cancel.rec.gasUsed)*BigInt(cancel.rec.effectiveGasPrice);
assert.equal(await bal(owner.address)-ownerBefore+fee,amount);
assert.equal(await get(canceled,"status"),2n);
assert.equal(await bal(canceled),0n);
await act("canceledRecover",g1,canceled,"recover",1n,false);
await act("canceledHeartbeat",owner,canceled,"heartbeat",1n,false);
evidence.canceled={...(await state(canceled)),returnedWei:amount.toString()};
assert.equal(await rpc("net_peerCount"),"0x0");
evidence.verified=true;
console.log(JSON.stringify(evidence,null,2));
await p.destroy();
