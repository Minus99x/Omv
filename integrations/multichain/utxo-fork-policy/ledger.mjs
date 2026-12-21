// Disposable, incomplete Phase B experiment. NOT a canonical recovery vault.
// Reuse the already-pinned Bitcoin-derived wire/script/crypto libraries; the
// independent Litecoin and Dogecoin nodes, not JS, determine acceptance.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as btc from 'bitcoinjs-lib';
import { ECPairFactory } from 'ecpair';
import * as secp from '@bitcoinerlab/secp256k1';

const [chain, cli, datadir, genesis, archiveSha256] = process.argv.slice(2);
const settings = {
  litecoin: { version: 210400, fee: 100_000n, genesis: '530827f38f93b43ed12af0b3ad25a288dc02ed74d6d7857862df51fc56c416f9', hash: '857fc41091f2bae65c3bf0fd4d388fca915fc93a03f16dd2578ac3cc92898390' },
  dogecoin: { version: 1140900, fee: 10_000_000n, genesis: '3d2160a3b5dc4a9d62e7e66a295f70313ac808440ef7400d6c0772171ce973a5', hash: '4f227117b411a7c98622c970986e27bcfc3f547a72bef65e7d9e82989175d4f8' },
};
const config = settings[chain];
assert(config && config.genesis === genesis && config.hash === archiveSha256);
const base = ['-regtest', '-datadir=' + datadir];
const rawRpc = (method, args = [], deny = false) => {
  const r = spawnSync(cli, [...base, method, ...args.map(String)], {encoding:'utf8',timeout:120_000,maxBuffer:8_000_000});
  if (r.error) throw r.error;
  if (deny) {
    assert.notEqual(r.status, 0, 'Unexpected native acceptance: '+method);
    return r.stderr.trim();
  }
  assert.equal(r.status, 0, method + ': ' + r.stderr);
  const out = r.stdout.trim();
  try { return JSON.parse(out); } catch { return out; }
};
const rpc = (m,...a) => rawRpc(m,a);
const deny = (m,...a) => rawRpc(m,a,true);
const hex = bytes => Buffer.from(bytes).toString('hex');
const bytes = h => Buffer.from(h,'hex');
const checkNetwork = () => assert.equal(rpc('getnetworkinfo').connections, 0);
const info = rpc('getnetworkinfo');
assert.equal(info.version,config.version);
assert.equal(rpc('getblockchaininfo').chain,'regtest');
assert.equal(rpc('getblockhash',0),genesis);
assert.equal(rpc('getblockcount'),0);
checkNetwork();
if (chain === 'litecoin') {
  rpc('createwallet','omega-reduced');
  base.push('-rpcwallet=omega-reduced');
}
const miner = chain === 'litecoin' ? rpc('getnewaddress','','legacy') : rpc('getnewaddress');
const mine = n => chain === 'litecoin' ? rpc('generatetoaddress',n,miner) : rpc('generate',n);
const csvState = () => {
  const b = rpc('getblockchaininfo');
  return b.softforks?.csv?.active === true || b.bip9_softforks?.csv?.status === 'active';
};
const cltvState = () => rpc('getblockchaininfo').softforks?.some(x=>x.id==='bip65'&&x.reject?.status===true);
const relative=chain==='litecoin';
// Litecoin stock regtest's empty MWEB extension block fails once MWEB
// activates at the current wall clock. A valid historical mining timestamp
// predating MWEB's BIP9 start avoids it; CSV activation remains height 432.
if (relative) rpc('setmocktime',1590000000);
mine(110);
if (relative) {
  mine(322);
  assert(csvState(),'Native Litecoin CSV not active');
} else {
  // Dogecoin's stock miner does not signal CSV version bits. Its independent
  // CLTV activation at height 1351 is the supported test path. No consensus
  // override, artificial BIP9 signalling, or claim of native relative delay.
  for (let i=0; rpc('getblockcount')<1351 && i<10; i++) mine(Math.min(144,1351-rpc('getblockcount')));
  assert(cltvState(),'Native Dogecoin CLTV not active');
}
const evidence = {schema:'omegavault.utxo-fork-reduced-regtest.v1',chain,genesis,archiveSha256,coreVersion:info.version,subversion:info.subversion,delayBlocks:6,lockMechanism:relative?'BIP68/112 CSV':'BIP65 CLTV',csvActive:csvState(),cltvActive:relative?null:cltvState(),regtestMockTime:relative?1590000000:null,activationHeight:rpc('getblockcount'),receipts:{},denials:{},canonicalRecovery:false,unsupported:['Native immutable rescue recipient','Ordinary wallet activity does not reset enrolled outpoint age',...(!relative?['Relative timelock not active in stock Dogecoin regtest; owner must renew into a new absolute-height script']:[])]};
const kp = ECPairFactory(secp);
const keys = Array.from({length:7},()=>kp.makeRandom({rng:randomBytes}));
assert.equal(new Set(keys.map(k=>hex(k.publicKey))).size,keys.length);
const [owner,g1,g2,g3,rescue,alternate,outsider]=keys;
const p2pkh = k => btc.payments.p2pkh({pubkey:k.publicKey}).output;
const op = btc.opcodes;
const policy = (deadline) => {
  const redeem=btc.script.compile([op.OP_IF,owner.publicKey,op.OP_CHECKSIG,op.OP_ELSE,btc.script.number.encode(relative?6:deadline),relative?op.OP_CHECKSEQUENCEVERIFY:op.OP_CHECKLOCKTIMEVERIFY,op.OP_DROP,op.OP_2,g1.publicKey,g2.publicKey,g3.publicKey,op.OP_3,op.OP_CHECKMULTISIG,op.OP_ENDIF]);
  return {redeem,deadline,output:btc.payments.p2sh({redeem:{output:redeem}}).output};
};
const address = output => {
  const decoded = rpc('decodescript',hex(output));
  const result = decoded.address ?? decoded.addresses?.[0];
  assert.equal(typeof result,'string','native address decoding');
  return result;
};
const baseUnits = value => BigInt(Math.round(value*1e8));
const outpoint = (txid, output, expected) => {
  const tx = rpc('getrawtransaction',txid,true);
  const found = tx.vout.filter(v=>v.scriptPubKey.hex===hex(output)&&baseUnits(v.value)===expected);
  assert.equal(found.length,1,'expected exact unique output');
  const point = {txid,vout:found[0].n,value:expected};
  const utxo=rpc('gettxout',txid,point.vout);
  assert(utxo.confirmations>=1 && baseUnits(utxo.value)===expected);
  return point;
};
const fundOwner = () => {
  const amount=1_000_000_000n;
  const txid=rpc('sendtoaddress',address(p2pkh(owner)),'10.0');
  mine(1);
  return outpoint(txid,p2pkh(owner),amount);
};
const build = (point,output,sequence,scriptCode,unlock,locktime=0) => {
  const tx = new btc.Transaction();
  tx.version=2;
  tx.locktime=locktime;
  tx.addInput(bytes(point.txid).reverse(), point.vout, sequence);
  const value=point.value-config.fee;
  assert(value>0n);
  tx.addOutput(output,value);
  const hash=tx.hashForSignature(0,scriptCode,btc.Transaction.SIGHASH_ALL);
  const sig=k=>btc.script.signature.encode(k.sign(hash),btc.Transaction.SIGHASH_ALL);
  tx.setInputScript(0,btc.script.compile(unlock(sig)));
  return {raw:tx.toHex(),txid:tx.getId(),output,value};
};
const ownerSpend=(point,output)=>build(point,output,0xffffffff,point.policy.redeem,sig=>[sig(owner),op.OP_1,point.policy.redeem]);
const guardianSpend=(point,output,signers,sequence=relative?6:0xfffffffe)=>build(point,output,sequence,point.policy.redeem,sig=>[op.OP_0,...signers.map(sig),op.OP_0,point.policy.redeem],relative?0:point.policy.deadline);
const reject = (label,tx,pattern) => {
  const message=deny('sendrawtransaction',tx.raw);
  assert.match(message,pattern,label+': wrong reason');
  evidence.denials[label]=message;
};
const confirm=(label,tx,point)=>{
  assert.equal(rpc('sendrawtransaction',tx.raw),tx.txid);
  const block=mine(1)[0], actual=rpc('getrawtransaction',tx.txid,true);
  assert.equal(actual.blockhash,block);
  assert.equal(actual.vin.length,1);
  assert.equal(actual.vin[0].txid,point.txid);
  assert.equal(actual.vin[0].vout,point.vout);
  assert(['',null].includes(rpc('gettxout',point.txid,point.vout)),'input not consumed');
  const result=outpoint(tx.txid,tx.output,tx.value);
  evidence.receipts[label]={txid:result.txid,vout:result.vout,blockHash:block,height:rpc('getblockcount'),spent:{txid:point.txid,vout:point.vout},recipientScript:hex(tx.output),receivedBaseUnits:String(result.value)};
  return result;
};
const fresh = label => {
  const point=fundOwner();
  const pol=policy(rpc('getblockcount')+6);
  const tx=build(point,pol.output,0xffffffff,p2pkh(owner),sig=>[sig(owner),owner.publicKey]);
  const unauthorized=build(point,pol.output,0xffffffff,p2pkh(owner),sig=>[sig(outsider),owner.publicKey]);
  if (!evidence.denials.unauthorizedEnrollment) reject('unauthorizedEnrollment',unauthorized,/script|signature/i);
  return {...confirm(label,tx,point),policy:pol};
};
const waitMaturity=point=>{
  if (relative) mine(5);
  else { const n=point.policy.deadline-rpc('getblockcount'); if(n>0) mine(n); }
};
let point=fresh('ownerEnrollment');
const intended=p2pkh(rescue);
const alternative=p2pkh(alternate);
const quorum=guardianSpend(point,intended,[g1,g2]);
reject('immatureQuorum',quorum,/non-BIP68-final|non-final|sequence|locktime/i);
waitMaturity(point);
reject('singleGuardian',guardianSpend(point,intended,[g1]),/script|signature|stack/i);
reject('duplicateGuardian',guardianSpend(point,intended,[g1,g1]),/script|signature|stack/i);
reject('outsider',guardianSpend(point,intended,[g1,outsider]),/script|signature|stack/i);
reject('disabledSequence',guardianSpend(point,intended,[g1,g2],0xffffffff),/script|sequence|locktime/i);
confirm('guardianQuorumRecovery',quorum,point);
reject('confirmedReplay',quorum,/already|missing|spent/i);

