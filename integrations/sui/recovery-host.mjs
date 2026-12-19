import {createServer} from 'node:http';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {SuiGrpcClient} from '@mysten/sui/grpc';
import {verifyImmutableDeployment} from './immutable-deployment.mjs';

const RPC='http://127.0.0.1:9000';
const paths=new Set([
  'LedgerService/GetServiceInfo','LedgerService/GetObject','LedgerService/BatchGetObjects',
  'LedgerService/GetTransaction','LedgerService/BatchGetTransactions','LedgerService/GetCheckpoint','LedgerService/GetEpoch',
  'StateService/GetBalance','StateService/GetCoinInfo','StateService/ListBalances','StateService/ListOwnedObjects','StateService/ListDynamicFields',
  'MovePackageService/GetPackage','MovePackageService/GetFunction','MovePackageService/GetDatatype',
  'TransactionExecutionService/SimulateTransaction','TransactionExecutionService/ExecuteTransaction',
].map(path=>'/sui.rpc.v2.'+path));
const requestHeaders=new Set(['content-type','accept','x-grpc-web','x-user-agent','x-sui-client-protocol-version','grpc-timeout']);
const responseHeaders=new Set(['content-type','grpc-status','grpc-message','grpc-status-details-bin']);
const maxBytes=2*1024*1024;
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OmegaVault · Isolated Sui</title></head><body><main>Verifying isolated ledger…</main><script src="/app.js" defer></script></body></html>';

export function localRpcRequest({method,url,host,origin,expectedHost,contentType}){
  if(host!==expectedHost||method!=='POST'||origin!=='http://'+expectedHost||!paths.has(url))return false;
  return typeof contentType==='string'&&/^application\/grpc-web(?:\+proto)?(?:;.*)?$/i.test(contentType);
}
function reply(res,status,body,type='text/plain; charset=utf-8'){
  res.writeHead(status,{'content-type':type});res.end(body);
}
async function bodyOf(req){
  const chunks=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;if(size>maxBytes)throw Error('Request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The server neither starts a node nor signs. It exposes only a fixed,
// explicitly authorized localnet endpoint, never arbitrary URLs/proxies.
export async function startLocalRecoveryHost({packageId,chainIdentifier,publishDigest,moduleSha256,port=0,onRpc=()=>{}}){
  if(process.env.OMEGAVAULT_ISOLATED_LEDGER!=='1')throw Error('Isolated ledger environment required');
  if(typeof packageId!=='string'||!/^0x[0-9a-f]{64}$/.test(packageId)||/^0x0+$/.test(packageId)||
     typeof chainIdentifier!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{30,50}$/.test(chainIdentifier)||
     typeof publishDigest!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{30,50}$/.test(publishDigest)||
     typeof moduleSha256!=='string'||!/^[0-9a-f]{64}$/.test(moduleSha256)||!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid deployment scope');
  const client=new SuiGrpcClient({network:'localnet',baseUrl:RPC});
  const deployment=await verifyImmutableDeployment(client,{chainIdentifier,packageId,publishDigest,moduleSha256});
  const bundle=await build({entryPoints:[fileURLToPath(new URL('./recovery-host-entry.mjs',import.meta.url))],
    bundle:true,write:false,format:'iife',platform:'browser'});
  const app=bundle.outputFiles[0].contents;
  let expectedHost;
  const server=createServer(async(req,res)=>{
    res.setHeader('cache-control','no-store');
    res.setHeader('x-content-type-options','nosniff');
    res.setHeader('referrer-policy','no-referrer');
    res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if(req.headers.host!==expectedHost)return reply(res,403,'Invalid host');
    if(req.method==='GET'){
      if(req.url==='/')return reply(res,200,html,'text/html; charset=utf-8');
      if(req.url==='/app.js')return reply(res,200,app,'text/javascript; charset=utf-8');
      if(req.url==='/config.json')return reply(res,200,JSON.stringify(deployment),'application/json');
      return reply(res,404,'Not found');
    }
    if(!localRpcRequest({method:req.method,url:req.url,host:req.headers.host,
      origin:req.headers.origin,expectedHost,contentType:req.headers['content-type']}))return reply(res,403,'Local RPC only');
    if(Number(req.headers['content-length'])>maxBytes)return reply(res,413,'Request too large');
    try{
      const body=await bodyOf(req);
      const headers=Object.fromEntries(Object.entries(req.headers).filter(([name])=>requestHeaders.has(name)));
      // Fail closed on a re-genesis prior to any execution. The browser also
      // verifies chain identity independently before and after submission.
      if(req.url.endsWith('/ExecuteTransaction')&&(await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)
        return reply(res,409,'Ledger changed');
      onRpc(req.url);
      const response=await fetch(RPC+req.url,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(20000)});
      const data=Buffer.from(await response.arrayBuffer());
      for(const [name,value] of response.headers)if(responseHeaders.has(name))res.setHeader(name,value);
      res.writeHead(response.status);res.end(data);
    }catch{if(!res.headersSent)reply(res,502,'Local ledger request failed');else res.end();}
  });
  server.requestTimeout=30000;server.headersTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  expectedHost='127.0.0.1:'+server.address().port;
  return Object.freeze({origin:'http://'+expectedHost,close:()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [packageId,chainIdentifier,publishDigest,moduleSha256]=process.argv.slice(2);
  const host=await startLocalRecoveryHost({packageId,chainIdentifier,publishDigest,moduleSha256,port:4173});
  console.log('OmegaVault isolated application: '+host.origin);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await host.close();});
}
