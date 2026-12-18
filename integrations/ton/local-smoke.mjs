import { randomBytes } from 'node:crypto';
import { Blockchain } from '@ton/sandbox';
import { WalletContractV4 } from '@ton/ton';
import { keyPairFromSeed } from '@ton/crypto';
import { external, internal, toNano, SendMode } from '@ton/core';
import { assertTransfer, assertRejected } from './checks.mjs';
const chain = await Blockchain.create();
chain.now = 1700000000;
const keys = keyPairFromSeed(randomBytes(32));
const wrong = keyPairFromSeed(randomBytes(32));
const contract = WalletContractV4.create({workchain:0,publicKey:keys.publicKey});
const wallet = chain.openContract(contract);
const treasury = await chain.treasury('funding');
const recipient = await chain.treasury('recipient');
await treasury.send({to:wallet.address,value:toNano('5'),bounce:false,init:contract.init});
const balance = async()=> (await chain.getContract(recipient.address)).balance;
const value = toNano('0.1');
const makeBody = (seqno,secretKey)=>contract.createTransfer({seqno,secretKey,timeout:chain.now+60,sendMode:SendMode.PAY_GAS_SEPARATELY,messages:[internal({to:recipient.address,value,bounce:false})]});
const submit = body=>chain.sendMessage(external({to:wallet.address,body}));
const at = (tx,address)=>tx.inMessage?.info.dest?.equals?.(address)===true;
const success = tx=>tx.description.type==='generic' && !tx.description.aborted && tx.description.computePhase.type==='vm' && tx.description.computePhase.success && (tx.description.actionPhase?.success??true);
const beforeSeqno=await wallet.getSeqno(),beforeBalance=await balance();
const body=makeBody(beforeSeqno,keys.secretKey);
const result=await submit(body);
const confirmed=assertTransfer({beforeSeqno,afterSeqno:await wallet.getSeqno(),beforeBalance,afterBalance:await balance(),value,walletAccepted:result.transactions.some(t=>at(t,wallet.address)&&success(t)),recipientDelivered:result.transactions.some(t=>at(t,recipient.address)&&success(t)&&t.inMessage.info.type==='internal'&&t.inMessage.info.value.coins===value)});
async function negative(label,body,expectedExit) {
  const beforeSeqno=await wallet.getSeqno(),beforeBalance=await balance();
  let rejected=false;
  try {const res=await submit(body); rejected=res.transactions.some(t=>at(t,wallet.address)&&t.description.type==='generic'&&t.description.computePhase.type==='vm'&&t.description.computePhase.exitCode===expectedExit&&!success(t));}
  catch(error){ if(error?.exitCode!==expectedExit && error?.result?.exitCode!==expectedExit) throw error; rejected=true; }
  assertRejected({beforeSeqno,afterSeqno:await wallet.getSeqno(),beforeBalance,afterBalance:await balance(),rejected});
  return label;
}
const negativeCases=[await negative('replay',body,33),await negative('wrong signature',makeBody(await wallet.getSeqno(),wrong.secretKey),35)];
console.log(JSON.stringify({emulator:true,wallet:wallet.address.toString(),recipient:recipient.address.toString(),...confirmed,transactionHashes:result.transactions.map(t=>t.hash().toString('hex')),negativeCases}));
