import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sandbox} from './helpers/fixtures.mjs';
import {createWorkbench} from '../scripts/lib/workbench.mjs';
import {authority,refusal} from '../scripts/lib/codex-policy.mjs';
import {ledger,attest} from '../scripts/lib/lifecycle.mjs';
import {admitted} from '../scripts/lib/workbench-source.mjs';
import {discover} from '../scripts/lib/desk-discovery.mjs';
import {reviewDesk} from '../scripts/desk.mjs';

const ref=(discriminator,name)=>({kind:'ref',discriminator,name});
const scalar=text=>({kind:'scalar',text});
const row=(discriminator,name,sections={},path='.ia/src/workspace.ia')=>({
  discriminator,name,identity:discriminator+'/'+name,source:{path},
  sections:Object.entries(sections).map(([name,fields])=>({name,fields:Object.entries(fields).map(([key,value])=>({key,value}))}))
});

test('a scoped delegated capability supplies its declared input and output once',async t=>{
  const f=fixture(t);
  const cap=row('capability','inspect',{
    invocation:{agent:ref('agent','fern'),mode:scalar('delegated')},
    execution:{effects:scalar('read'),input:scalar('seed-request'),outcomes:scalar('seed-report')}
  });
  f.records[3]=cap;
  const draft=async()=>f.suggestions(await f.open('Inspect desk'));
  const [first]=await draft();
  const desk=JSON.parse(first.changes.at(-1)).desks[0];
  assert.equal(desk.takes,'seed-request');
  assert.equal(desk.gives,'seed-report');
  assert.ok(first.changes.includes('Input from capability/inspect'));
  publish(t,f);
  const stage=await draft();
  assert.equal(stage.filter(s=>s.title==='Proposed desk/garden/inspect').length,1);
  assert.equal(JSON.parse(stage[0].changes.at(-1)).desks[0].takes,'seed-request');
  f.declare(inspection);
  cap.sections[0].fields[1].value=scalar('none');
  assert.match(focus(await f.open('Seed inspection')).reason,/Method unresolved/);
});

test('a missing scope token stops before any record read',async t=>{
  const f=fixture(t);
  const calls=[];
  const reader=createWorkbench(f.root,()=>true,async(_,name)=>{calls.push(name);return {revision:'first'}});
  const page=await reader.call('ia_open_explorer');
  assert.equal(page.structuredContent.mode,'repair');
  assert.match(page.structuredContent.message,/workspace scope/);
  assert.deepEqual(calls,['ia_scope']);
});
const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
const kit={id:'example/garden-kit',version:'1.0.0'};
const binding={key:'knowledge.structure',kit:kit.id,capability:'inspect',version:kit.version};
const inspection={id:'inspect',owner:'fern',label:'Seed inspection',method:'inspect'};
const doc=(...desks)=>({standing:'declaration-only',workspace:'garden',desks});
const active=answer=>answer.structuredContent.activeWorkspace;
const pin=answer=>({workspaceId:active(answer).workspaceId,pinnedRevision:active(answer).revision});
const focus=answer=>active(answer).context.activity.position.focus;

function fixture(t){
  const root=sandbox(t);
  const src=join(root,'.ia','src');
  const path=join(src,'desks.json');
  mkdirSync(src,{recursive:true});
  const write=(file,value)=>writeFileSync(file,JSON.stringify(value));
  const bind=entry=>write(join(root,'.ia','bindings.json'),{format:1,bindings:entry?{'knowledge.structure':entry}:{}});
  write(join(root,'.ia','distributions.lock.json'),{packages:[base,kit]});
  bind(binding);
  const records=[
    row('workspace','garden',{composition:{steward:ref('agent','fern')}}),row('agent','fern'),
    row('mandate','garden-reader',{authority:{participant:ref('agent','fern'),scope:ref('workspace','garden'),moves:scalar('Observation')}}),
    row('capability','inspect',{invocation:{agent:ref('agent','fern')},execution:{effects:scalar('read')},
      composition:{playbooks:ref('playbook','seed-check')}}),
    row('playbook','seed-check',{subject:{'subject-word':scalar('spec')}})
  ];
  const settings={revision:'admitted',trusted:true};
  const native=async(_,name)=>{
    assert.ok(['ia_scope','ia_records'].includes(name));
    return {token:'scope',revision:settings.revision,records};
  };
  const reader=createWorkbench(root,()=>settings.trusted,native);
  const call=(name,args)=>reader.call(name,args,'thread');
  const open=objective=>call('ia_open_explorer',objective?{objective}:{});
  const suggestions=async answer=>(await call('ia_explorer_suggestions',pin(answer))).structuredContent.suggestions;
  return {root,src,path,settings,records,native,reader,open,call,suggestions,bind,write,declare:(...desks)=>write(path,doc(...desks))};
}

