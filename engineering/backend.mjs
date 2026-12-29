#!/usr/bin/env node
// Node 24 + npm. Run from a checkout of engineering/multichain-consolidation-20261219.
// node engineering/backend.mjs [--offline] [--mirror]
// --check only compares npm pins. Default installs in disposable directories and
// runs the existing shared adapter boundary suite. Reuses npm's integrity cache.
// --mirror requires GitLab write access via Git's credential helper. It only
// fast-forwards a separate replica of the published GitHub engineering branch.
// No scheduler, AI, hosted jobs, production RPC, deployment, or signing service.
import {execFileSync} from 'node:child_process';
import {readFileSync,copyFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';

const root = dirname(import.meta.dirname);
const args = new Set(process.argv.slice(2));
for(const arg of args) assert(['--offline','--mirror','--check'].includes(arg), 'Unknown argument '+arg);
assert(!(args.has('--mirror') && args.has('--check')), 'Mirror requires passing tests');
const json = name => JSON.parse(readFileSync(join(root,name),'utf8'));
const shared = 'integrations/multichain';
const workspaces = [shared,shared+'/evm-policy','integrations/ton','integrations/aptos','integrations/cosmos'];
const locks = new Map(workspaces.map(dir=>[dir+'/package-lock.json',json(dir+'/package-lock.json').packages]));
const targets = json('engineering/coverage-matrix.json').targets.filter(t=>t.phaseA!=='FROZEN' && t.family!=='sui');
assert(targets.length>=21 && new Set(targets.map(t=>t.network)).size===targets.length,'Missing or duplicate active targets');
const pins = new Set();
for(const t of targets){
  for(const p of t.packages){
    if(!p.lock?.includes('package-lock.json')) continue;
    const path=p.lock.split(' ')[0];
    const entry=locks.get(path)?.['node_modules/'+p.name];
    assert(entry && p.integrity && entry.version===p.version && entry.integrity===p.integrity,
      'Missing or inconsistent npm pin: '+t.network+' '+p.name+' '+path);
    pins.add(path+':'+p.name);
  }
}
assert(pins.size>0);
console.log(targets.length+' active inventory rows, '+pins.size+' unique npm pins matched. Native runtime evidence not evaluated.');
if(args.has('--check')) process.exit(0);
assert(+process.versions.node.split('.')[0]>=24,'Requires Node 24+');
const temp=mkdtempSync(join(tmpdir(),'omv-backend-'));
const failures=[];
try {
  for(const dir of workspaces){
    const cwd=join(temp,dir);
    try {
      mkdirSync(cwd,{recursive:true});
      for(const file of ['package.json','package-lock.json']) copyFileSync(join(root,dir,file),join(cwd,file));
      console.log('Installing locked dependencies: '+dir);
      execFileSync(process.platform==='win32'?'npm.cmd':'npm',
        ['ci','--include=dev','--ignore-scripts','--no-audit','--no-fund',args.has('--offline')?'--offline':'--prefer-offline'],
        {cwd,stdio:'inherit',shell:process.platform==='win32',timeout:600000});
      if(dir===shared){
        for(const file of ['batch.test','destinations','safe','aptos-native','substrate-native','ton-cosmos-proof'])
          copyFileSync(join(root,dir,file+'.mjs'),join(cwd,file+'.mjs'));
        execFileSync(process.execPath,['--test','--test-skip-pattern=^sui ','batch.test.mjs'],{cwd,stdio:'inherit',timeout:120000});
      }
    } catch(error) {
      failures.push(dir);
      console.error(dir,error.message);
    }
  }
  assert(!failures.length,'Failed workspaces: '+failures.join(', '));
  if(args.has('--mirror')){
    const primary='https://github.com/Minus99x/Omv.git';
    const backup='https://gitlab.com/omegaengineering/omegavault.git';
    const src='refs/heads/engineering/multichain-consolidation-20261219';
    const dst='refs/heads/mirror/github/multichain-consolidation-20261219';
    const git=(cwd,...a)=>execFileSync('git',a,{cwd,encoding:'utf8',timeout:180000}).trim();
    const repo=join(temp,'replica.git');
    git(temp,'init','--bare',repo);
    git(repo,'fetch','--no-tags',primary,src);
    const sha=git(repo,'rev-parse','FETCH_HEAD');
    assert.equal(git(root,'rev-parse','HEAD'),sha,'Check out the current published GitHub head');
    assert.equal(git(root,'status','--porcelain','--untracked-files=no'),'','Tracked checkout changes');
    git(repo,'push','-o','ci.skip',backup,sha+':'+dst);
    assert.equal(git(repo,'ls-remote','--refs',backup,dst).split(/\s/)[0],sha,'Replica differs');
    console.log('Verified GitLab replica '+dst+' at '+sha);
  }
} finally {
  rmSync(temp,{recursive:true,force:true});
}
