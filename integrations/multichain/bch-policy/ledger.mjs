// Actual BCH Node regtest admission, mined outpoints and independent RPC reads.
// CashScript and Libauth provide all script compilation/signing/serialization.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {compileFile} from 'cashc';
import {Contract,SignatureTemplate,TransactionBuilder,Network} from 'cashscript';
import {publicKeyToP2pkhCashAddress,hash160,binToHex,publicKeyToP2pkhLockingBytecode,decodeTransaction,encodeTransaction,hexToBin} from '@bitauth/libauth';
const [bin,dir]=process.argv.slice(2);assert.ok(bin&&dir);
const cli=(method,...params)=>{
 const result=spawnSync(bin,['-regtest','-datadir='+dir,method,...params.map(String)],{encoding:'utf8',timeout:30000});
 if(result.status!==0)throw Error(method+': '+result.stderr);
 const v=result.stdout.trim();try{return JSON.parse(v)}catch{return v}
};
const expectedGenesis='0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206';
assert.equal(cli('getblockchaininfo').chain,'regtest');
assert.equal(cli('getblockhash',0),expectedGenesis);
assert.equal(cli('getnetworkinfo').connections,0);
const rpcProvider={network:Network.REGTEST,
 getBlockHeight:async()=>cli('getblockcount'),getRawTransaction:async id=>cli('getrawtransaction',id),
 sendRawTransaction:async raw=>cli('sendrawtransaction',raw),
 getUtxos:async()=>{throw Error('Use exact independently verified native outpoint')},
 getUtxosForLockingBytecode:async()=>{throw Error('Use exact independently verified native outpoint')}};
const art=compileFile(fileURLToPath(new URL('./OmegaBchVault.cash',import.meta.url)));
assert.equal(art.compiler.version,'0.14.1');
const keys=Array.from({length:6},()=>new SignatureTemplate(randomBytes(32)));
const [owner,g1,g2,g3,other,rescue]=keys;
const addr=k=>publicKeyToP2pkhCashAddress({publicKey:k.publicKey,prefix:'bchreg'}).address;
const ownerAddress=addr(owner),rescueAddress=addr(rescue),otherAddress=addr(other);
assert.match(ownerAddress,/^bchreg:/);
const miner=cli('getnewaddress');
const mine=n=>cli('generatetoaddress',n,miner);
mine(101);
const sats=x=>BigInt(Math.round(Number(x)*100000000));
const outpoint=(txid,idx)=>{
 const v=cli('gettxout',txid,idx,true);assert.ok(v&&v.scriptPubKey.hex);
 return {txid,vout:idx,satoshis:sats(v.value),lockingBytecode:v.scriptPubKey.hex};
};
const getOut=(txid,script)=>{
 const t=cli('getrawtransaction',txid,true);
 const v=t.vout.find(x=>x.scriptPubKey.hex===script);assert.ok(v);
 return outpoint(txid,v.n);
};
const contract=new Contract(art,[owner.publicKey,g1.publicKey,g2.publicKey,g3.publicKey,hash160(rescue.publicKey),5n],{provider:rpcProvider,contractType:'p2sh32'});
const nativeOwnerScript=binToHex(publicKeyToP2pkhLockingBytecode({publicKey:owner.publicKey}));
const rescueScript=binToHex(publicKeyToP2pkhLockingBytecode({publicKey:rescue.publicKey}));
const evidence={runtime:cli('getnetworkinfo').subversion,network:'BCH regtest',genesis:expectedGenesis,
 compiler:art.compiler,redeemScriptSha256:createHash('sha256').update(Buffer.from(contract.bytecode,'hex')).digest('hex'),
 vault:contract.address,owner:ownerAddress,rescue:rescueAddress,delayBlocks:5,feeSats:'1000',receipts:{},denials:{}};
const build=(u,unlock,to,sequence=0xffffffff,amount=u.satoshis-1000n)=>
 new TransactionBuilder({provider:rpcProvider,maximumFeeSatoshis:1000n,maximumFeeSatsPerByte:10}).addInput(u,unlock,{sequence}).addOutput({to,amount}).build();
