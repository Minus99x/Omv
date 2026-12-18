// Actual loopback Gaia validator, disposable genesis keys only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DirectSecp256k1HdWallet} from '@cosmjs/proto-signing';
import {SigningStargateClient} from '@cosmjs/stargate';
import {TxRaw} from 'cosmjs-types/cosmos/tx/v1beta1/tx.js';
import {localEndpoint,bankSend,transferLocal} from './transfer.mjs';
import {grantFixedSend,delegatedSend,revokeFixedSend} from './authorization.mjs';
const [rpc,chainId,denom]=process.argv.slice(2);
assert.equal(chainId,'ov-cosmos-local-1','Expected disposable chain');
assert.equal(denom,'stake');
const endpoint=localEndpoint(rpc);
const ownerWallet=await DirectSecp256k1HdWallet.fromMnemonic(readFileSync(0,'utf8').trim(),{prefix:'cosmos'});
const wallets=[ownerWallet,...await Promise.all(Array.from({length:3},()=>DirectSecp256k1HdWallet.generate(24,{prefix:'cosmos'})))];
const [owner,delegate,destination,outsider]=await Promise.all(wallets.map(async w=>(await w.getAccounts())[0].address));
const clients=await Promise.all(wallets.map(w=>SigningStargateClient.connectWithSigner(endpoint,w)));
const [oc,dc,,xc]=clients;
const fee={amount:[{denom,amount:'1000000'}],gas:'300000'};
const receipts={},denials={};
const bal=async a=>BigInt((await oc.getBalance(a,denom)).amount);
const confirm=async(label,result)=>{
  assert.equal(result.code,0,result.rawLog);
  assert.match(result.transactionHash,/^[A-F0-9]{64}$/i);
  const indexed=await oc.getTx(result.transactionHash);
  assert.equal(indexed.code,0);assert.equal(indexed.height,result.height);
  receipts[label]={hash:result.transactionHash,height:result.height};
  console.log('COSMOS_CONFIRMED',label,result.transactionHash,result.height);
};
const submit=async(label,c,sender,msg)=>confirm(label,await c.signAndBroadcast(sender,[msg],fee));
async function deny(label,c,sender,msg,pattern){
  const before=await bal(destination),other=await bal(outsider);
  const result=await c.signAndBroadcast(sender,[msg],fee);
  assert.notEqual(result.code,0,label);assert.match(result.rawLog,pattern);
  const indexed=await oc.getTx(result.transactionHash);
  assert.equal(indexed.code,result.code);
  assert.equal(await bal(destination),before);
  // Outsider may be paying gas for its own unauthorized attempt.
  if(sender!==outsider)assert.equal(await bal(outsider),other);
  denials[label]={hash:result.transactionHash,height:result.height,code:result.code,rawLog:result.rawLog};
  console.log('COSMOS_DENIED',label,result.transactionHash,result.code,result.rawLog);
}
try{
  assert.equal(await oc.getChainId(),chainId);
  const params={client:oc,expectedChainId:chainId,sender:owner,recipient:delegate,amount:'20000000',denom,fee};
  await assert.rejects(transferLocal({...params,expectedChainId:'wrong'}),/wrong chain/);
  receipts.fundDelegate=await transferLocal(params);
  await submit('fundOutsider',oc,owner,bankSend({sender:owner,recipient:outsider,amount:'10000000',denom}));
  const policy={owner,delegate,destination,amount:'1000000',denom,expiresAt:BigInt(Math.floor(Date.parse((await oc.getBlock()).header.time)/1000)+3600)};
  await submit('grant',oc,owner,grantFixedSend(policy));
  await deny('wrongDestination',dc,delegate,delegatedSend({...policy,destination:outsider}),/allow|recipient|unauthorized/i);
  await deny('overLimit',dc,delegate,delegatedSend({...policy,amount:'1000001'}),/limit|exceed|authorization/i);
  await deny('ungrantedSigner',xc,outsider,delegatedSend({...policy,delegate:outsider}),/authorization|grant|unauthorized/i);
  const before=await bal(destination);
  const signed=TxRaw.encode(await dc.sign(delegate,[delegatedSend(policy)],fee,'OmegaVault local authorization test')).finish();
  await confirm('fixedDestination',await dc.broadcastTx(signed));
  assert.equal(await bal(destination)-before,1000000n);
  try{
    const replay=await dc.broadcastTxSync(signed);
    assert.fail('Replay accepted: '+replay);
  }catch(error){
    assert.match(error.message,/sequence|already exists|already in cache|duplicate/i);
    denials.replay={detail:error.message};
  }
  assert.equal(await bal(destination)-before,1000000n);
  await deny('spentGrant',dc,delegate,delegatedSend(policy),/authorization|grant|unauthorized/i);
  await submit('grantAgain',oc,owner,grantFixedSend(policy));
  await submit('ownerRevoke',oc,owner,revokeFixedSend(policy));
  await deny('revokedGrant',dc,delegate,delegatedSend(policy),/authorization|grant|unauthorized/i);
  assert.equal(await bal(destination)-before,1000000n);
  console.log('OMEGAVAULT_COSMOS_AUTHZ '+JSON.stringify({chainId,denom,owner,delegate,destination,outsider,recipientDelta:'1000000',receipts,denials,
    limitations:['single delegate; no guardian threshold','grant immediately active; no inactivity or heartbeat','owner retains normal spending authority']}));
}finally{for(const c of clients)c.disconnect()}