test('a steward is a contact, even with a resolved kit and one task',async t=>{
  const f=fixture(t);
  f.records.splice(3);
  f.records.push(row('task','inspect'));
  f.reader.observe('thread',binding);
  const answer=await f.open('Inspect seeds');
  assert.match(answer.structuredContent.message,/No desk declared.*Recurring handoff not established.*No writable paths/);
  assert.equal(focus(answer).deskId,undefined);
  assert.deepEqual(answer[authority].moves,['Observation']);
  assert.match(refusal({tool_name:'apply_patch'},{root:f.root},{policy:answer[authority]}),/only reading/);
  const [advice]=await f.suggestions(answer);
  assert.ok(advice.sources.includes('mandate/garden-reader'));
  assert.match(advice.changes[0],/No edit proposed/);
  assert.ok(!existsSync(f.path));
});

test('a redirect preserves the chat assignment but invalidates the old action',async t=>{
  const f=fixture(t);
  f.declare(inspection,{...inspection,id:'sort',label:'Seed sorting',method:'seed-check'});
  const answer=await f.open('Seed sorting');
  assert.equal(focus(answer).deskId,'desk/garden/sort');
  assert.equal(answer[authority].capability,'inspect');
  const assignment=await f.call('ia_explorer_assign',{...pin(answer),action:'take',deskId:focus(answer).deskId,
    expected:active(answer).context.activity.version});
  const current=await f.open('Seed inspection');
  assert.equal(focus(current).deskId,'desk/garden/inspect');
  const activity=active(current).context.activity;
  assert.deepEqual(activity.assignment,assignment.structuredContent.activity.assignment);
  assert.equal(activity.execution,undefined);
  await assert.rejects(f.call('ia_explorer_assign',{...pin(answer),action:'release',expected:activity.version}),/Stale/);
});

test('ties are order independent and unrelated systems do not leak into results',async t=>{
  const f=fixture(t);
  mkdirSync(join(f.src,'systems','other'),{recursive:true});
  f.write(join(f.src,'systems','other','desks.json'),doc({...inspection,id:'hidden'}));
  const b={...inspection,id:'check'};
  f.declare(b,inspection);
  const answer=await f.open('Seed inspection');
  assert.match(focus(answer).reason,/desk\/garden\/check.*desk\/garden\/inspect/);
  assert.doesNotMatch(JSON.stringify(answer),/hidden/);
  assert.equal(answer[authority].status,'unresolved');
  f.declare(inspection,b);
  assert.deepEqual(focus(await f.open('Seed inspection')),focus(answer));
  assert.equal(focus(await f.open('desk/garden/check')).deskId,'desk/garden/check');
  f.declare(inspection,inspection);
  assert.match(focus(await f.open('Seed inspection')).reason,/Duplicate desk key/);
});

