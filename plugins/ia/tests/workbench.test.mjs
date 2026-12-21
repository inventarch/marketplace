import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync, readFileSync, readdirSync, linkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectTrust } from '../scripts/workbench-server.mjs';
import { sandbox } from './helpers/fixtures.mjs';
import { createWorkbench, workbenchTools } from '../scripts/lib/workbench.mjs';

function fixture(t, name) {
  const root = sandbox(t, 'ia-preview-');
  writeFileSync(join(root, 'README.md'), '# '+name+'\nSee [work](checklist.md)');
  writeFileSync(join(root, 'checklist.md'), '# Release\n- [ ] Approve design\n- [ ] Print (requires: Approve design)\n- [x] Choose paper');
  writeFileSync(join(root, '.env'), 'hidden');
  linkSync(join(root, '.env'),join(root,'TODO.md'));
  return { root, reader: createWorkbench(root, () => true) };
}

test('the inline opener and follow-up results preserve object metadata in chat history', async t => {
  const {reader}=fixture(t,'Paper');
  const open=await reader.call('ia_open_explorer',{objective:'What is waiting?'});
  const {workspaceId,revision}=open.structuredContent.activeWorkspace;
  const work=await reader.call('ia_explorer_work',{workspaceId,pinnedRevision:revision});
  const denied=await createWorkbench(sandbox(t,'ia-denied-'),()=>false).call('ia_open_explorer');
  for (const result of [open,work,denied]) {
    // The host serializes an absent optional metadata field as null on thread/read.
    const saved=JSON.parse(JSON.stringify({...result,_meta:result._meta??null}));
    assert.equal(saved._meta?.ui?.resourceUri,'ui://inventarch/explorer.html');
  }
  const descriptor=workbenchTools.find(t=>t.name==='ia_open_explorer');
  assert.equal(descriptor._meta.ui.preferredDisplayMode,'inline');
});

test('plain checkout opens offline, cites its evidence and accepts only scoped reads', async t => {
  const {root,reader}=fixture(t,'Paper');
  const files=readdirSync(root);
  const call=async (name,args={})=>(await reader.call(name,args,'session')).structuredContent;
  const overview=await call('ia_open_explorer');
  assert.equal(overview.schema,'ia.workbench/1');
  const {workspaceId,revision,title,items}=overview.activeWorkspace;
  assert.equal(title,'Paper');
  assert.equal(overview.mode,'preview');
  const pin={workspaceId,pinnedRevision:revision};
  assert.equal(items.filter(i=>i.word==='task').length,3);
  const print=items.find(i=>i.title==='Print');
  assert.equal(print.locator,'checklist.md:3');
  assert.equal(print.status,'Waiting');
  const graph=await call('ia_explorer_graph',{...pin,seedIds:[print.id]});
  assert.ok(graph.edges.some(e=>e.from===print.id && e.predicate==='requires'));
  assert.equal((await call('ia_explorer_record',{...pin,recordId:print.id})).record.title,'Print');
  assert.equal((await call('ia_explorer_work',pin)).items.length,3);
  assert.equal((await call('ia_explorer_search',{...pin,query:'hidden'})).items.length,0);
  const advice=await call('ia_explorer_suggestions',pin);
  assert.match(advice.suggestions[0].changes.join(' '),/@task/);
  assert.match(overview.method,/system/i);
  assert.match(overview.method,/kit/i);
  assert.deepEqual(readdirSync(root),files);
  await assert.rejects(call('ia_open_explorer',{root}));
  await assert.rejects(call('ia_explorer_graph',{...pin,seedIds:[]}));
  await assert.rejects(call('ia_explorer_record',{...pin,recordId:'../.env'}));
  await assert.rejects(reader.call('ia_explorer_work',pin,'other'));
  const other=fixture(t,'Paper').reader;
  await assert.rejects(other.call('ia_explorer_work',pin,'session'));
  writeFileSync(join(root,'README.md'),'# Changed');
  await assert.rejects(call('ia_explorer_work',pin),/stale/i);
});

