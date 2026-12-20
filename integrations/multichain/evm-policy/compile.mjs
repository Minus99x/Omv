import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import solc from "solc";
import {keccak256} from "ethers";

const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const oz = path.dirname(require.resolve("@openzeppelin/contracts/package.json"));
assert.equal(JSON.parse(fs.readFileSync(path.join(oz,"package.json"))).version,"5.6.1");
assert.ok(solc.version().startsWith("0.8.26+commit.8a97fa7a"));
const source = "OmegaEthVault.sol";
export function compileVault(evmVersion="paris"){
assert(["paris","byzantium"].includes(evmVersion));
const input = {
  language:"Solidity",
  sources:{[source]:{content:fs.readFileSync(path.join(root,source),"utf8")}},
  settings:{evmVersion,optimizer:{enabled:true,runs:200},
    outputSelection:{"*":{"*":["abi","evm.bytecode.object","evm.deployedBytecode.object"]}}}
};
const response = JSON.parse(solc.compile(JSON.stringify(input),{import:(name)=>{
  if(!name.startsWith("@openzeppelin/contracts/"))return {error:"Unexpected import: "+name};
  const p = path.resolve(oz,name.slice("@openzeppelin/contracts/".length));
  if(!p.startsWith(oz+path.sep))return {error:"Outside pinned dependency"};
  return {contents:fs.readFileSync(p,"utf8")};
}}));
const errors = (response.errors??[]).filter(e=>e.severity==="error");
assert.equal(errors.length,0,errors.map(e=>e.formattedMessage).join("\n"));
const result=response.contracts[source].OmegaEthVault;
return {abi:result.abi,bytecode:"0x"+result.evm.bytecode.object,
  compiler:solc.version(),creationHash:keccak256("0x"+result.evm.bytecode.object)};
}
export const artifact=compileVault();