test('method drift and broken references withhold focus and never create a replacement',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  f.reader.observe('thread',binding);
  const answer=await f.open('Seed inspection');
  assert.ok(active(answer).context.resolved);
  f.bind();
  await assert.rejects(f.suggestions(answer),/Stale/);
  const unbound=await f.open('Seed inspection');
  assert.equal(active(unbound).context.resolved,undefined);
  assert.match(focus(unbound).reason,/Method unbound/);
  assert.equal(focus(unbound).deskId,undefined);
  f.bind(binding);
  for(const [change,issue] of [[{owner:'missing'},/Owner unresolved/],[{method:'missing'},/Method unresolved/]]){
    f.declare({...inspection,...change});
    const invalid=await f.open('Seed inspection');
    assert.match(focus(invalid).reason,issue);
    assert.doesNotMatch(JSON.stringify(await f.suggestions(invalid)),/Proposed desk/);
  }
  writeFileSync(f.path,'{');
  const bad=await f.open('Seed inspection');
  assert.match(bad.structuredContent.message,/Cannot verify the desk declaration/);
  assert.equal(bad[authority].status,'unresolved');
});

function publish(t,f,kit=''){
  const before=process.env.IA_HOME;
  process.env.IA_HOME=sandbox(t);
  t.after(()=>{if(before===undefined)delete process.env.IA_HOME;else process.env.IA_HOME=before});
  const floor={id:'seed-cycle',title:'Seed cycle',layers:[
    [{id:'inspect',desk:'Seed inspection',kit,output:'Seed report'}],
    [{id:'verify',desk:'Independent review',review:true,output:'Verdict'}],
    [{id:'deliver',desk:'Distribution',output:'Release'}]
  ]};
  ledger(f.root,{op:'publish',expected:0,floor});
}

