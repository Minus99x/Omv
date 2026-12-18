// Native XRPL signer-list / regular-key authorization. No inactivity guarantee.
import {Client,isValidClassicAddress} from 'xrpl';
const endpoint='ws://127.0.0.1:6006';
const address=a=>{if(!isValidClassicAddress(a))throw Error('Classic address required');return a};
export const localXrpl=()=>new Client(endpoint);
export async function xrplRecoveryClient({client,owner,guardians,threshold,replacement}){
 owner=address(owner);replacement=address(replacement);guardians=guardians.map(address);
 if(owner===replacement||guardians.includes(owner)||guardians.includes(replacement)||new Set(guardians).size!==guardians.length||guardians.length>8||!Number.isInteger(threshold)||threshold<1||threshold>guardians.length)throw Error('Invalid scope');
 const guard=async()=>{
  if(client.url!==endpoint)throw Error('Local standalone required');
  const i=(await client.request({command:'server_info'})).result.info;
  if((i.network_id??0)!==0||i.peers!==0)throw Error('Unexpected server');
 };
 await guard();
 return Object.freeze({
  async enroll(actor){await guard();if(actor!==owner)throw Error('Owner required');return client.autofill({TransactionType:'SignerListSet',Account:owner,SignerQuorum:threshold,SignerEntries:guardians.map(g=>({SignerEntry:{Account:g,SignerWeight:1}}))})},
  async cancel(actor){await guard();if(actor!==owner)throw Error('Owner required');return client.autofill({TransactionType:'SignerListSet',Account:owner,SignerQuorum:0})},
  async rotate(actor){await guard();if(!guardians.includes(actor))throw Error('Guardian required');return client.autofill({TransactionType:'SetRegularKey',Account:owner,RegularKey:replacement,SigningPubKey:''},threshold)}
 });
}
