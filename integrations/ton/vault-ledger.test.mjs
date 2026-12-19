import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {Blockchain,createShardAccount} from '@ton/sandbox';
import {WalletContractV4,WalletContractV5R1} from '@ton/ton';
import {keyPairFromSeed,sign} from '@ton/crypto';
import {Cell,beginCell,Dictionary,internal,toNano,SendMode,contractAddress} from '@ton/core';
import {reviewVault} from './vault-intent.mjs';
import {openVerifiedTonSandboxVault,prepareTonWalletReview} from '../multichain/ton-policy.mjs';
import {OmegaVault,compileVault,initialData,storeEnroll,storeHeartbeat,storeApprove,storeRecover,storeCancel} from './tolk-vault.mjs';

const useOws=process.env.OMEGAVAULT_TON_OWS==='1';
const value=toNano('1'), gas=toNano('0.05'), delay=100n;
const success=tx=>tx?.description.type==='generic'&&!tx.description.aborted&&tx.description.computePhase.type==='vm'&&tx.description.computePhase.success&&(tx.description.actionPhase?.success??true);
const at=(r,address)=>r.transactions.find(t=>t.inMessage?.info.dest?.equals?.(address));
const hash=tx=>tx.hash().toString('hex');
const deniedBy={
  'non-owner enrollment':'owner enrollment only','insufficient enrollment':'principal and gas reserve required',
  'non-guardian approval':'guardian only','duplicate guardian':'duplicate guardian',
  'premature recovery with quorum':'owner not inactive','non-owner heartbeat':'owner only',
  'stale approval':'inactive or stale round','stale heartbeat':'inactive or stale round',
  'old round recovery':'inactive or stale round','single guardian after inactivity':'guardian quorum required',
  'unauthorized recovery caller':'guardian only','recovery replay':'inactive or stale round',
  'closed reenrollment':'owner enrollment only','guardian cancellation':'owner only',
  'cancel replay':'inactive or stale round','cancelled recovery':'inactive or stale round',
  'invalid destination':'owner and destination must differ','owner as guardian':'invalid guardian',
  'zero quorum':'invalid threshold','excess quorum':'invalid threshold','invalid delay':'invalid principal or delay',
  'noncanonical initial state':'noncanonical initial state','unknown opcode':'unknown action'
};
const bodies={Enroll:storeEnroll,Heartbeat:storeHeartbeat,Approve:storeApprove,Recover:storeRecover,Cancel:storeCancel};

