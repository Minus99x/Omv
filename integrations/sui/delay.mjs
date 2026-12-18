// Localnet UI only: convert an explicit whole-number time unit without
// truncation, floating point arithmetic, or changing the verified policy.
const UNITS=Object.freeze({days:86400000n,seconds:1000n,milliseconds:1n});
export function parseLocalDelay(value,unit){
  if(typeof value!=='string'||!/^\d{1,20}$/.test(value)||!Object.hasOwn(UNITS,unit))
    throw Error('Invalid inactivity period');
  const ms=BigInt(value)*UNITS[unit];
  if(ms<1n||ms>=2n**64n)throw Error('Invalid inactivity period');
  return ms;
}
export function formatLocalDelay(ms){
  const value=BigInt(ms);
  for(const [unit,size] of Object.entries(UNITS)){
    if(value%size===0n)return {value:String(value/size),unit};
  }
  throw Error('Invalid inactivity period');
}
