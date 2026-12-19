// Public-only review process for the disposable integration harness.
import {createInterface} from 'node:readline';
import {prepareBitcoinPsbtReview} from './psbt-review.mjs';
let review;
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  try{
    const {scope,response,negative}=JSON.parse(line);
    if(scope){
      review?.cancel();
      review=prepareBitcoinPsbtReview({...scope,valueSatoshis:BigInt(scope.valueSatoshis),feeSatoshis:BigInt(scope.feeSatoshis)});
      console.log(JSON.stringify({request:review.request}));
      continue;
    }
    if(!review)throw Error('No pending review');
    if(negative){
      for(const bad of [{...response,psbt:response.psbt+'A'},{...response,publicKey:'02'+'00'.repeat(32)},
        {...response,signature:response.signature.slice(0,-4)+(parseInt(response.signature.slice(-4,-2),16)^1).toString(16).padStart(2,'0')+response.signature.slice(-2)}]){
        let rejected=false;try{review.accept(bad);}catch{rejected=true;}
        if(!rejected)throw Error('Invalid response accepted');
      }
    }
    const signed=review.accept(response);
    if(negative){let rejected=false;try{review.accept(response);}catch{rejected=true;}if(!rejected)throw Error('Review accepted twice');}
    console.log(JSON.stringify({signed,negativeChecked:!!negative}));
  }catch(error){console.log(JSON.stringify({error:String(error.message).slice(0,200)}));}
}
