import {readFileSync} from 'node:fs';
import {DirectSecp256k1HdWallet} from '@cosmjs/proto-signing';
import {SigningStargateClient} from '@cosmjs/stargate';
import {localEndpoint,transferLocal} from './transfer.mjs';
const [rpc,chainId,prefix,denom,amount,feeAmount,gas]=process.argv.slice(2);
const endpoint=localEndpoint(rpc);
if(!chainId || !prefix || !denom || !/^[1-9][0-9]*$/.test(amount??'') || !/^[0-9]+$/.test(feeAmount??'') || !/^[1-9][0-9]*$/.test(gas??'')) throw new Error('usage: RPC CHAIN_ID PREFIX DENOM AMOUNT FEE GAS; disposable genesis mnemonic via stdin');
const wallet=await DirectSecp256k1HdWallet.fromMnemonic(readFileSync(0,'utf8').trim(),{prefix});
const recipientWallet=await DirectSecp256k1HdWallet.generate(24,{prefix});
const [sender]=await wallet.getAccounts();
const [recipient]=await recipientWallet.getAccounts();
const client=await SigningStargateClient.connectWithSigner(endpoint,wallet);
try {
  const args={client,expectedChainId:chainId,sender:sender.address,recipient:recipient.address,amount,denom,fee:{amount:[{denom,amount:feeAmount}],gas}};
  try { await transferLocal({...args,expectedChainId:chainId+'-wrong'}); throw new Error('wrong-chain transfer unexpectedly accepted'); } catch(error) { if(error.message!=='wrong chain') throw error; }
  const receipt=await transferLocal(args);
  console.log(JSON.stringify({chainId,recipient:recipient.address,wrongChainRejected:true,...receipt}));
} finally { client.disconnect(); }
