import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLocalDelay,formatLocalDelay} from './delay.mjs';
test('localnet enrollment delay round-trips exact seconds, days and milliseconds',()=>{
  for(const [value,unit,ms] of [['1','days',86400000n],['5','seconds',5000n],['5001','milliseconds',5001n]]){
    assert.equal(parseLocalDelay(value,unit),ms);
    assert.deepEqual(formatLocalDelay(ms),{value,unit});
  }
  for(const [value,unit] of [['0','days'],['1.5','seconds'],['18446744073709551616','milliseconds'],['1','hours'],['1','constructor']])
    assert.throws(()=>parseLocalDelay(value,unit));
});
