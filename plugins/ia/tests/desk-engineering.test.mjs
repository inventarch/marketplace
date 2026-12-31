import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs,{existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {addEngineering} from '../scripts/desk.mjs';
import {engineeringDraft,recordFile} from '../scripts/lib/desk-engineering.mjs';
import {deskFile} from '../scripts/lib/workbench-context.mjs';
import {sandbox} from './helpers/fixtures.mjs';

function workspace(t){
  const root=sandbox(t,'desk-');
  for(const dir of ['src','tests','.github','.ia/src','node_modules','vendor'])mkdirSync(join(root,dir),{recursive:true});
  writeFileSync(join(root,'pnpm-lock.yaml'),'');
  writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{test:'x',lint:'x','check:ia':'x',deploy:'x',publish:'x',postinstall:'x'}}));
  const bind=()=>writeFileSync(join(root,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{'delivery.change':{kit:'example/build-kit',capability:'build'}}}));
  return {root,bind};
}
test('the draft leaves out authority files and any command that is not a check',t=>{
  const {root,bind}=workspace(t);
  assert.throws(()=>engineeringDraft(root,'sample'),/Bind delivery\.change first/);
  bind();
  const [[,record],[,desks]]=engineeringDraft(root,'sample').files;
  assert.match(record,/covers \["src\/", "tests\/"\]/);
  assert.deepEqual(JSON.parse(desks).desks[0].commands,['pnpm test','pnpm lint','pnpm check:ia']);
  assert.throws(()=>engineeringDraft(root,'x"\n@mandate y'),/cannot be used/);
});
test('drafts explicit Yarn script calls, including a script named check',t=>{
  const {root,bind}=workspace(t);
  bind();
  rmSync(join(root,'pnpm-lock.yaml'));
  writeFileSync(join(root,'yarn.lock'),'');
  writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{check:'exit 1',test:'x'}}));
  const [,[,desks]]=engineeringDraft(root,'sample').files;
  assert.deepEqual(JSON.parse(desks).desks[0].commands,['yarn run check','yarn run test']);
});
test('authoring wildcard and default routes are insufficient for engineering',t=>{
  const {root}=workspace(t),file=join(root,'.ia','bindings.json');
  const route={kit:'inventarch/ia-authoring-kit',capability:'authoring-deliver'};
  for(const data of [{bindings:{'delivery.*':route}},{bindings:{},defaults:{delivery:route}}]){
    writeFileSync(file,JSON.stringify({format:1,...data}));
    assert.throws(()=>engineeringDraft(root,'sample'),/exact delivery\.change/i);
  }
});
test('a failed first write removes the partial file',async t=>{
  const {root,bind}=workspace(t),target=join(root,recordFile);
  bind();
  const original=fs.writeFileSync;
  try{
    fs.writeFileSync=(path,bytes,options)=>{
      if(path!==target&&typeof path!=='number')return original(path,bytes,options);
      original(path,'partial',options);
      throw Error('disk full');
    };
    syncBuiltinESMExports();
    await assert.rejects(addEngineering(root,'sample',async()=>'approve sample/engineering',()=>assert.fail()),/disk full/);
    assert.equal(existsSync(target),false);
  }finally{fs.writeFileSync=original;syncBuiltinESMExports()}
});
test('an exclusive create that loses a race leaves the other owner’s file alone',async t=>{
  const {root,bind}=workspace(t),target=join(root,deskFile);
  bind();
  const original=fs.openSync;
  try{
    fs.openSync=(path,flags,mode)=>{
      if(path===target&&flags==='wx')writeFileSync(target,'other owner');
      return original(path,flags,mode);
    };
    syncBuiltinESMExports();
    await assert.rejects(addEngineering(root,'sample',async()=>'approve sample/engineering',()=>assert.fail()),/EEXIST/);
    assert.equal(readFileSync(target,'utf8'),'other owner');
    assert.equal(existsSync(join(root,recordFile)),false);
  }finally{fs.openSync=original;syncBuiltinESMExports()}
});
test('only the exact approval saves, and a desk that fails its check leaves nothing',async t=>{
  const {root,bind}=workspace(t);
  bind();
  const saved=()=>[recordFile,deskFile].map(f=>existsSync(join(root,f)));
  for(const answer of ['','y','approve other/engineering'])assert.equal(await addEngineering(root,'sample',async()=>answer,()=>assert.fail('not saved')),false);
  const yes=async()=>'approve sample/engineering';
  await assert.rejects(addEngineering(root,'sample',yes,async()=>{assert.deepEqual(saved(),[true,true]);throw Error('no mandate')}),/Nothing was saved\. no mandate/);
  await assert.rejects(addEngineering(root,'sample',async()=>{writeFileSync(join(root,'package.json'),'{}');return yes()},()=>assert.fail('stale')),/Stale/);
  assert.deepEqual(saved(),[false,false]);
  assert.equal(await addEngineering(root,'sample',yes,async()=>{}),true);
  const before=readFileSync(join(root,deskFile),'utf8');
  await assert.rejects(addEngineering(root,'sample',yes,async()=>{}),/already exists/);
  assert.equal(readFileSync(join(root,deskFile),'utf8'),before);
});
