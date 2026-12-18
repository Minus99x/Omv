import {TronWeb} from 'tronweb';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const path=process.argv[2];assert(path);
const roles=['witness','owner','guardian1','guardian2','rescue','outsider','burn','reserve'];
const accounts=Object.fromEntries(await Promise.all(roles.map(async role=>[role,await TronWeb.createAccount()])));
const addr=role=>accounts[role].address.base58, quote=JSON.stringify;
const asset=(role,name,balance,accountType='Normal')=>({accountName:name,accountType,address:addr(role),balance});
const assets=[asset('reserve','Zion','99000000000000000','AssetIssue'),asset('burn','Blackhole','-9223372036854775808','AssetIssue'),...['witness','owner','guardian1','guardian2','rescue','outsider'].map(role=>asset(role,role,'500000000000'))];
const config=`
node.discovery.enable=false
node.discovery.persist=false
node.discovery.external.ip="127.0.0.1"
node.active=[]
node.passive=[]
node.fastForward=[]
node.dns.treeUrls=[]
node.minParticipationRate=0
node.listen.port=18889
node.p2p.version=123456
node.http.fullNodeEnable=true
node.http.fullNodePort=8090
node.http.solidityEnable=true
node.http.solidityPort=8091
node.http.PBFTEnable=false
node.rpc.enable=false
node.rpc.solidityEnable=false
node.rpc.PBFTEnable=false
node.rpc.minEffectiveConnection=0
seed.node.ip.list=[]
node.metrics.prometheus.enable=false
genesis.block.assets=${quote(assets)}
genesis.block.witnesses=${quote([{address:addr('witness'),url:'http://127.0.0.1',voteCount:100000000}])}
genesis.block.timestamp="0"
genesis.block.parentHash="0xe58f33f9baf9305dc6f82b9f1934ea8f0ade2defb951258d50167028c780351f"
localwitness=${quote([accounts.witness.privateKey])}
block.needSyncCheck=false
trx.reference.block="head"
vm.supportConstant=true
committee.allowCreationOfContracts=1
committee.allowTvmTransferTrc10=1
committee.allowTvmConstantinople=1
committee.allowTvmSolidity059=1
committee.allowTvmIstanbul=1
committee.allowTvmLondon=1
`;
writeFileSync(path+'/config.conf',config,{mode:0o600});
writeFileSync(path+'/accounts.json',JSON.stringify(accounts),{mode:0o600});
