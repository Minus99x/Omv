// Focused native policy gaps; prior unchanged lifecycle proof is not rerun.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {DirectSecp256k1HdWallet} from '@cosmjs/proto-signing';
import {SigningCosmWasmClient} from '@cosmjs/cosmwasm-stargate';
import {localEndpoint,bankSend} from './transfer.mjs';
const [rpc,chainId,wasmPath]=process.argv.slice(2);
assert.equal(chainId,'ov-cosmos-policy-local-1');
const endpoint=localEndpoint(rpc),denom='stake',amount='1000000',delay=15;
const keys=[await DirectSecp256k1HdWallet.fromMnemonic(readFileSync(0,'utf8').trim(),{prefix:'cosmos'}),...await Promise.all(Array.from({length:4},()=>DirectSecp256k1HdWallet.generate(24,{prefix:'cosmos'})))];
const [owner,g1,g2,outsider,destination]=await Promise.all(keys.map(async w=>(await w.getAccounts())[0].address));
const [oc,c1,c2,cx]=await Promise.all(keys.slice(0,4).map(w=>SigningCosmWasmClient.connectWithSigner(endpoint,w,{broadcastPollIntervalMs:200})));
const fee={gas:'1000000',amount:[{denom,amount:'1000000'}]},uploadFee={gas:'12000000',amount:[{denom,amount:'12000000'}]};
const receipts={},denials={},sleep=ms=>new Promise(r=>setTimeout(r,ms)),encode=value=>new TextEncoder().encode(JSON.stringify(value));
const bal=async a=>BigInt((await oc.getBalance(a,denom)).amount);
async function receipt(label,hash,pattern){
  const indexed=await oc.getTx(hash);assert(indexed&&indexed.height>0);
  const block=await oc.getBlock(indexed.height);
  assert(block.txs.some(t=>createHash('sha256').update(t).digest('hex').toUpperCase()===hash.toUpperCase()),'independent block inclusion');
  if(pattern){assert.notEqual(indexed.code,0);assert.match(indexed.rawLog,pattern);}
  else assert.equal(indexed.code,0,indexed.rawLog);
  const r={hash,height:indexed.height,block:block.id,code:indexed.code,seconds:Math.floor(Date.parse(block.header.time)/1000)};
  (pattern?denials:receipts)[label]=r;console.log(pattern?'COSMOS_DENIED':'COSMOS_CONFIRMED',label,hash,indexed.height,indexed.code);
}
try{
  assert.equal(await oc.getChainId(),chainId);
  const firstBlockId=(await oc.getBlock(1)).id;
  for(const addr of [g1,g2,outsider]){
    const r=await oc.signAndBroadcast(owner,[bankSend({sender:owner,recipient:addr,amount:'100000000',denom})],fee);
    await receipt('fund-'+addr,r.transactionHash);
  }
  const wasm=readFileSync(wasmPath),wasmSha256=createHash('sha256').update(wasm).digest('hex');
  assert.equal(wasmSha256,'065023c3fef64afc2f0d73b6b1761cd13169c2e0a7f2916d8fabecd48e32a8e1');
  const up=await oc.upload(owner,wasm,uploadFee);await receipt('upload',up.transactionHash);
  const enrollment={destination,guardians:[g1,g2],threshold:2,delay_seconds:delay};
  const bad={typeUrl:'/cosmwasm.wasm.v1.MsgInstantiateContract',value:{sender:owner,admin:'',codeId:BigInt(up.codeId),label:'duplicate guardians',msg:encode({...enrollment,guardians:[g1,g1]}),funds:[{denom,amount}]}};
  const badResult=await oc.signAndBroadcast(owner,[bad],fee);await receipt('duplicateEnrollment',badResult.transactionHash,/invalid guardian/);
  const enrolled=await oc.instantiate(owner,up.codeId,enrollment,'phase-b-gap',fee,{funds:[{denom,amount}]});
  await receipt('enroll',enrolled.transactionHash);
  const contract=enrolled.contractAddress,read=()=>oc.queryContractSmart(contract,{policy:{}});
  const init=await read();assert.equal(init.owner,owner);assert.equal(init.destination,destination);assert.deepEqual(init.guardians,[g1,g2]);assert.equal(init.threshold,2);
  assert.equal(await bal(contract),BigInt(amount));assert(!(await oc.getContract(contract)).admin);
  let eligible=false;
  for(let i=0;i<120;i++){if(Math.floor(Date.parse((await oc.getBlock()).header.time)/1000)>=init.eligible_at){eligible=true;break;}await sleep(500);}
  assert(eligible,'native time not reached');
  async function execute(label,c,sender,msg,pattern){
    const r=await c.signAndBroadcast(sender,[{typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:{sender,contract,msg:encode(msg),funds:[]}}],fee);
    await receipt(label,r.transactionHash,pattern);
  }
  await execute('outsiderApprove',cx,outsider,{approve:{round:0}},/guardian required/);
  await execute('approve1',c1,g1,{approve:{round:0}});
  await execute('approve2',c2,g2,{approve:{round:0}});
  assert.deepEqual((await read()).approvals,[g1,g2]);
  const before=await bal(destination);
  await execute('outsiderRecover',cx,outsider,{recover:{round:0}},/guardian required/);
  assert.equal(await bal(destination),before);assert.equal(await bal(contract),BigInt(amount));
  const outsiderBefore=await bal(outsider);
  // serde may ignore an unknown field. The security assertion is destination
  // immutability, not rejection of unknown fields.
  const redirected=await c1.signAndBroadcast(g1,[{typeUrl:'/cosmwasm.wasm.v1.MsgExecuteContract',value:{sender:g1,contract,msg:encode({recover:{round:0,destination:outsider}}),funds:[]}}],fee);
  let alternateDestinationFieldIgnored;
  if(redirected.code===0){
    await receipt('recoverWithAlternateField',redirected.transactionHash);alternateDestinationFieldIgnored=true;
  }else{
    await receipt('alternateFieldRejected',redirected.transactionHash,/unknown field|Error parsing|invalid type|parse/i);
    assert.equal(await bal(contract),BigInt(amount));assert.equal(await bal(destination),before);
    await execute('recover',c1,g1,{recover:{round:0}});alternateDestinationFieldIgnored=false;
  }
  assert.equal(await bal(destination)-before,BigInt(amount));assert.equal(await bal(outsider),outsiderBefore);assert.equal(await bal(contract),0n);
  const final=await read();assert.equal(final.closed,true);assert.equal(final.destination,destination);
  console.log('OMEGAVAULT_COSMOS_PHASE_B_GAPS '+JSON.stringify({chainId,firstBlockId,wasmSha256,contract,owner,destination,outsider,received:amount,denom,alternateDestinationFieldIgnored,alternateDestinationReceived:'0',receipts,denials}));
}finally{for(const c of [oc,c1,c2,cx])c.disconnect()}