test('missing trust, changed authorization or an incomplete IA boundary stops preview',async t=>{
  const {root,reader}=fixture(t,'Private');
  const denied=createWorkbench(root,()=>false);
  assert.equal((await denied.call('ia_open_explorer',{})).structuredContent.mode,'selection');
  mkdirSync(join(root,'.ia'));
  const repair=(await reader.call('ia_open_explorer',{})).structuredContent;
  assert.equal(repair.mode,'repair');
  assert.doesNotMatch(JSON.stringify(repair),/Private|Approve design/);
});

test('a stated initiative survives refresh only for this session and grants no source access',async t=>{
  const root=sandbox(t,'ia-goal-');
  const before=readdirSync(root);
  let allowed=true;
  const reader=createWorkbench(root,()=>allowed);
  const open=(await reader.call('ia_open_explorer',{objective:'Publish the handbook'},'first')).structuredContent;
  const {workspaceId,revision,items}=open.activeWorkspace;
  assert.equal(items[0].status,'Proposed');
  assert.equal(items[0].locator,'Conversation');
  assert.equal((await reader.call('ia_explorer_overview',{workspaceId},'first')).structuredContent.activeWorkspace.revision,revision);
  assert.equal((await reader.call('ia_open_explorer',{},'second')).structuredContent.activeWorkspace.items.length,0);
  allowed=false;
  await assert.rejects(reader.call('ia_explorer_work',{workspaceId,pinnedRevision:revision},'first'));
  const outline=await reader.call('ia_open_explorer',{objective:'Decide on an owner'},'third');
  assert.equal(outline.structuredContent.mode,'selection');
  assert.match(outline.structuredContent.message,/Decide on an owner/);
  assert.deepEqual(readdirSync(root),before);
});

test('the host owns trust, a nearer refusal and a nested checkout take precedence', t=>{
  const home=sandbox(t,'ia-trust-');
  const project=realpathSync.native(sandbox(t,'ia-parent-'));
  const sub=join(project,'sub');
  mkdirSync(sub);
  const config=join(home,'config.toml');
  const trust='[projects.'+JSON.stringify(project)+']\ntrust_level = "trusted"\n';
  assert.equal(projectTrust(home,project),undefined);
  writeFileSync(config,trust);
  assert.equal(projectTrust(home,sub),project);
  writeFileSync(config,trust+'[projects.'+JSON.stringify(sub)+']\ntrust_level = "untrusted"\n');
  assert.equal(projectTrust(home,sub),undefined);
  writeFileSync(config,trust);
  mkdirSync(join(sub,'.git'));
  assert.equal(projectTrust(home,sub),undefined);
});

test('status stays unknown for ambiguous dependencies and quoted examples never become work',async t=>{
  const {root,reader}=fixture(t,'Handbook');
  writeFileSync(join(root,'checklist.md'),'# Delivery\n- [ ] Print (requires: Sign off)\n~~~\n- [ ] Sign off\n~~~');
  const data=(await reader.call('ia_open_explorer')).structuredContent;
  const tasks=data.activeWorkspace.items.filter(row=>row.word==='task');
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].status,'Status unknown');
});

test('only pinned language bases and the matching project CLI enter the native reader',async t=>{
  const {root}=fixture(t,'Check pins');
  const ia=join(root,'.ia');
  mkdirSync(join(ia,'src'),{recursive:true});
  const build=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url)));
  const base=build.bases.find(entry=>entry.version==='3.4.0');
  const lock=entry=>writeFileSync(join(ia,'distributions.lock.json'),JSON.stringify({packages:[entry]}));
  let calls=0;
  const reader=createWorkbench(root,()=>true,async()=>{
    calls++;
    throw Error('Fixture has no native installation');
  });
  const open=async()=>assert.equal((await reader.call('ia_open_explorer')).structuredContent.mode,'repair');
  lock({...base,archive:'wrong'});
  await open();
  assert.equal(calls,0);
  lock(base);
  const pin=version=>writeFileSync(join(root,'package.json'),JSON.stringify({devDependencies:{'@inventarch/cli':version}}));
  pin('0.0.0');
  await open();
  assert.equal(calls,0);
  pin(build.door);
  await open();
  assert.equal(calls,1);
});
