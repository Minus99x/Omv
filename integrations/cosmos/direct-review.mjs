// Native SIGN_MODE_DIRECT review using the already locked CosmJS packages.
// No key material, private signing, or broadcast authority lives here.
import {encodeSecp256k1Pubkey,pubkeyToAddress} from '@cosmjs/amino';
import {Secp256k1,Secp256k1Signature,sha256} from '@cosmjs/crypto';
import {fromBase64,toBase64} from '@cosmjs/encoding';
import {Registry,encodePubkey,makeAuthInfoBytes,makeSignDoc,makeSignBytes} from '@cosmjs/proto-signing';
import {MsgExecuteContract} from 'cosmjs-types/cosmwasm/wasm/v1/tx.js';
import {TxBody,TxRaw} from 'cosmjs-types/cosmos/tx/v1beta1/tx.js';

const typeUrl='/cosmwasm.wasm.v1.MsgExecuteContract';
const registry=new Registry([[typeUrl,MsgExecuteContract]]);
const eq=(a,b)=>a instanceof Uint8Array&&b instanceof Uint8Array&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function validateFee(fee){
  if(!fee||typeof fee.gas!=='string'||!/^\d+$/.test(fee.gas)||!integer(Number(fee.gas))||Number(fee.gas)<1||
     fee.payer||fee.granter||fee.amount?.length!==1||fee.amount[0].denom!=='stake'||
     typeof fee.amount[0].amount!=='string'||!/^\d+$/.test(fee.amount[0].amount)||BigInt(fee.amount[0].amount)<1n)
    throw Error('Exact positive self-funded local stake fee and gas required');
  return {gas:Number(fee.gas),amount:[{denom:'stake',amount:fee.amount[0].amount}]};
}
export async function prepareCosmosDirectReview({actor,publicKey,fee,read,ttlBlocks=20}){
  if(!(publicKey instanceof Uint8Array)||publicKey.length!==33||![2,3].includes(publicKey[0]))
    throw Error('Compressed secp256k1 public key required');
  const key=Uint8Array.from(publicKey),pubkey=encodeSecp256k1Pubkey(key);
  if(pubkeyToAddress(pubkey,'cosmos')!==actor)throw Error('Public key does not control actor');
  if(!integer(ttlBlocks)||ttlBlocks<1||ttlBlocks>100)throw Error('Local review expiry required');
  const cost=validateFee(fee);
  const initial=await read();
  function checkAccount(a){
    if(!a||a.address!==actor||!integer(a.accountNumber)||!integer(a.sequence)||
       (a.pubkey!==null&&(a.pubkey?.type!==pubkey.type||a.pubkey?.value!==pubkey.value)))
      throw Error('Native account or signer key mismatch');
  }
  checkAccount(initial.account);
  if(initial.chainId!=='ov-cosmos-policy-local-1'||!/^[0-9a-f]{64}$/i.test(initial.firstBlockId)||!integer(initial.height)||
     !integer(initial.height+ttlBlocks)||typeof initial.stateKey!=='string'||initial.message?.typeUrl!==typeUrl||
     initial.message.value.sender!==actor||initial.message.value.funds.length!==0)
    throw Error('Invalid disposable vault review');
  const timeoutHeight=BigInt(initial.height+ttlBlocks);
  const encoded=registry.encodeAsAny(initial.message);
  const bodyBytes=TxBody.encode(TxBody.fromPartial({messages:[encoded],memo:'',timeoutHeight})).finish();
  const authInfoBytes=makeAuthInfoBytes([{pubkey:encodePubkey(pubkey),sequence:initial.account.sequence}],cost.amount,cost.gas,undefined,undefined);
  const {chainId,firstBlockId,stateKey}=initial,accountNumber=initial.account.accountNumber,sequence=initial.account.sequence;
  const document=()=>makeSignDoc(bodyBytes.slice(),authInfoBytes.slice(),chainId,accountNumber);
  let closed=false;
  return Object.freeze({actor,chainId,firstBlockId,timeoutHeight,
    signDoc:document,cancel(){closed=true;},
    async accept(response){
      if(closed)throw Error('Review closed');
      const signed=response?.signed,signature=response?.signature;
      if(!signed||signed.chainId!==chainId||signed.accountNumber!==BigInt(accountNumber)||
         !eq(signed.bodyBytes,bodyBytes)||!eq(signed.authInfoBytes,authInfoBytes))
        throw Error('Wallet changed reviewed sign document');
      if(signature?.pub_key?.type!==pubkey.type||signature.pub_key.value!==pubkey.value||
         typeof signature.signature!=='string')throw Error('Wrong wallet signer');
      const sig=fromBase64(signature.signature);
      if(sig.length!==64||toBase64(sig)!==signature.signature||
         !await Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(sig),sha256(makeSignBytes(document())),key))
        throw Error('Invalid native signature');
      const live=await read();checkAccount(live.account);
      if(live.chainId!==chainId||live.firstBlockId!==firstBlockId||!integer(live.height)||
         BigInt(live.height)>=timeoutHeight||live.account.accountNumber!==accountNumber||live.account.sequence!==sequence||
         live.stateKey!==stateKey||live.message?.typeUrl!==typeUrl||
         !eq(registry.encodeAsAny(live.message).value,encoded.value))
        throw Error('Native account, vault state or review expiry changed');
      if(closed)throw Error('Review closed');
      closed=true;
      return TxRaw.encode(TxRaw.fromPartial({bodyBytes,authInfoBytes,signatures:[sig]})).finish();
    }});
}