test('TON native vault: signed enrollment, inactivity and quorum reset, fixed payout, owner veto and replay denial',async()=>{
  const ows=useOws?(await import('../multichain/ows-signer/disposable.mjs')).disposableOws():null;
  const {tonOwsRequest,acceptTonOws}=useOws?await import('../multichain/ows-signer/public-review.mjs'):{};
  const chain=await Blockchain.create();
  chain.now=1700000000;
  const funding=await chain.treasury('omega-test-funding');
  const recipient=await chain.treasury('omega-test-recipient');
  async function account(){
    const seed=randomBytes(32),keys=keyPairFromSeed(seed);
    const contract=(useOws?WalletContractV5R1:WalletContractV4).create({workchain:0,publicKey:keys.publicKey});
    try{if(ows)ows.add('ton',seed,contract.address.toRawString());}finally{seed.fill(0);}
    const wallet=chain.openContract(contract);
    await funding.send({to:wallet.address,value:toNano('10'),bounce:false,init:contract.init});
    return {wallet,keys,address:wallet.address};
  }
  const [owner,g1,g2,g3,outsider]=await Promise.all([account(),account(),account(),account(),account()]);
  const keys=Dictionary.empty(Dictionary.Keys.Address(),Dictionary.Values.Bool());
  for(const g of [g1,g2,g3])keys.set(g.address,true);
  const build=async({destination=recipient.address,guardians=keys,threshold=2n,inactivity=delay}={})=>OmegaVault.fromInit(owner.address,destination,guardians,threshold,inactivity,value,BigInt('0x'+randomBytes(32).toString('hex')));
  const balance=async addr=>(await chain.getContract(addr)).balance;
  const initial=await balance(recipient.address);
  const evidence={denials:{},receipts:{},walletReviewDenials:[]};
  const session=(vault,actor,kind)=>prepareTonWalletReview({chain,vault,actor:actor.address,publicKey:actor.keys.publicKey,kind,walletVersion:useOws?'v5r1':'v4'});
  const detachedSignature=(review,actor)=>ows?Buffer.from(ows.sign(actor.address.toRawString(),tonOwsRequest({review})),'hex'):
    sign(Cell.fromBoc(Buffer.from(review.payloadBoc,'base64'))[0].hash(),actor.keys.secretKey);
  async function submit(vault,actor,kind,round,deploy=false,attached,rawBody,reviewed){
    const msg={$$type:kind,...(kind==='Enroll'?{}:{round})};
    const body=rawBody??beginCell().store(bodies[kind](msg)).endCell();
    const seqno=await actor.wallet.getSeqno();
    const r=await actor.wallet.sendTransfer({seqno,secretKey:actor.keys.secretKey,timeout:chain.now+60,
      sendMode:SendMode.PAY_GAS_SEPARATELY,messages:[reviewed??internal({to:vault.address,
        value:attached??(kind==='Enroll'?value+toNano('0.25'):gas),bounce:true,body,...(deploy?{init:vault.init}:{})})]});
    assert.equal(await actor.wallet.getSeqno(),seqno+1);
    assert(success(at(r,actor.address)),'native wallet must accept the signed message');
    assert(at(r,vault.address),'vault must execute a transaction');
    return r;
  }
  async function accept(label,vault,actor,kind,round,deploy=false){
    const pending=await session(vault,actor,kind);
    assert.equal(pending.review.round,round);
    assert.equal(pending.review.attachedNano,kind==='Enroll'?value+toNano('0.25'):gas);
    let signed;
    if(ows){
      const request=tonOwsRequest(pending),raw=ows.sign(actor.address.toRawString(),request);
      await assert.rejects(acceptTonOws(pending,{...request,unsignedHex:'00'},raw),/review changed/);
      signed=await acceptTonOws(pending,request,raw);
    }else signed=await pending.accept(detachedSignature(pending.review,actor));
    await assert.rejects(pending.accept(detachedSignature(pending.review,actor)),/already consumed/);
    const seqno=await actor.wallet.getSeqno();
    const result=await actor.wallet.send(signed);
    assert.equal(await actor.wallet.getSeqno(),seqno+1);
    assert(success(at(result,actor.address)),'native wallet accepted detached signature');
    const tx=at(result,vault.address);assert(success(tx),label+' failed');
    evidence.receipts[label]=hash(tx);
    return result;
  }
  async function deny(label,vault,actor,kind,round,deploy=false,attached,rawBody){
    const before=await balance(recipient.address);
    const r=await submit(vault,actor,kind,round,deploy,attached,rawBody);
    const tx=at(r,vault.address);
    assert(!success(tx),label+' was accepted');
    assert.equal(tx.description.computePhase.type,'vm');
    assert.equal(tx.description.computePhase.exitCode,OmegaVault.errors[deniedBy[label]],label);
    assert.equal(await balance(recipient.address),before);
    evidence.denials[label]={hash:hash(tx),exitCode:tx.description.computePhase.exitCode};
  }
  await deny('invalid destination',await build({destination:owner.address}),owner,'Enroll',0n,true);
  const invalidGuardians=Dictionary.empty(Dictionary.Keys.Address(),Dictionary.Values.Bool());
  invalidGuardians.set(owner.address,true);invalidGuardians.set(g1.address,true);
  await deny('owner as guardian',await build({guardians:invalidGuardians}),owner,'Enroll',0n,true);
  await deny('zero quorum',await build({threshold:0n}),owner,'Enroll',0n,true);
  await deny('excess quorum',await build({threshold:4n}),owner,'Enroll',0n,true);
  await deny('invalid delay',await build({inactivity:0n}),owner,'Enroll',0n,true);
  const {code,codeHash,version}=await compileVault();
  const invalidData=initialData(owner.address,recipient.address,keys,2n,delay,value,BigInt('0x'+randomBytes(32).toString('hex')));
  const config=invalidData.beginParse().loadRef();
  const invalidInit={code,data:beginCell().storeRef(config).storeBit(0).storeUint(1,16).storeUint(0,64).storeUint(0,64).storeUint(0,8).endCell()};
  await deny('noncanonical initial state',new OmegaVault(contractAddress(0,invalidInit),invalidInit),owner,'Enroll',0n,true);
  const contract=await build(), vault=chain.openContract(contract);
  const review=await reviewVault(contract);
  assert.equal(review.details.destination,recipient.address.toRawString());
  assert.throws(()=>review.enrollment(outsider.address),/Owner authorization/);
  await assert.rejects(reviewVault(new OmegaVault(outsider.address,contract.init)),/Canonical/);
  await deny('non-owner enrollment',contract,outsider,'Enroll',0n,true);
  await deny('insufficient enrollment',contract,owner,'Enroll',0n,true,value);
  await assert.rejects(prepareTonWalletReview({chain,vault:contract,actor:owner.address,publicKey:g1.keys.publicKey,kind:'Enroll',walletVersion:useOws?'v5r1':'v4'}),/does not match/);
  evidence.walletReviewDenials.push('wrong account key');
  if(ows){
    const added=await owner.wallet.sendAddExtension({seqno:await owner.wallet.getSeqno(),secretKey:owner.keys.secretKey,timeout:chain.now+60,extensionAddress:g3.address});
    assert(success(at(added,owner.address)));
    assert((await owner.wallet.getExtensionsArray()).some(a=>a.equals(g3.address)));
    await assert.rejects(session(contract,owner,'Enroll'),/Unexpected wallet key, identifier or plugins/);
    const removed=await owner.wallet.sendRemoveExtension({seqno:await owner.wallet.getSeqno(),secretKey:owner.keys.secretKey,timeout:chain.now+60,extensionAddress:g3.address});
    assert(success(at(removed,owner.address)));assert.deepEqual(await owner.wallet.getExtensionsArray(),[]);
    evidence.v5ExtensionRejected={add:hash(at(added,owner.address)),remove:hash(at(removed,owner.address))};
  }
  const wrongSigner=await session(contract,owner,'Enroll');
  await assert.rejects(wrongSigner.accept(detachedSignature(wrongSigner.review,g1)),/Wrong wallet signature/);
  evidence.walletReviewDenials.push('wrong signer');
  const cancelledReview=await session(contract,owner,'Enroll');
  cancelledReview.cancel();
  await assert.rejects(cancelledReview.accept(detachedSignature(cancelledReview.review,owner)),/cancelled/);
  evidence.walletReviewDenials.push('cancelled review');
  const expires=await session(contract,owner,'Enroll');
  chain.now+=60;
  await assert.rejects(expires.accept(detachedSignature(expires.review,owner)),/Stale/);
  evidence.walletReviewDenials.push('expired consent');
  const staleSeqno=await session(contract,owner,'Enroll');
  await owner.wallet.sendTransfer({seqno:await owner.wallet.getSeqno(),secretKey:owner.keys.secretKey,timeout:chain.now+60,
    sendMode:SendMode.PAY_GAS_SEPARATELY,messages:[internal({to:funding.address,value:gas,bounce:true})]});
  await assert.rejects(staleSeqno.accept(detachedSignature(staleSeqno.review,owner)),/Stale/);
  evidence.walletReviewDenials.push('wallet seqno changed');
  await accept('enroll',contract,owner,'Enroll',0n,true);
  let verified=await openVerifiedTonSandboxVault({chain,vault:contract});
  assert.equal((await verified.snapshot()).phase,1n);
  await assert.rejects(openVerifiedTonSandboxVault({chain:{},vault:contract}),/Isolated/);
  await assert.rejects(verified.prepare({actor:owner.address,kind:'Enroll'}),/unenrolled/);
  let state=await vault.getStatus();
  assert.equal(state.phase,1n);assert.equal(state.round,1n);assert.equal(state.eligibleAt,BigInt(chain.now)+delay);
  assert(state.owner.equals(owner.address)&&state.destination.equals(recipient.address));
  assert.equal(state.amount,value);assert.equal(state.threshold,2n);
  await deny('unknown opcode',contract,owner,'Heartbeat',1n,false,undefined,beginCell().storeUint(0x4f5600ff,32).storeUint(1n,64).endCell());
  await deny('non-guardian approval',contract,outsider,'Approve',1n);
  await accept('first approval',contract,g1,'Approve',1n);
  assert.deepEqual((await verified.snapshot()).approvals,[g1.address.toRawString()]);
  await assert.rejects(verified.prepare({actor:g1.address,kind:'Approve'}),/already approved/);
  await deny('duplicate guardian',contract,g1,'Approve',1n);
  await accept('second approval',contract,g2,'Approve',1n);
  assert.throws(()=>review.next({actor:g1.address,kind:'Recover',status:state,now:BigInt(chain.now)}),/not eligible/);
  assert.throws(()=>review.next({actor:outsider.address,kind:'Approve',status:state,now:BigInt(chain.now)}),/Wrong wallet role/);
  assert.throws(()=>review.next({actor:g1.address,kind:'Approve',status:{...state,destination:outsider.address},now:BigInt(chain.now)}),/Exact active vault state/);
  await assert.rejects(verified.prepare({actor:g1.address,kind:'Recover'}),/not eligible/);
  await deny('premature recovery with quorum',contract,g1,'Recover',1n);
  chain.now+=90;
  await deny('non-owner heartbeat',contract,g1,'Heartbeat',1n);
  const beforeHeartbeat=await session(contract,g3,'Approve');
  await accept('heartbeat',contract,owner,'Heartbeat',1n);
  await assert.rejects(beforeHeartbeat.accept(detachedSignature(beforeHeartbeat.review,g3)),/Stale/);
  evidence.walletReviewDenials.push('heartbeat invalidates review');
  state=await vault.getStatus();
  assert.equal(state.round,2n);assert.deepEqual((await verified.snapshot()).approvals,[]);assert.equal(state.approvals,0n);assert.equal(state.eligibleAt,BigInt(chain.now)+delay);
  chain.now+=100;
  await deny('stale approval',contract,g1,'Approve',1n);
  await deny('stale heartbeat',contract,owner,'Heartbeat',1n);
  await deny('old round recovery',contract,g1,'Recover',1n);
  await accept('fresh first',contract,g1,'Approve',2n);
  await assert.rejects(verified.prepare({actor:g1.address,kind:'Recover'}),/not eligible/);
  await deny('single guardian after inactivity',contract,g1,'Recover',2n);
  await accept('fresh second',contract,g3,'Approve',2n);
  await deny('unauthorized recovery caller',contract,outsider,'Recover',2n);
  const result=await accept('recover',contract,g1,'Recover',2n);
  const delivered=at(result,recipient.address);assert(success(delivered));assert.equal(delivered.inMessage.info.type,'internal');
  assert.equal(delivered.inMessage.info.value.coins,value);
  const delta=(await balance(recipient.address))-initial;
  assert(delta>0n&&delta<=value);
  assert.equal((await vault.getStatus()).phase,2n);
  verified=await openVerifiedTonSandboxVault({chain,vault:contract});
  assert.equal((await verified.snapshot()).phase,2n);
  await assert.rejects(verified.prepare({actor:g1.address,kind:'Recover'}),/not active/);
  await deny('recovery replay',contract,g1,'Recover',2n);
  await deny('closed reenrollment',contract,owner,'Enroll',0n);
  const other=await build(), cancelled=chain.openContract(other);
  await accept('second vault enrollment',other,owner,'Enroll',0n,true);
  await accept('cancel first approval',other,g1,'Approve',1n);
  await accept('cancel second approval',other,g2,'Approve',1n);
  chain.now+=100;
  await deny('guardian cancellation',other,g1,'Cancel',1n);
  const cancellation=await accept('owner cancellation',other,owner,'Cancel',1n);
  const returned=cancellation.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.src.equals(other.address)&&t.inMessage.info.dest.equals(owner.address));
  assert(success(returned));assert.equal(returned.inMessage.info.value.coins,value);
  assert.equal((await cancelled.getStatus()).phase,3n);
  const reopened=await openVerifiedTonSandboxVault({chain,vault:other});
  assert.equal((await reopened.snapshot()).phase,3n);
  await assert.rejects(reopened.prepare({actor:g1.address,kind:'Recover'}),/not active/);
  await deny('cancel replay',other,owner,'Cancel',1n);
  await deny('cancelled recovery',other,g1,'Recover',1n);
  assert.equal(await balance(recipient.address),initial+delta);
  if(ows)ows.dispose();
  console.log('OMEGAVAULT_TON '+JSON.stringify({engine:'TVM sandbox',verifiedNativeSnapshot:true,detachedWalletV4Signatures:!useOws,detachedWalletV5R1Signatures:useOws,...(useOws?{independentSigner:'open-wallet-standard-1.4.5'}:{}),compiler:'Tolk '+version,codeHash,vault:contract.address.toRawString(),
    cancelledVault:other.address.toRawString(),recipient:recipient.address.toRawString(),principalNano:value.toString(),
    recipientDeltaNano:delta.toString(),deliveryHash:hash(delivered),returnHash:hash(returned),...evidence}));
});


