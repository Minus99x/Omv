import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve,posix} from 'node:path';
import {fileURLToPath} from 'node:url';
const compilerSha='d0f2092759c99c3e983cf3dce38f75eb32377bf4cfc904cf34c2a6f8b04356b8';
export function compile(compilerPath){
 const source=readFileSync(compilerPath);
 assert.equal(createHash('sha256').update(source).digest('hex'),compilerSha);
 const require=createRequire(import.meta.url),solc=require(resolve(compilerPath));
 const version=solc.cwrap('solidity_version','string',[])();
 assert.match(version,/0\.8\.31\+commit\.c2812a3d/);
 const entry='contracts/OmegaTronVault.sol',sources={};
 const root=fileURLToPath(new URL('.',import.meta.url));
 function add(id){
  if(sources[id])return;
  assert(id===entry||id.startsWith('@openzeppelin/tron-contracts/'));
  const content=readFileSync(resolve(root,id===entry?id:'../node_modules/'+id),'utf8');
  sources[id]={content};
  for(const match of content.matchAll(/import\s+(?:[^;]*?\sfrom\s+)?["']([^"']+)["']\s*;/g)){
   const path=match[1];add(path.startsWith('.')?posix.normalize(posix.join(posix.dirname(id),path)):path);
  }
 }
 add(entry);
 const input={language:'Solidity',sources,settings:{optimizer:{enabled:true,runs:200},evmVersion:'istanbul',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}}};
 const build=solc.cwrap('solidity_compile','string',['string','number','number']);
 const result=JSON.parse(build(JSON.stringify(input),0,0));
 solc.cwrap('solidity_reset',null,[])();
 const errors=(result.errors??[]).filter(e=>e.severity==='error');assert.deepEqual(errors,[]);
 const contract=result.contracts[entry].OmegaTronVault;
 return {version,compilerSha,abi:contract.abi,bytecode:contract.evm.bytecode.object,runtimeBytecode:contract.evm.deployedBytecode.object,immutableReferences:contract.evm.deployedBytecode.immutableReferences};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const {version,compilerSha,bytecode,abi}=compile(process.argv[2]);
 console.log('TRON_COMPILED',JSON.stringify({version,compilerSha,bytes:bytecode.length/2,bytecodeSha:createHash('sha256').update(Buffer.from(bytecode,'hex')).digest('hex'),functions:abi.filter(x=>x.type==='function').map(x=>x.name)}));
}
