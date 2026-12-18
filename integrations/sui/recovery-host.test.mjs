import test from 'node:test';
import assert from 'node:assert/strict';
import {localRpcRequest,startLocalRecoveryHost} from './recovery-host.mjs';
const expectedHost='127.0.0.1:4173';
const req={method:'POST',url:'/sui.rpc.v2.LedgerService/GetObject',host:expectedHost,origin:'http://'+expectedHost,expectedHost,contentType:'application/grpc-web+proto'};
test('local recovery host permits only exact same-origin typed RPCs',()=>{
  assert.equal(localRpcRequest(req),true);
  for(const change of [{origin:'https://outside.invalid'},{origin:undefined},{host:'evil.invalid'},{method:'GET'},{url:'http://other.invalid/'},{url:'/sui.rpc.v2.LedgerService/GetObject?target=remote'},{url:'/sui.rpc.v2.SubscriptionService/SubscribeCheckpoints'},{contentType:'application/json'}])
    assert.equal(localRpcRequest({...req,...change}),false);
});
test('local recovery host cannot start without explicit isolation or valid scope',async()=>{
  const previous=process.env.OMEGAVAULT_ISOLATED_LEDGER;
  delete process.env.OMEGAVAULT_ISOLATED_LEDGER;
  try{
    await assert.rejects(startLocalRecoveryHost({}),/Isolated ledger/);
    process.env.OMEGAVAULT_ISOLATED_LEDGER='1';
    await assert.rejects(startLocalRecoveryHost({packageId:'https://other.invalid',chainIdentifier:'bad'}),/Invalid deployment/);
  }finally{if(previous===undefined)delete process.env.OMEGAVAULT_ISOLATED_LEDGER;else process.env.OMEGAVAULT_ISOLATED_LEDGER=previous;}
});

import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
test('standalone browser entry bundles successfully without test-only keys',async()=>{
  const result=await build({entryPoints:[fileURLToPath(new URL('./recovery-host-entry.mjs',import.meta.url))],bundle:true,write:false,format:'iife',platform:'browser'});
  assert(result.outputFiles[0].contents.length>1000);
  assert(!result.outputFiles[0].text.includes('Owner wallet'));
});
