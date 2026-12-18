// Native Wallet V4 review/sign boundary for the isolated TVM sandbox only.
// SDK owns the wallet transfer encoding; this module never receives a secret key or submits.
import { Address, SendMode } from '@ton/core';
import { signVerify } from '@ton/crypto';
import { Blockchain } from '@ton/sandbox';
import { WalletContractV4 } from '@ton/ton';
import { openVerifiedTonSandboxVault } from './verified-vault.mjs';

export async function prepareTonWalletReview({chain,vault,actor,publicKey,kind}) {
  if (!(chain instanceof Blockchain)) throw Error('Isolated TON sandbox required');
  if (!Address.isAddress(actor)||!Buffer.isBuffer(publicKey)||publicKey.length!==32)
    throw Error('Exact wallet address and public key required');
  const key=Buffer.from(publicKey);
  const wallet=WalletContractV4.create({workchain:0,publicKey:key});
  if (!wallet.address.equals(actor)) throw Error('Public key does not match canonical V4 wallet');
  const verified=await openVerifiedTonSandboxVault({chain,vault});

  async function walletState() {
    const account=await chain.getContract(wallet.address),state=account.accountState;
    const lt=account.lastTransactionLt,hash=account.lastTransactionHash;
    if(state?.type!=='active'||!state.state.code?.equals(wallet.init.code)||!state.state.data)
      throw Error('Canonical active V4 wallet required');
    const data=state.state.data.beginParse();
    const seqno=data.loadUint(32),walletId=data.loadUint(32),pk=data.loadBuffer(32),plugins=data.loadBit();
    data.endParse();
    if(walletId!==wallet.walletId||!key.equals(pk)||plugins)
      throw Error('Unexpected wallet key, identifier or plugins');
    if(seqno!==await chain.openContract(wallet).getSeqno()) throw Error('Wallet seqno mismatch');
    const fresh=await chain.getContract(wallet.address);
    if(fresh.lastTransactionLt!==lt||fresh.lastTransactionHash!==hash)
      throw Error('Wallet changed during read');
    return {seqno,lt,hash};
  }

  const start=await verified.snapshot(),w=await walletState(),now=Number(start.now);
  if(!Number.isSafeInteger(now)||now<=0||now>0xffffffff-60)throw Error('Unsupported wallet time');
  const message=await verified.prepare({actor:wallet.address,kind});
  const timeout=now+60;
  let payload;
  const args={seqno:w.seqno,timeout,sendMode:SendMode.PAY_GAS_SEPARATELY,messages:[message]};
  // Stop inside the SDK's signing callback; no placeholder signed transfer is made.
  const capture=Error('capture unsigned SDK signing cell');
  try {
    await wallet.createTransfer({...args,signer:async cell=>{payload=cell;throw capture;}});
    throw Error('Missing SDK signing callback');
  } catch(e) { if(e!==capture)throw e; }
  if(!payload)throw Error('Missing native signing payload');

  async function requireFresh() {
    const s=await verified.snapshot(),a=await walletState();
    if(s.now<start.now||s.now>=BigInt(timeout)||
      s.lastTransactionLt!==start.lastTransactionLt||s.lastTransactionHash!==start.lastTransactionHash||
      s.phase!==start.phase||s.round!==start.round||
      a.seqno!==w.seqno||a.lt!==w.lt||a.hash!==w.hash)
      throw Error('Stale wallet or vault review');
  }
  await requireFresh();
  let used=false;
  return Object.freeze({
    review:Object.freeze({wallet:wallet.address.toRawString(),vault:vault.address.toRawString(),kind,
      seqno:w.seqno,timeout,round:start.round??0n,principal:verified.details.principal,
      destination:verified.details.destination,attachedNano:message.info.value.coins,payloadBoc:payload.toBoc().toString('base64'),
      payloadHash:payload.hash().toString('hex')}),
    cancel(){used=true;},
    async accept(signature){
      if(used)throw Error('Wallet review already consumed or cancelled');
      // Reserve synchronously before asynchronous native reads.
      used=true;
      if(!Buffer.isBuffer(signature)||signature.length!==64||!signVerify(payload.hash(),signature,key))
        throw Error('Wrong wallet signature or payload');
      const sig=Buffer.from(signature);
      await requireFresh();
      const signed=await wallet.createTransfer({...args,signer:async cell=>{
        if(!cell.equals(payload))throw Error('SDK signing payload changed');
        return sig;
      }});
      await requireFresh();
      return signed;
    }
  });
}
