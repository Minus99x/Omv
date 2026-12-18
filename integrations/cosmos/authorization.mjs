// Reuse native x/authz bank authorization. This is a reduced capability:
// the owner can revoke, but expiration is NOT an inactivity lower bound.
// Never offer this as the complete OmegaVault recovery policy.
import {SendAuthorization} from 'cosmjs-types/cosmos/bank/v1beta1/authz.js';
import {MsgSend} from 'cosmjs-types/cosmos/bank/v1beta1/tx.js';
import {bankSend} from './transfer.mjs';

export function grantFixedSend({owner,delegate,destination,amount,denom,expiresAt}){
  const {value}=bankSend({sender:owner,recipient:destination,amount,denom});
  if(typeof delegate!=='string'||!delegate||delegate===owner||delegate===destination)throw Error('distinct delegate required');
  if(typeof expiresAt!=='bigint'||expiresAt<=0n)throw Error('explicit expiration required');
  const authorization=SendAuthorization.fromPartial({spendLimit:value.amount,allowList:[destination]});
  return {typeUrl:'/cosmos.authz.v1beta1.MsgGrant',value:{granter:owner,grantee:delegate,grant:{
    authorization:{typeUrl:SendAuthorization.typeUrl,value:SendAuthorization.encode(authorization).finish()},
    expiration:{seconds:expiresAt,nanos:0}
  }}};
}
export function delegatedSend({owner,delegate,destination,amount,denom}){
  const {value}=bankSend({sender:owner,recipient:destination,amount,denom});
  if(typeof delegate!=='string'||!delegate||delegate===owner)throw Error('distinct delegate required');
  return {typeUrl:'/cosmos.authz.v1beta1.MsgExec',value:{grantee:delegate,msgs:[
    {typeUrl:MsgSend.typeUrl,value:MsgSend.encode(MsgSend.fromPartial(value)).finish()}
  ]}};
}
export function revokeFixedSend({owner,delegate}){
  if(typeof owner!=='string'||!owner||typeof delegate!=='string'||!delegate||owner===delegate)throw Error('distinct delegate required');
  return {typeUrl:'/cosmos.authz.v1beta1.MsgRevoke',value:{granter:owner,grantee:delegate,msgTypeUrl:MsgSend.typeUrl}};
}
