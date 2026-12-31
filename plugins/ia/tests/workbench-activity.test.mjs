import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityLog } from '../scripts/lib/workbench-activity.mjs';
import { admitted } from '../scripts/lib/workbench-source.mjs';

test('only admitted runner evidence is included and linked to its historical run',async()=>{
  const record=(name,discriminator,path,band=0)=>({name,identity:name,discriminator,source:{path},band,sections:[]});
  const path='.ia/work/runner-evidence/record.json';
  const observation=record('event','observation',path);
  observation.sections=[{name:'evidence',fields:[{key:'subject',value:{kind:'ref',name:'journal',discriminator:'run'}}]}];
  const records=[record('w','workspace','.ia/src/workspace.ia',100),record('journal','run',path),observation,
    record('excluded','run','.ia/work/runs/local'),record('invalid','run',path,100),record('hidden','agent',path)];
  const view=await admitted(async()=>({records,token:'scope',revision:'v1'}));
  assert.deepEqual(view.items.map(i=>i.id),['w','journal','event']);
  assert.equal(view.items[1].status,'Journal evidence');
  assert.equal(view.edges[0].to,'journal');
});

test('assignment is isolated, compare-and-set, revision bound and independent of actual execution',async()=>{
  let now=100000;
  const log=activityLog(()=>now);
  const data={revision:'r',token:'private',context:{sourceRevision:'src'},
    items:[{id:'w',word:'workspace',title:'Garden'},{id:'p'},{id:'one'},{id:'two'}],
    extra:new Map(['one','two'].map(id=>[id,{id,word:'desk',title:id}])),
    edges:['one','two'].flatMap(id=>[{from:'w',to:id,predicate:'declares'},{from:id,to:'p',predicate:'owner'}])};
  const view=()=>log.view('a',data);
  const take=(deskId,expected=view().version)=>log.act('a',data,{action:'take',deskId,expected});
  const initial=view();
  assert.throws(()=>take('absent'));
  const first=take('one');
  assert.equal(first.execution,undefined);
  assert.throws(()=>take('two',initial.version),/Stale/);
  assert.equal(log.view('b',data).assignment,undefined);
  let finish;
  const result=new Promise(resolve=>{finish=resolve});
  const trace=fn=>log.act('a',data,{action:'trace',expected:view().version},fn);
  const running=trace((operation,args)=>{
    assert.equal(operation,'ia_traverse');
    assert.deepEqual(args.start,['p']);
    return result;
  });
  assert.equal(running.execution.status,'running');
  assert.throws(()=>take('two'),/Stale/);
  finish({edges:[{from:'p',to:'w'},{from:'p',to:'hidden'}],revision:'src'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(view().execution.status,'completed');
  assert.equal(view().execution.links,3);
  assert.equal(view().execution.assignmentId,first.assignment.id);
  assert.equal(take('two').execution,undefined);
  trace(()=>Promise.reject(Error('private error')));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(view().execution.status,'failed');
  assert.ok(!JSON.stringify(view()).includes('private'));
  assert.equal(log.act('a',data,{action:'release',expected:view().version}).assignment,undefined);
  take('one'); now+=1800001;
  assert.equal(view().assignment,undefined);
  take('two');data.revision='r2';
  assert.equal(view().assignment,undefined);
});