const deny=(label,raw,u)=>{
 const pre=cli('testmempoolaccept',JSON.stringify([raw]))[0];
 assert.equal(pre.allowed,false,label+': unexpected mempool acceptance');
 let error;
 try{cli('sendrawtransaction',raw)}catch(e){error=e.message}
 assert.ok(error,label+': unexpected broadcast');
 if(u)assert.ok(cli('gettxout',u.txid,u.vout,true),label+': input unexpectedly consumed');
 evidence.denials[label]={txid:pre.txid,reason:pre['reject-reason'],error:error.trim()};
 console.log('BCH_DENIED',label,pre['reject-reason']);
};
const confirm=(label,raw,u,expectedScript)=>{
 const id=cli('sendrawtransaction',raw);mine(1);
 const t=cli('getrawtransaction',id,true);
 assert.ok(t.confirmations>=1);
 const block=cli('getblock',t.blockhash,1);
 assert.ok(block.tx.includes(id));assert.ok(!cli('gettxout',u.txid,u.vout,true));
 assert.equal(t.vin.length,1);assert.equal(t.vin[0].txid,u.txid);
 const created=getOut(id,expectedScript);
 assert.equal(created.satoshis,u.satoshis-1000n);
 assert.equal(t.vout.length,1);
 evidence.receipts[label]={txid:id,block:t.blockhash,height:block.height,spent:u.txid+':'+u.vout,output:created.vout,receivedSats:String(created.satoshis),script:created.lockingBytecode};
 console.log('BCH_CONFIRMED',label,id,block.height,String(created.satoshis));
 return created;
};
const fund=()=>{
 const txid=cli('sendtoaddress',ownerAddress,1);
 mine(1);return getOut(txid,nativeOwnerScript);
};
const enrollInput=fund();
const validEnrollment=build(enrollInput,owner.unlockP2PKH(),contract.address);
const altered=decodeTransaction(hexToBin(validEnrollment));assert.equal(typeof altered,'object');
altered.inputs[0].unlockingBytecode[10]^=1;
deny('wrongOwnerEnrollmentSignature',binToHex(encodeTransaction(altered)),enrollInput);
let u=confirm('enroll',build(enrollInput,owner.unlockP2PKH(),contract.address),enrollInput,contract.lockingBytecode);
const recover=(u,a,b,pair=0n,to=rescueAddress,seq=5)=>build(u,contract.unlock.recover(a,b,pair),to,seq);
deny('early',recover(u,g1,g2),u);
deny('wrongHeartbeatSigner',build(u,contract.unlock.heartbeat(other),contract.address),u);
deny('heartbeatRedirect',build(u,contract.unlock.heartbeat(owner),otherAddress),u);
deny('guardianCancel',build(u,contract.unlock.cancel(g1),ownerAddress),u);
mine(5);
deny('singleGuardian',recover(u,g1,g1),u);
deny('outsiderGuardian',recover(u,g1,other),u);
deny('wrongDestination',recover(u,g1,g2,0n,otherAddress),u);
const oldApproved=recover(u,g1,g2);assert.equal(cli('testmempoolaccept',JSON.stringify([oldApproved]))[0].allowed,true);
u=confirm('heartbeat',build(u,contract.unlock.heartbeat(owner),contract.address),u,contract.lockingBytecode);
deny('staleApprovedOutpoint',oldApproved,u);
deny('resetEarly',recover(u,g1,g2),u);
mine(5);
deny('resetUnderQuorum',recover(u,g1,g1),u);
const recoveredRaw=recover(u,g2,g3,2n);
const recovered=confirm('recover',recoveredRaw,u,rescueScript);
deny('exactReplay',recoveredRaw);
assert.ok(cli('gettxout',recovered.txid,recovered.vout,true));
const input2=fund();
const cancelled=confirm('enrollCancel',build(input2,owner.unlockP2PKH(),contract.address),input2,contract.lockingBytecode);
const canceledRaw=build(cancelled,contract.unlock.cancel(owner),ownerAddress);
const returned=confirm('cancel',canceledRaw,cancelled,nativeOwnerScript);
deny('canceledRecovery',recover(cancelled,g1,g2));
deny('canceledReplay',canceledRaw);
assert.equal(cli('getnetworkinfo').connections,0);
evidence.receivedSats=String(recovered.satoshis);evidence.returnedSats=String(returned.satoshis);evidence.heartbeatInvalidatedSignedOldOutpoint=true;evidence.verified=true;
console.log('OMEGAVAULT_BCH_POLICY '+JSON.stringify(evidence));
