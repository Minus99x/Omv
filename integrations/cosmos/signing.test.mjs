import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectSecp256k1HdWallet,makeSignDoc,makeSignBytes} from '@cosmjs/proto-signing';
import {SigningStargateClient} from '@cosmjs/stargate';
import {Secp256k1,Secp256k1Signature,sha256} from '@cosmjs/crypto';
import {TxBody,AuthInfo} from 'cosmjs-types/cosmos/tx/v1beta1/tx.js';
import {MsgSend} from 'cosmjs-types/cosmos/bank/v1beta1/tx.js';
import {bankSend} from './transfer.mjs';

test('CosmJS actual native MsgSend signing binds chain, sequence and fixed recipient',async()=>{
  const wallet=await DirectSecp256k1HdWallet.generate(24,{prefix:'cosmos'});
  const recipientWallet=await DirectSecp256k1HdWallet.generate(24,{prefix:'cosmos'});
  const [owner]=await wallet.getAccounts(),[target]=await recipientWallet.getAccounts();
  const client=await SigningStargateClient.offline(wallet);
  const chainId='omega-disposable-1',accountNumber=13n,sequence=2;
  const fee={amount:[{denom:'uatom',amount:'100'}],gas:'100000'};
  const message=bankSend({sender:owner.address,recipient:target.address,amount:'12345',denom:'uatom'});
  const raw=await client.sign(owner.address,[message],fee,'OmegaVault native infrastructure',{accountNumber,sequence,chainId});
  const body=TxBody.decode(raw.bodyBytes);
  const auth=AuthInfo.decode(raw.authInfoBytes);
  assert.equal(body.messages.length,1);
  assert.equal(body.messages[0].typeUrl,message.typeUrl);
  assert.deepEqual(MsgSend.decode(body.messages[0].value),message.value);
  assert.equal(auth.signerInfos[0].sequence,BigInt(sequence));
  assert.deepEqual(auth.fee.amount,fee.amount);
  const sig=Secp256k1Signature.fromFixedLength(raw.signatures[0]);
  const verify=(bodyBytes,authBytes,chain,key=owner.pubkey)=>Secp256k1.verifySignature(sig,
    sha256(makeSignBytes(makeSignDoc(bodyBytes,authBytes,chain,accountNumber))),key);
  assert.equal(await verify(raw.bodyBytes,raw.authInfoBytes,chainId),true);
  assert.equal(await verify(raw.bodyBytes,raw.authInfoBytes,'wrong-chain'),false);
  assert.equal(await verify(raw.bodyBytes,raw.authInfoBytes,chainId,target.pubkey),false);
  auth.signerInfos[0].sequence++;
  assert.equal(await verify(raw.bodyBytes,AuthInfo.encode(auth).finish(),chainId),false);
  const changed=MsgSend.decode(body.messages[0].value);
  changed.toAddress=owner.address;
  body.messages[0].value=MsgSend.encode(changed).finish();
  assert.equal(await verify(TxBody.encode(body).finish(),raw.authInfoBytes,chainId),false);
});
