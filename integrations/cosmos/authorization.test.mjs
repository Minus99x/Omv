import test from 'node:test';
import assert from 'node:assert/strict';
import {SendAuthorization} from 'cosmjs-types/cosmos/bank/v1beta1/authz.js';
import {MsgSend} from 'cosmjs-types/cosmos/bank/v1beta1/tx.js';
import {grantFixedSend,delegatedSend,revokeFixedSend} from './authorization.mjs';

const p={owner:'owner',delegate:'guardian-account',destination:'rescue',denom:'stake',amount:'1000000',expiresAt:2000000000n};
test('grant is narrow native bank authorization, not unrestricted GenericAuthorization',()=>{
  const grant=grantFixedSend(p);
  assert.equal(grant.typeUrl,'/cosmos.authz.v1beta1.MsgGrant');
  assert.equal(grant.value.granter,p.owner);
  assert.equal(grant.value.grantee,p.delegate);
  const a=grant.value.grant.authorization;
  assert.equal(a.typeUrl,SendAuthorization.typeUrl);
  assert.deepEqual(SendAuthorization.decode(a.value),{spendLimit:[{denom:p.denom,amount:p.amount}],allowList:[p.destination]});
  assert.deepEqual(grant.value.grant.expiration,{seconds:p.expiresAt,nanos:0});
});
test('grant rejects self-delegation, delegate payout, zero amount and implicit expiry',()=>{
  for(const change of [{delegate:p.owner},{delegate:p.destination},{amount:'0'},{expiresAt:0n},{expiresAt:undefined}]){
    assert.throws(()=>grantFixedSend({...p,...change}));
  }
});
test('native exec and revoke target only the encoded bank message',()=>{
  const exec=delegatedSend(p);
  assert.equal(exec.typeUrl,'/cosmos.authz.v1beta1.MsgExec');
  assert.equal(exec.value.grantee,p.delegate);
  assert.equal(exec.value.msgs.length,1);
  assert.equal(exec.value.msgs[0].typeUrl,MsgSend.typeUrl);
  assert.deepEqual(MsgSend.decode(exec.value.msgs[0].value),{fromAddress:p.owner,toAddress:p.destination,amount:[{denom:p.denom,amount:p.amount}]});
  assert.deepEqual(revokeFixedSend(p),{typeUrl:'/cosmos.authz.v1beta1.MsgRevoke',value:{granter:p.owner,grantee:p.delegate,msgTypeUrl:MsgSend.typeUrl}});
});
