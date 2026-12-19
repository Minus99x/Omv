// Native transaction review: use the upstream TronWeb protobuf encoder and
// recover the actual ECDSA signer. No private key or broadcast authority.
import {TronWeb,utils} from 'tronweb';
const canon=value=>TronWeb.address.fromHex(TronWeb.address.toHex(value));
const hex=value=>typeof value==='string'&&/^(?:[0-9a-f]{2})+$/i.test(value);
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value);
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const methods={heartbeat:'heartbeat()',cancel:'cancel()',approve:'approve(uint256)',recover:'recover(uint256)'};

export function requireTronOwnerPermission(account,actor){
  if(!account?.address||canon(account.address)!==actor)throw Error('Native account mismatch');
  // An absent explicit owner permission is the native default. If configured,
  // this detached route supports only the original single-address owner key.
  const permission=account.owner_permission;
  if(permission!==undefined&&(
    permission.id!==undefined&&permission.id!==0||permission.type!==undefined&&permission.type!==0&&permission.type!=='Owner'||
    permission.keys?.length!==1||canon(permission.keys[0].address)!==actor||
    !integer(permission.threshold)||permission.threshold<1||!integer(permission.keys[0].weight)||permission.keys[0].weight<permission.threshold))
    throw Error('Unsupported owner permission');
  return JSON.stringify(permission??null);
}
export async function prepareTronDetachedReview({actor,vault,kind,epoch,transaction,genesisId,read}){
  actor=canon(actor);vault=canon(vault);
  if(!digest(genesisId)||!Object.hasOwn(methods,kind)||typeof epoch!=='bigint'||epoch<1n||epoch>=2n**256n)
    throw Error('Expected reviewed local policy action');
  const tx=structuredClone(transaction),raw=tx?.raw_data,c=raw?.contract?.[0],value=c?.parameter?.value;
  const data=TronWeb.sha3(methods[kind]).slice(2,10)+(['approve','recover'].includes(kind)?epoch.toString(16).padStart(64,'0'):'');
  if(tx.visible!==false&&tx.visible!==undefined||tx.signature!==undefined||!digest(tx.txID)||!hex(tx.raw_data_hex)||
    raw.contract.length!==1||c.type!=='TriggerSmartContract'||(c.Permission_id??0)!==0||
    c.parameter.type_url!=='type.googleapis.com/protocol.TriggerSmartContract'||
    canon(value.owner_address)!==actor||canon(value.contract_address)!==vault||value.data.toLowerCase()!==data||
    (value.call_value??0)!==0||(value.call_token_value??0)!==0||(value.token_id??0)!==0||
    raw.fee_limit!==500_000_000||!integer(raw.timestamp)||!integer(raw.expiration)||raw.expiration<=raw.timestamp||
    raw.expiration-raw.timestamp>300000||!utils.transaction.txCheck(tx))
    throw Error('Native TRON transaction differs from reviewed action');
  const initial=await read();
  if(initial.genesisId!==genesisId||typeof initial.stateKey!=='string'||!integer(initial.timestamp)||initial.timestamp>=raw.expiration)
    throw Error('Unexpected local ledger or expired review');
  const permission=requireTronOwnerPermission(initial.account,actor);
  let closed=false;
  const publicRequest=Object.freeze({chainId:'tron:localnet',genesisId,actor,txID:tx.txID.toLowerCase(),unsignedHex:tx.raw_data_hex.toLowerCase()});
  async function check(){
    if(closed)throw Error('Review closed');
    const live=await read();
    if(live.genesisId!==genesisId||live.stateKey!==initial.stateKey||!integer(live.timestamp)||live.timestamp<initial.timestamp||
      live.timestamp>=raw.expiration||requireTronOwnerPermission(live.account,actor)!==permission)
      throw Error('Native ledger, policy, permission or expiry changed');
    if(closed)throw Error('Review closed');
  }
  return Object.freeze({request:publicRequest,cancel(){closed=true;},async accept(request,signature){
    await check();
    if(!request||Object.keys(publicRequest).some(k=>request[k]!==publicRequest[k]))throw Error('External TRON review changed');
    if(typeof signature!=='string'||!/^[0-9a-f]{130}$/i.test(signature)||
      ![0,1].includes(parseInt(signature.slice(-2),16)))throw Error('Malformed compact native signature');
    if(canon(utils.crypto.ecRecover(publicRequest.txID,signature))!==actor)throw Error('Wrong native signer');
    await check();
    closed=true;
    return {...structuredClone(tx),signature:[signature.toLowerCase()]};
  }});
}
