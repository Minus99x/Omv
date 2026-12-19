// Phase A only. Native classic XLM account proof, ordinary transfer and receipt.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {Keypair,Networks,Operation,TransactionBuilder,BASE_FEE,Asset,rpc} from '@stellar/stellar-sdk';
const server=new rpc.Server('http://127.0.0.1:18003',{allowHttp:true});
const poll=async hash=>{
  for(let i=0;i<45;i++){
    const result=await server.getTransaction(hash);
    if(result.status!=='NOT_FOUND')return result;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.fail('transaction could not be independently confirmed');
};
const send=async tx=>{
  for(let i=0;i<12;i++){
    const r=await server.sendTransaction(tx);
    if(r.status!=='TRY_AGAIN_LATER')return r;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.fail('native submission remained transient; not a denial');
};
const submit=async tx=>{
  const result=await send(tx);
  assert.equal(result.status,'PENDING');
  assert.equal(result.hash,Buffer.from(tx.hash()).toString('hex'));
  const receipt=await poll(result.hash);
  assert.equal(receipt.status,'SUCCESS');
  assert.ok(receipt.ledger>0);
  return {hash:result.hash,ledger:receipt.ledger};
};
const deny=async (tx,expected)=>{
  const result=await send(tx);
  if(result.status==='DUPLICATE'&&expected==='txBadSeq')return result.status;
  assert.equal(result.status,'ERROR',expected);
  const code=result.errorResult?.result.type;
  assert.equal(code,expected);
  return code;
};
const build=async (from,ops)=>{
  const account=await server.getAccount(from.publicKey());
  const builder=new TransactionBuilder(account,{fee:BASE_FEE,networkPassphrase:Networks.STANDALONE});
  for(const op of ops)builder.addOperation(op);
  return builder.setTimeout(120).build();
};
const balance=async key=>{
  const entry=await server.getAccountEntry(key.publicKey());
  return BigInt(entry.balance.toString());
};
try{
  assert.equal((await server.getNetwork()).passphrase,Networks.STANDALONE);
  assert.equal((await server.getHealth()).status,'healthy');
  const root=Keypair.master(Networks.STANDALONE),owner=Keypair.random(),recipient=Keypair.random(),outsider=Keypair.random();
  // Standard upstream standalone genesis root, not a user key.
  const challenge=Buffer.from(['OmegaVault Phase A ownership','stellar-standalone',Networks.STANDALONE,randomBytes(32).toString('hex')].join('|'));
  const proof=owner.sign(challenge);
  assert.ok(owner.verify(challenge,proof));
  assert.ok(!recipient.verify(challenge,proof));
  assert.ok(!owner.verify(Buffer.concat([challenge,Buffer.from('|tamper')]),proof));
  const funding=await build(root,[Operation.createAccount({destination:owner.publicKey(),startingBalance:'100'}),Operation.createAccount({destination:recipient.publicKey(),startingBalance:'50'})]);
  funding.sign(root);
  const funded=await submit(funding);
  const before=await balance(recipient);
  const op=Operation.payment({destination:recipient.publicKey(),asset:Asset.native(),amount:'1'});
  const wrong=await build(owner,[op]);wrong.sign(outsider);
  const wrongSigner=await deny(wrong,'txBadAuth');
  assert.equal(await balance(recipient),before);
  const tx=await build(owner,[op]);tx.sign(owner);
  const result=await submit(tx);
  assert.equal((await balance(recipient))-before,10000000n);
  const replay=await deny(tx,'txBadSeq');
  assert.equal((await balance(recipient))-before,10000000n);
  console.log('OMEGAVAULT_PHASE_A_STELLAR '+JSON.stringify({network:'Stellar standalone',networkPassphrase:Networks.STANDALONE,protocol:(await server.getNetwork()).protocolVersion,funding:funded,transaction:result,recipientStroops:'10000000',ownerProof:true,wrongOwnerRejected:true,tamperedChallengeRejected:true,wrongSignerRejected:wrongSigner,replayRejected:replay}));
}catch(error){
  console.error('Stellar integration failed:',error.code??error.name,error.message?.split('\n')[0], 'at', error.stack?.split('\n').find(x=>x.includes('transfer.mjs'))?.trim(), 'actual', typeof error.actual==='string'?error.actual.slice(0,100):error.actual, 'expected',typeof error.expected==='string'?error.expected.slice(0,100):error.expected);
  process.exitCode=1;
}