point=fresh('renewalEnrollment');
const stale=guardianSpend(point,intended,[g1,g3]);
waitMaturity(point);
const renewedPolicy=policy(rpc('getblockcount')+6);
const renewed={...confirm('ownerHeartbeatRenewal',ownerSpend(point,renewedPolicy.output),point),policy:renewedPolicy};
reject('staleApproval',stale,/missing|spent|already/i);
const newQuorum=guardianSpend(renewed,intended,[g1,g3]);
reject('heartbeatResetsAge',newQuorum,/non-BIP68-final|non-final|sequence|locktime/i);
waitMaturity(renewed);
// A deliberately unsafe alternative signed by a valid mature quorum must be
// accepted if the missing destination guarantee is real. Do not use this
// script in production; the counterexample is the intended result.
confirm('nativeArbitraryRecipientCounterexample',guardianSpend(renewed,alternative,[g1,g3]),renewed);

point=fresh('cancelEnrollment');
const pending=guardianSpend(point,intended,[g2,g3]);
waitMaturity(point);
confirm('ownerCancel',ownerSpend(point,p2pkh(owner)),point);
reject('canceledApproval',pending,/missing|spent|already/i);
checkNetwork();
evidence.peerCount=0;
evidence.fixedDestinationEnforced=false;
evidence.intendedRecipientScript=hex(intended);
evidence.alternativeRecipientScript=hex(alternative);
assert.notEqual(evidence.intendedRecipientScript,evidence.alternativeRecipientScript);
console.log(JSON.stringify(evidence,null,2));
