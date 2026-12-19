// Portable, scoped enrollment *key proof* exchange. No transaction or
// recovery authorization is carried. The originating session remains the
// only consumer; a signature from a different nonce cannot be imported.
import {localSuiEnrollmentPolicy} from './sui-enrollment-session.mjs';
import {hashPolicy} from './enrollment-core.mjs';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {toBase64} from '@mysten/sui/utils';
import {SUI_LOCALNET_CHAIN as chain,SuiSignPersonalMessage} from '@mysten/wallet-standard';
import {snapshotSelection,currentWalletAccount} from './wallet-account.mjs';
const utf8=new TextEncoder();
const max=65536;
const positive=value=>{
  if(typeof value!=='string'||! /^[1-9][0-9]{0,19}$/.test(value))throw Error('Invalid policy integer');
  return BigInt(value);
};
export function reviewEnrollmentChallenge(message,{origin,chainIdentifier,packageId,account}){
  if(typeof message!=='string'||message.length>max)throw Error('Invalid enrollment challenge');
  const lines=message.split('\n');
  if(lines.length!==11||lines[0]!=='OmegaVault enrollment key proof v1'||
    lines[1]!=='No transfer or recovery authorization'||lines[2]!==origin||
    lines[3]!=='sui'||lines[4]!=='localnet:'+chainIdentifier||lines[5]!==account||
    !/^Signing role (owner|guardian)$/.test(lines[6])||!lines[7].startsWith('Enrollment policy ')||
    !/^[a-f0-9]{64}$/.test(lines[8])||! /^[a-f0-9]{64}$/.test(lines[9])||! /^\d{13}$/.test(lines[10]))
    throw Error('Challenge scope or format mismatch');
  const expires=Number(lines[10]),now=Date.now();
  if(expires<=now||expires>now+300000||String(expires)!==lines[10])throw Error('Challenge expired or invalid');
  const raw=lines[7].slice('Enrollment policy '.length),p=JSON.parse(raw);
  const policy=localSuiEnrollmentPolicy({origin,chainIdentifier,packageId,...(p.scope?.coinType?{coinType:p.scope.coinType,coinId:p.scope.coinId,amountBaseUnits:positive(p.scope.amountBaseUnits)}:{amountMist:positive(p.scope?.amountMist)}),
    owner:p.owner,destination:p.destination,guardians:p.guardians,threshold:p.threshold,delayMs:positive(p.delayMs)});
  const role=policy.owner===account?'owner':policy.guardians.includes(account)?'guardian':null;
  if(!role||lines[6]!=='Signing role '+role||JSON.stringify(policy)!==raw||hashPolicy(raw)!==lines[8])
    throw Error('Enrollment policy or participant mismatch');
  return Object.freeze({message,policy,account,role,expires});
}

export async function signEnrollmentChallenge(selection,message,scope){
  const selected=snapshotSelection(selection),address=selected.identity.address;
  const connected=()=>currentWalletAccount(selected,SuiSignPersonalMessage,'signPersonalMessage');
  const account=connected();
  if(!account)throw Error('Connect an eligible localnet wallet');
  const check=()=>reviewEnrollmentChallenge(message,{...scope,account:address});
  check();
  const bytes=utf8.encode(message),expected=toBase64(bytes);
  const response=await selected.wallet.features[SuiSignPersonalMessage].signPersonalMessage({account,chain,message:bytes});
  if(!connected()||response.bytes!==expected||typeof response.signature!=='string'||response.signature.length>8192)
    throw Error('Wallet account or message changed');
  check();
  const key=await verifyPersonalMessageSignature(bytes,response.signature,{address,offline:true});
  if(key.toSuiAddress()!==address||!connected())throw Error('Invalid enrollment proof');
  check();
  return JSON.stringify({version:1,account:address,message,signature:response.signature});
}

export async function importEnrollmentProof(session,encoded,isCurrent=()=>true){
  if(typeof encoded!=='string'||encoded.length>max*2||!session?.status().active||!isCurrent())return false;
  try{
    const p=JSON.parse(encoded);
    if(p?.version!==1||Object.keys(p).sort().join(',')!=='account,message,signature,version'||
       typeof p.account!=='string'||!session.policy.guardians.includes(p.account)||typeof p.signature!=='string'||p.signature.length>8192||
       p.message!==session.message(p.account))return false;
    return await session.submit(p.account,p.signature,isCurrent);
  }catch{return false;}
}
