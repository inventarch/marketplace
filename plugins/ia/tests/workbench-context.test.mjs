import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from './helpers/fixtures.mjs';
import { createWorkbench } from '../scripts/lib/workbench.mjs';
import { readFileSync } from 'node:fs';

test('declared context links scoped desks, keeps selection separate and rejects stale sidecars',async t=>{
  const root=sandbox(t,'ia-context-');
  const write=(file,value)=>writeFileSync(join(root,'.ia',file),JSON.stringify(value));
  const bases=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases;
  mkdirSync(join(root,'.ia/src/systems/garden'),{recursive:true});
  write('distributions.lock.json',{packages:[bases[0],{id:'sample/grow-kit',version:'1.0.0'}]});
  write('bindings.json',{format:1,bindings:{'work.grow':{kit:'sample/grow-kit',capability:'plant'}}});
  const path='src/systems/garden/desks.json';
  const declaration={standing:'declaration-only',workspace:'garden',desks:[{id:'seed',owner:'owner',label:'Choose seeds'}]};
  write(path,declaration);
  const records=['workspace','agent'].map((word,i)=>({discriminator:word,name:i?'owner':'garden',identity:word+'/'+(i?'owner':'garden'),source:{path:'.ia/src/systems/garden/file.ia'},sections:[]}));
  const reader=createWorkbench(root,()=>true,async(_,name)=>{
    assert.ok(['ia_scope','ia_records'].includes(name));
    return {token:'scope',revision:'one',records};
  });
  const open=async thread=>(await reader.call('ia_open_explorer',{},thread)).structuredContent.activeWorkspace;
  reader.observe('a',{key:'work.grow',capability:'plant',kit:'sample/grow-kit'});
  const a=await open('a');
  assert.match(a.context.resolved,/plant/);
  assert.equal((await open('b')).context.resolved,undefined);
  assert.equal(a.context.directory.filter(d=>d.word==='binding').length,1);
  const args={workspaceId:a.workspaceId,pinnedRevision:a.revision,seedIds:['desk/garden/seed']};
  const graph=await reader.call('ia_explorer_graph',args,'a');
  assert.deepEqual(graph.structuredContent.nodes.map(n=>n.word),['desk','workspace','agent']);
  write(path,{...declaration,workspace:'elsewhere'});
  await assert.rejects(reader.call('ia_explorer_graph',args,'a'),/Stale/);
  assert.ok(!(await open('a')).context.directory.some(d=>d.word==='desk'));
});