test('a required stage kit must match a current binding before proposal approval or focus',async t=>{
  const f=fixture(t);
  publish(t,f,'unavailable-kit');
  const [draft]=await f.suggestions(await f.open());
  assert.match(draft.changes.join(' '),/No eligible binding for the stage kit/);
  assert.doesNotMatch(draft.validation,/--review/);
  f.declare(inspection);
  ledger(f.root,{op:'create',expected:1,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  const answer=await f.open('Spring seeds');
  assert.match(focus(answer).reason,/No eligible binding for the stage kit/);
  assert.equal(focus(answer).deskId,undefined);
  assert.equal(answer[authority].status,'unresolved');
});

test('the pinned item selects a verified stage in its own workspace without accepting or starting it',async t=>{
  const f=fixture(t);
  publish(t,f);
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  ledger(f.root,{op:'enroll',expected:1,actor:'fern',role:'maker',publicKey:publicKey.export({type:'spki',format:'pem'})});
  ledger(f.root,{op:'create',expected:2,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  ledger(f.root,{op:'create',expected:3,item:'item-b',title:'Autumn seeds',floor:'seed-cycle'});
  ledger(f.root,attest(ledger(f.root),{op:'accept',expected:4,item:'item-b',stage:'inspect',revision:1,
    definition:1,attempt:'first',actor:'fern',evidence:'Available'},privateKey));
  f.declare(inspection);
  const other='.ia/src/systems/other';
  mkdirSync(join(f.root,other),{recursive:true});
  f.records.push(row('workspace','other',{},other+'/workspace.ia'));
  f.write(join(f.root,other,'desks.json'),{...doc(inspection),workspace:'other'});
  const before=ledger(f.root);
  f.reader.observe('thread',{...binding,task:'item-b'});
  const answer=await f.open('Seed inspection');
  assert.equal(focus(answer).deskId,'desk/garden/inspect');
  assert.match(focus(answer).reason,/pinned item/);
  assert.equal(answer[authority].stage.actor,'fern');
  assert.equal(answer[authority].stage.status,'accept');
  assert.match(focus(await f.open('Spring seeds')).reason,/differs from the current task pin/);
  assert.deepEqual(ledger(f.root),before);
});

function review(t){
  const f=fixture(t);
  publish(t,f);
  const read=async()=>{
    if(!f.settings.trusted)throw Error('Trust revoked');
    const data=await admitted((name,args)=>f.native({},name,args),f.root);
    discover(f.root,data);
    return data;
  };
  const run=prompt=>reviewDesk(f.root,'inspect',read,async question=>{
    if(question.startsWith('Create '))return prompt(question);
    return question.includes('gate')?'Verified report':question.includes('decider')?'Steward':'Return to intake';
  });
  return {...f,run};
}

test('a published handoff yields a cited preview, then one exact owner-approved edit on repeat opens',async t=>{
  const f=review(t);
  const first=await f.open('Set up desks');
  const [draft]=await f.suggestions(first);
  assert.equal(draft.title,'Proposed desk/garden/inspect');
  assert.ok(draft.sources.includes('floor/seed-cycle@1#inspect'));
  assert.ok(draft.sources.includes('mandate/garden-reader'));
  assert.ok(draft.sources.includes('playbook/seed-check'));
  assert.match(draft.changes.join(' '),/gate, decider, refusal/);
  assert.equal(JSON.parse(draft.changes.at(-1)).desks[0].takes,'spec');
  assert.equal(await f.run(()=>''),false);
  assert.ok(!existsSync(f.path));
  const before=ledger(f.root);
  const bindings=readFileSync(join(f.root,'.ia','bindings.json'));
  let approved;
  assert.equal(await f.run(preview=>{approved=preview;return 'approve garden/inspect'}),true);
  assert.ok(approved.includes(readFileSync(f.path,'utf8')));
  assert.deepEqual(ledger(f.root),before);
  assert.deepEqual(readFileSync(join(f.root,'.ia','bindings.json')),bindings);
  await assert.rejects(f.suggestions(first),/Stale/);
  for(let i=0;i<2;i++){
    const answer=await f.open('Seed inspection');
    assert.equal(focus(answer).deskId,'desk/garden/inspect');
    assert.equal(active(answer).context.directory.filter(r=>r.word==='desk').length,1);
    assert.equal(active(answer).context.activity.assignment,undefined);
    assert.equal(active(answer).context.activity.execution,undefined);
    assert.ok(!(await f.suggestions(answer)).some(s=>s.title===draft.title));
  }
  await assert.rejects(f.run(()=>assert.fail()),/unambiguous/);
});

test('review rechecks scope, revision, method and uniqueness after approval',async t=>{
  const f=review(t);
  for(const change of [()=>{f.settings.trusted=false},()=>{f.settings.revision='other'},()=>f.bind(),()=>f.declare(inspection)]){
    const approve=()=>{change();return 'approve garden/inspect'};
    await assert.rejects(f.run(approve),/Trust revoked|Stale/);
    f.settings.trusted=true;
    f.settings.revision='admitted';
    f.bind(binding);
  }
  assert.deepEqual(JSON.parse(readFileSync(f.path)),doc(inspection));
});

test('profile evidence can propose a handoff but cannot confer the method',async t=>{
  const f=fixture(t);
  f.records.push(row('agent-profile','seed-review',{composition:{agent:ref('agent','fern'),
    mandate:ref('mandate','garden-reader'),capabilities:ref('capability','inspect')},
    execution:{outcomes:scalar('Seed report'),'mandate-contract':scalar('checked-seeds')}}));
  const [draft]=await f.suggestions(await f.open('Diagnose setup'));
  assert.ok(draft.sources.includes('agent-profile/seed-review'));
  assert.match(draft.changes.join(' '),/checked-seeds/);
  f.records.splice(3,1);
  const [partial]=await f.suggestions(await f.open());
  assert.match(partial.changes.join(' '),/Method missing/);
  assert.doesNotMatch(partial.validation,/--review/);
  assert.ok(!existsSync(f.path));
});

test('a plain folder offers setup while a broken installation names the failing check',async t=>{
  const root=sandbox(t);
  const reader=createWorkbench(root,()=>true,()=>assert.fail());
  const open=async()=>(await reader.call('ia_open_explorer')).structuredContent;
  assert.match((await open()).message,/Set up IA/);
  assert.ok(!existsSync(join(root,'.ia')));
  mkdirSync(join(root,'.ia'));
  assert.match((await open()).message,/\.ia\/src/);
});
