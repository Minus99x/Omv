// Fee-payer XDR signature acceptance after assembleReviewedPolicyTransaction.
// Signatures may originate from official Core, SDK or another offline signer.
// The helper receives no seed and never broadcasts.
import {Keypair,Networks,StrKey,TransactionBuilder,xdr} from '@stellar/stellar-sdk';

export async function prepareStellarFeePayerReview({transaction,feePayer,state,readState,maximumFee}){
  if(!StrKey.isValidEd25519PublicKey(feePayer)||typeof state?.ledgerIdentity!=='string'||!state.ledgerIdentity||
      state.networkPassphrase!==Networks.STANDALONE||typeof readState!=='function'||
      typeof state.sequence!=='string'||!/^\d+$/.test(state.sequence)||
      !Number.isSafeInteger(state.latestLedger)||state.latestLedger<1||
      typeof maximumFee!=='bigint'||maximumFee<100n||maximumFee>0xffffffffn)
    throw Error('Invalid standalone fee payer scope');
  const scope=Object.freeze({...state});
  const envelope=transaction.toXDR(),tx=TransactionBuilder.fromXDR(envelope,Networks.STANDALONE);
  const kind=tx.toEnvelope().type;
  if(kind!=='envelopeTypeTx'||tx.source!==feePayer||BigInt(tx.sequence)!==BigInt(scope.sequence)+1n||
      tx.signatures.length!==0||tx.operations.length!==1||tx.operations[0].type!=='invokeHostFunction'||
      BigInt(tx.fee)>maximumFee||!tx.ledgerBounds||tx.ledgerBounds.minLedger!==scope.latestLedger||
      tx.ledgerBounds.maxLedger<=scope.latestLedger||tx.ledgerBounds.maxLedger-scope.latestLedger>100)
    throw Error('Invalid reviewed policy fee payer transaction');
  const expiry=tx.ledgerBounds.maxLedger,body=tx.toEnvelope().v1.tx.toXdr('base64');
  const hash=tx.hash(),publicKey=Keypair.fromPublicKey(feePayer);
  let used=false;
  async function fresh(){
    const now=await readState();
    if(now.ledgerIdentity!==scope.ledgerIdentity||now.networkPassphrase!==scope.networkPassphrase||
      now.sequence!==scope.sequence||!Number.isSafeInteger(now.latestLedger)||
      now.latestLedger<scope.latestLedger||now.latestLedger>=expiry)
      throw Error('Stale Stellar fee payer review');
  }
  await fresh();
  return Object.freeze({
    review:Object.freeze({feePayer,ledgerIdentity:scope.ledgerIdentity,networkPassphrase:scope.networkPassphrase,
      sequence:tx.sequence,fee:tx.fee,expiryLedger:expiry,transactionXdr:envelope,transactionHash:Buffer.from(hash).toString('hex')}),
    cancel(){used=true;},
    async accept(signedXdr){
      if(used)throw Error('Stellar review consumed or cancelled');
      used=true;
      if(typeof signedXdr!=='string'||signedXdr.length>262144)throw Error('Invalid signed XDR');
      const parsed=xdr.TransactionEnvelope.fromXdr(Buffer.from(signedXdr,'base64'));
      if(parsed.toXdr('base64')!==signedXdr||parsed.type!=='envelopeTypeTx'||parsed.v1.tx.toXdr('base64')!==body)
        throw Error('Signer changed transaction XDR');
      const signed=TransactionBuilder.fromXDR(signedXdr,Networks.STANDALONE);
      if(signed.signatures.length!==1||!Buffer.from(signed.signatures[0].hint.toXdr()).equals(publicKey.signatureHint())||
          !publicKey.verify(hash,signed.signatures[0].signature))throw Error('Wrong Stellar fee payer signature');
      await fresh();
      return signed;
    }
  });
}
