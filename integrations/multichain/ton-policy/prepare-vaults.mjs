// Build canonical StateInit using unchanged native Tolk policy/compiler.
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
// Same pinned SDK instance as the existing policy serializer.
const {Address,Dictionary,beginCell,storeStateInit}=createRequire(new URL('../../ton/tolk-vault.mjs',import.meta.url))('@ton/core');
import {compileVault,OmegaVault} from '../../ton/tolk-vault.mjs';
const req=JSON.parse(readFileSync(0,'utf8'));
const {codeHash,version}=await compileVault();
if(codeHash!=='ca1a2317a128a4ae3db20e4867a89e5ed45a1d3173bc4f8928a7e0c4b81a90cb')throw Error('Unexpected reviewed code');
const guardians=Dictionary.empty(Dictionary.Keys.Address(),Dictionary.Values.Bool());
for(const address of req.guardians)guardians.set(Address.parseRaw(address),true);
const b64=c=>c.toBoc({idx:false}).toString('base64');
const out={codeHash,version,vaults:{}};
for(const [label,threshold] of [['recovery',2],['cancel',2],['badThreshold',4],['badOwner',2]]){
 const vault=await OmegaVault.fromInit(Address.parseRaw(req.owner),Address.parseRaw(req.destination),guardians,threshold,req.delay,BigInt(req.amount),BigInt('0x'+randomBytes(32).toString('hex')));
 out.vaults[label]={address:vault.address.toRawString(),stateInit:b64(beginCell().store(storeStateInit(vault.init)).endCell()),configHash:vault.init.data.refs[0].hash().toString('hex')};
}
console.log(JSON.stringify(out));