// Deliberately corrupted *separate* emulator account fixtures test the reader,
// not native contract execution. They do not increase the receipt counts.
test('TON verified reader fails closed on noncanonical code and policy',async()=>{
  const chain=await Blockchain.create();chain.now=1700000000;
  const [owner,recipient,guardian]=await Promise.all(['verify-owner','verify-recipient','verify-guardian'].map(name=>chain.treasury(name)));
  const guardians=Dictionary.empty(Dictionary.Keys.Address(),Dictionary.Values.Bool());
  guardians.set(guardian.address,true);
  const contract=await OmegaVault.fromInit(owner.address,recipient.address,guardians,1n,100n,value,1n);
  const verified=await openVerifiedTonSandboxVault({chain,vault:contract});
  await chain.setShardAccount(contract.address,createShardAccount({address:contract.address,code:beginCell().storeUint(0,1).endCell(),
    data:contract.init.data,balance:value}));
  await assert.rejects(verified.snapshot(),/Canonical deployed code required/);
  const wrong=initialData(owner.address,recipient.address,guardians,1n,101n,value,1n);
  await chain.setShardAccount(contract.address,createShardAccount({address:contract.address,code:contract.init.code,data:wrong,balance:value}));
  await assert.rejects(verified.snapshot(),/Canonical enrolled policy required/);
});
