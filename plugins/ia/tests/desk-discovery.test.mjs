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

test('the session summary refreshes resolution and declared handoff independently of acceptance',async t=>{
  const f=fixture(t);
  f.declare({...inspection,takes:'Seed inventory',gives:'Inspection report',next:['store']},
    {...inspection,id:'store',label:'Storage'});
  const opened=await f.open('Seed inspection');
  const context=active(opened).context;
  const initial=context.activity.session;
  assert.equal(initial.input,'Seed inventory');
  assert.equal(initial.output,'Inspection report');
  assert.equal(initial.recipient,'Storage');
  assert.deepEqual(initial.mandates,['mandate/garden-reader']);
  assert.equal(initial.method,undefined);
  const poll=async()=>(await f.call('ia_explorer_activity',pin(opened))).structuredContent.activity.session;
  f.reader.observe('thread',{...binding,phase:'act',playbook:'procedure/seed-check',instructions:'private'});
  assert.deepEqual((await poll()).method,{...binding,phase:'act',playbook:'seed-check'});
  f.reader.observe('thread',{...binding,version:'9.0.0'});
  const changed=await poll();
  assert.equal(changed.methodMismatch,true);
  assert.equal(changed.method,undefined);
  f.reader.observe('thread');
  assert.deepEqual(await poll(),initial);
  assert.equal(context.activity.assignment,undefined);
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
  const qualified=await f.open('desk/garden/inspect');
  assert.equal(focus(qualified).deskId,undefined);
  assert.match(focus(qualified).reason,/No eligible binding for the stage kit/);
  assert.equal(qualified[authority].status,'unresolved');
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
  f.reader.observe('thread');
  assert.match(focus(await f.open('Spring seeds')).reason,/differs from the current task pin/);
  f.reader.observe('thread',binding);
  assert.equal(focus(await f.open('Spring seeds')).item,'item-a');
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
  const run=(prompt,id='inspect')=>reviewDesk(f.root,id,read,async question=>{
    if(question.startsWith('Create '))return prompt(question);
    return question.includes('gate')?'Verified report':question.includes('decider')?'Steward':'Return to intake';
  });
  return {...f,run};
}

test('an unresolved desk has no shell, and its panel shows only verified mandate limits',async t=>{
  const f=fixture(t);
  const fields=f.records.find(r=>r.discriminator==='mandate').sections[0].fields;
  fields.splice(fields.findIndex(field=>field.key==='moves'),1);
  f.declare(inspection);
  const shell=answer=>refusal({tool_name:'exec_command',cwd:f.root},{root:f.root},{policy:answer[authority]});
  const omitted=await f.open('Seed inspection');
  assert.equal(focus(omitted).deskId,undefined);
  assert.equal(omitted[authority].status,'unresolved');
  assert.match(shell(omitted),/OPERATION-UNSUPPORTED/);
  assert.deepEqual(active(omitted).context.deskSetup.choices[0].shellRestrictions,[]);
  fields.push({key:'moves',value:{kind:'list',items:[]}});
  const closed=await f.open('Seed inspection');
  assert.match(shell(closed),/OPERATION-UNSUPPORTED/);
  assert.deepEqual(active(closed).context.deskSetup.choices[0].shellRestrictions,['mandate/garden-reader']);
  f.declare({...inspection,method:'missing'});
  const wrong=await f.open('Seed inspection');
  assert.equal(focus(wrong).deskId,undefined);
  assert.match(shell(wrong),/OPERATION-UNSUPPORTED/);
  assert.equal(active(wrong).context.deskSetup.choices[0].shellRestrictions,undefined);
});

const panel={id:'example/seed-panel-kit',version:'1.0.0'};
const reviewRead={kit:panel.id,capability:'review-read',profile:'review-reader-profile'};

function panelReview(t){
  const f=review(t);
  const [floor]=ledger(f.root).floors;
  floor.layers[1][0].kit='seed-panel';
  ledger(f.root,{op:'publish',expected:1,floor});
  f.records.push(row('agent','reed'),
    row('mandate','panel-reader',{authority:{participant:ref('agent','reed'),scope:ref('workspace','garden'),moves:scalar('Observation')}}),
    row('capability','verify',{invocation:{agent:ref('agent','reed'),mode:scalar('delegated')},execution:{effects:scalar('read')}}));
  const lock=join(f.root,'.ia','distributions.lock.json');
  f.write(lock,{packages:[base,kit,panel]});
  const routes=bindings=>f.write(join(f.root,'.ia','bindings.json'),{format:1,bindings});
  routes({'knowledge.structure':binding,'work.review-read':reviewRead});
  const draft=async()=>(await f.suggestions(await f.open())).find(d=>d.title==='Proposed desk/garden/verify');
  return {...f,lock,routes,draft};
}

test('work.review-read enables only the matching independent review proposal and live stage',async t=>{
  const f=panelReview(t);
  const draft=await f.draft();
  assert.match(draft.validation,/--review verify/);
  assert.ok(draft.sources.includes('route/'+panel.id+'/work.review-read/review-read'));
  assert.equal(JSON.parse(draft.changes.at(-1)).desks[0].owner,'reed');
  assert.equal(await f.run(()=>'','verify'),false);
  assert.ok(!existsSync(f.path));
  assert.equal(await f.run(()=>'approve garden/verify','verify'),true);
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  ledger(f.root,{op:'enroll',expected:2,actor:'fern',role:'maker',publicKey:publicKey.export({type:'spki',format:'pem'})});
  ledger(f.root,{op:'create',expected:3,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  for(const op of ['accept','start','pass']){
    const state=ledger(f.root);
    ledger(f.root,attest(state,{op,expected:state.version,item:'item-a',stage:'inspect',revision:1,
      definition:2,attempt:'first',actor:'fern',evidence:'Seed report'},privateKey));
  }
  const before=ledger(f.root);
  const answer=await f.open('Spring seeds');
  assert.equal(focus(answer).deskId,'desk/garden/verify');
  assert.equal(answer[authority].stage.status,'ready');
  assert.deepEqual(answer[authority].moves,['Observation']);
  assert.equal(active(answer).context.activity.assignment,undefined);
  assert.equal(active(answer).context.activity.execution,undefined);
  f.routes({'work.review-read':reviewRead});
  const only=await f.open('Spring seeds');
  assert.equal(focus(only).deskId,'desk/garden/verify');
  assert.doesNotMatch(only.structuredContent.method,/work\.review-read/);
  assert.match(refusal({tool_name:'apply_patch'},{root:f.root},{policy:only[authority]}),/refuses Synthesis/);
  f.bind(binding);
  assert.equal(focus(await f.open('Spring seeds')).deskId,undefined);
  await assert.rejects(f.suggestions(only),/Stale/);
  assert.deepEqual(ledger(f.root),before);
});

test('work.review-read cannot substitute a wildcard, wrong method, missing kit or permission',async t=>{
  const f=panelReview(t);
  for(const routes of [{'work.*':reviewRead},{'work.review-read':{...reviewRead,kit:kit.id}},
    {'work.review-read':{...reviewRead,capability:'review-evaluate'}},
    {'work.review-read':[reviewRead,{...reviewRead,kit:kit.id}]}]){
    f.routes({'knowledge.structure':binding,...routes});
    assert.doesNotMatch((await f.draft()).validation,/--review/);
  }
  f.routes({'work.review-read':reviewRead});
  f.write(f.lock,{packages:[base,kit]});
  assert.doesNotMatch((await f.draft()).validation,/--review/);
  f.write(f.lock,{packages:[base,kit,panel,{...panel,id:'other/seed-panel-kit'}]});
  assert.doesNotMatch((await f.draft()).validation,/--review/);
  f.write(f.lock,{packages:[base,kit],entries:[{kind:'package',kits:[panel]}]});
  assert.match((await f.draft()).validation,/--review verify/);
  const last=ledger(f.root).floors.at(-1);
  last.layers[0][0].kit=last.layers[1][0].kit;
  ledger(f.root,{op:'publish',expected:2,floor:last});
  const [maker]=await f.suggestions(await f.open());
  assert.doesNotMatch(maker.validation,/--review/);
  const mandate=f.records.find(r=>r.name==='panel-reader');
  mandate.sections[0].fields.find(field=>field.key==='moves').value=scalar('Synthesis');
  assert.match((await f.draft()).changes.join(' '),/No permitted read or edit/);
  f.records.splice(f.records.findIndex(r=>r.name==='panel-reader'),1);
  assert.match((await f.draft()).changes.join(' '),/Workspace mandate missing/);
  await assert.rejects(f.run(()=>assert.fail(),'verify'),/unambiguous/);
});

test('a published handoff yields a cited preview, then one exact owner-approved edit on repeat opens',async t=>{
  const f=review(t);
  const first=await f.open('Set up desks');
  const [draft]=await f.suggestions(first);
  assert.equal(draft.title,'Proposed desk/garden/inspect');
  const choice=active(first).context.deskSetup.choices.find(c=>c.key==='inspect');
  assert.equal(choice.kind,'proposal');
  assert.equal(choice.review,true);
  assert.equal(choice.agent,'fern');
  assert.equal(choice.takes,'spec');
  assert.deepEqual(choice.gaps,['gate','decider','refusal']);
  assert.deepEqual(choice.shellRestrictions,['mandate/garden-reader']);
  assert.ok(draft.sources.includes('floor/seed-cycle@1#inspect'));
  assert.ok(draft.sources.includes('mandate/garden-reader'));
  assert.ok(draft.sources.includes('playbook/seed-check'));
  assert.match(draft.changes.join(' '),/gate, decider, refusal/);
  assert.match(draft.validation,/Codex project trust/);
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
  assert.doesNotMatch(partial.changes.join(' '),/desks\.json|"method"/);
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

test('carrier installations and folder bindings share one canonical kit across stages and observations',async t=>{
  const f=fixture(t);
  const kb={...kit,id:'inventarch/ia-kb-kit'};
  const lock=join(f.root,'.ia','distributions.lock.json');
  const carrier={kind:'package',kits:[kb]};
  publish(t,f,'ia-kb');
  f.declare(inspection);
  ledger(f.root,{op:'create',expected:1,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  for(const [packages,entries,alias] of [[[base],[carrier],kb.id],[[base,kb],[],'ia-kb'],[[base],[carrier],'ia-kb-kit'],[[base],[carrier],'ia-kb']]){
    f.write(lock,{packages,entries});
    f.bind({...binding,kit:alias});
    f.reader.observe('thread',{...binding,kit:alias==='ia-kb-kit'?alias:kb.id});
    const answer=await f.open('Spring seeds');
    assert.equal(focus(answer).deskId,'desk/garden/inspect');
    const context=active(answer).context;
    assert.match(context.resolved,/inventarch\/ia-kb-kit/);
    assert.ok(context.directory.some(d=>d.parent==='kit/'+kb.id&&d.word==='binding'));
    if(entries.length&&alias==='ia-kb')assert.match(focus(answer).reason,/Use inventarch\/ia-kb-kit for knowledge.structure/);
    else assert.doesNotMatch(focus(answer).reason,/Use inventarch/);
  }
  for(const bad of [{packages:[base],entries:[{...carrier,kind:'hosted'}]},{packages:[base,kb],entries:[carrier]}]){
    f.write(lock,bad);
    const answer=await f.open('Spring seeds');
    assert.equal(focus(answer).deskId,undefined);
    assert.equal(active(answer).context.resolved,undefined);
  }
});

test('the installed package folder is unique to that carrier and cannot guess between publishers',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  f.bind({...binding,kit:'garden-kit'});
  const lock=join(f.root,'.ia','distributions.lock.json');
  f.write(lock,{packages:[base,kit]});
  assert.equal(focus(await f.open('Seed inspection')).deskId,undefined);
  f.write(lock,{packages:[base],entries:[{kind:'package',kits:[kit,{...kit,id:'other/garden-kit'}]}]});
  assert.equal(focus(await f.open()).deskId,undefined);
  f.write(lock,{packages:[base],entries:[{kind:'package',kits:[kit]}]});
  publish(t,f,'garden-kit');
  ledger(f.root,{op:'create',expected:1,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  assert.equal(focus(await f.open('Spring seeds')).deskId,'desk/garden/inspect');
});

test('a bundled folder carried over to a package gives binding guidance before owner review',async t=>{
  const f=review(t);
  const kb={...kit,id:'inventarch/ia-kb-kit'};
  f.write(join(f.root,'.ia','distributions.lock.json'),{packages:[base],entries:[{kind:'package',kits:[kb]}]});
  f.bind({...binding,kit:'ia-kb'});
  const [blocked]=await f.suggestions(await f.open());
  assert.match(blocked.changes.join(' '),/Use inventarch\/ia-kb-kit for knowledge.structure/);
  assert.doesNotMatch(blocked.validation,/--review/);
  await assert.rejects(f.run(()=>assert.fail()),/unambiguous/);
  f.bind({...binding,kit:kb.id});
  assert.equal(await f.run(()=>''),false);
  assert.ok(!existsSync(f.path));
});

test('find-only and explicitly owned user and model methods allow focus, not graph or edit permission',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  f.write(join(f.root,'.ia','bindings.json'),{format:1,bindings:{'knowledge.find':binding}});
  for(const mode of ['user','model']){
    f.records[3]=row('capability','inspect',{invocation:{agent:ref('agent','fern'),mode:scalar(mode)},
      execution:{effects:scalar('read'),input:scalar('seed-request'),outcomes:scalar('seed-report')}});
    const answer=await f.open('Seed inspection');
    assert.equal(focus(answer).deskId,'desk/garden/inspect');
    const record={policy:answer[authority]};
    const check=tool_name=>refusal({tool_name},{root:f.root},record);
    assert.match(check('mcp__ia__ia_kb_read'),/Resolve knowledge.find/);
    assert.match(check('mcp__ia__ia_records'),/knowledge.structure is not bound/);
    assert.match(check('apply_patch'),/refuses Synthesis/);
  }
  f.declare();
  assert.doesNotMatch(JSON.stringify(await f.suggestions(await f.open())),/Proposed desk/);
});

test('a long run history shortens only the directory',async t=>{
  const f=fixture(t);
  publish(t,f);
  for(let i=0;i<620;i++)f.records.push(row('run','seed-'+i));
  const empty=await f.open();
  assert.ok(active(empty).context.limited);
  assert.match((await f.suggestions(empty))[0].title,/Proposed desk/);
  f.declare(inspection);
  const answer=await f.open('Seed inspection');
  assert.equal(focus(answer).deskId,'desk/garden/inspect');
  assert.ok(active(answer).context.directory.some(d=>d.word==='desk'));
});

function system(f,name,...desks){
  const path='.ia/src/systems/'+name;
  mkdirSync(join(f.root,path),{recursive:true});
  f.records.push(row('workspace',name,{},path+'/workspace.ia'));
  f.write(join(f.root,path,'desks.json'),{...doc(...desks),workspace:name});
}

test('only the exact qualified key selects a desk in another admitted workspace',async t=>{
  const f=fixture(t);
  system(f,'plot',inspection);
  f.records.push(row('mandate','plot-reader',{authority:{participant:ref('agent','fern'),scope:ref('workspace','plot'),moves:scalar('Observation')}}));
  assert.equal(focus(await f.open('Seed inspection')).deskId,undefined);
  const answer=await f.open('Please open desk/plot/inspect');
  assert.equal(focus(answer).deskId,'desk/plot/inspect');
  assert.deepEqual(answer[authority].mandates,['mandate/plot-reader']);
  assert.doesNotMatch(answer.structuredContent.message??'',/No desk declared/);
  assert.match((await f.suggestions(answer))[0].why,/Workspace plot/);
  f.declare(inspection);
  assert.equal(focus(await f.open('desk/missing/inspect')).deskId,undefined);
  assert.equal(focus(await f.open('desk/plot/inspect/elsewhere')).deskId,undefined);
  assert.equal(focus(await f.open('Seed inspection')).deskId,'desk/garden/inspect');
  assert.equal(focus(await f.open('desk/plot/inspect')).deskId,'desk/plot/inspect');
  publish(t,f);
  ledger(f.root,{op:'create',expected:1,item:'item-b',title:'Autumn seeds',floor:'seed-cycle'});
  f.reader.observe('thread',{...binding,task:'item-b'});
  const mismatch=await f.open('desk/plot/inspect');
  assert.equal(focus(mismatch).deskId,undefined);
  assert.equal(mismatch[authority].status,'unresolved');
});

test('bad system files are reported separately and never stand in for a desk',async t=>{
  const f=fixture(t);
  system(f,'plot','left');
  const answer=await f.open('Seed inspection');
  assert.equal(answer[authority].status,'unresolved');
  f.declare(inspection);
  const path=join(f.src,'systems','plot','desks.json');
  for(const value of ['{',JSON.stringify({...doc({id:'bad/key'}),workspace:'plot'})]){
    writeFileSync(path,value);
    const ok=await f.open('Seed inspection');
    assert.equal(focus(ok).deskId,'desk/garden/inspect');
    assert.match(ok.structuredContent.message,/systems\/plot\/desks.json/);
    assert.equal(ok[authority].status,'scoped');
  }
});

test('a matched desk with missing evidence keeps its refusal code without acquiring focus',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  for(const [index,code] of [[2,'IA-LOBBY-MANDATE-MISSING'],[3,'IA-LOBBY-CAPABILITY-MISSING']]){
    const [removed]=f.records.splice(index,1);
    const answer=await f.open('Seed inspection');
    assert.equal(focus(answer).deskId,undefined);
    const denial=refusal({tool_name:'mcp__ia__ia_records'},{root:f.root},{policy:answer[authority]});
    assert.ok(denial.includes(code),denial);
    f.records.splice(index,0,removed);
  }
});

test('the preview counts omitted handoffs and owner review can select a later key',async t=>{
  const f=review(t);
  for(let i=1;i<=30;i++)f.records.push(row('capability','lot-'+i,{
    invocation:{agent:ref('agent','fern'),mode:scalar('delegated')},
    execution:{effects:scalar('read'),input:scalar('seed-request'),outcomes:scalar('seed-report')}
  }));
  const answer=await f.open();
  assert.match(answer.structuredContent.message,/9 .*not shown/);
  const suggestions=await f.suggestions(answer);
  assert.equal(suggestions.filter(s=>s.title.startsWith('Proposed desk/')).length,24);
  assert.match(suggestions[0].why,/9 .*not shown/);
  assert.equal(await f.run(preview=>{
    assert.match(preview,/approve garden\/lot-30/);
    return 'approve garden/lot-30';
  },'lot-30'),true);
  assert.equal(JSON.parse(readFileSync(f.path)).desks[0].id,'lot-30');
});

test('equivalent floors share citations, different evidence still blocks review',async t=>{
  const f=review(t);
  const [floor]=ledger(f.root).floors;
  ledger(f.root,{op:'publish',expected:1,floor:{...floor,id:'second'}});
  const drafts=async()=>(await f.suggestions(await f.open())).filter(s=>s.title==='Proposed desk/garden/inspect');
  const list=await drafts();
  assert.equal(list.length,1);
  for(const id of ['seed-cycle','second'])assert.ok(list[0].sources.includes('floor/'+id+'@1#inspect'));
  assert.equal(await f.run(()=>''),false);
  floor.layers[0][0].output='Different result';
  ledger(f.root,{op:'publish',expected:2,floor:{...floor,id:'third'}});
  for(const draft of await drafts())assert.match(draft.changes.join(' '),/Conflicting handoff evidence/);
  await assert.rejects(f.run(()=>assert.fail()),/unambiguous/);
});

test('a stage naming a declared local desk by key does not propose a second desk',async t=>{
  const f=review(t);
  const [floor]=ledger(f.root).floors;
  Object.assign(floor.layers[0][0],{id:'look',desk:'quality'});
  ledger(f.root,{op:'publish',expected:1,floor});
  f.declare({...inspection,id:'quality'});
  ledger(f.root,{op:'create',expected:2,item:'item-a',title:'Spring seeds',floor:floor.id});
  const answer=await f.open('Spring seeds');
  assert.equal(focus(answer).deskId,'desk/garden/quality');
  assert.doesNotMatch(JSON.stringify(await f.suggestions(answer)),/Proposed desk\/garden\/look/);
});

test('setup reports real handoff gaps without requiring edit bindings on complete read-only desks',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  const answer=await f.open('Seed inspection');
  assert.equal(focus(answer).deskId,'desk/garden/inspect');
  const [advice]=await f.suggestions(answer);
  assert.match(advice.changes.join(' '),/takes, gives, gate, decider, refusal/);
  assert.ok(advice.sources.includes('desk/garden/inspect'));
  f.declare({...inspection,takes:'Seeds',gives:'Report',gate:'Reviewed',decider:'fern',refusal:'Return'});
  const complete=await f.open('Seed inspection');
  assert.doesNotMatch(JSON.stringify(await f.suggestions(complete)),/Resolve the reported fields|delivery.change|Owner input needed/);
  assert.equal(focus(complete).deskId,'desk/garden/inspect');
});

test('a task slug outside the ledger cannot hide an unstarted stage from the guard',async t=>{
  const f=fixture(t);
  publish(t,f);
  f.declare(inspection);
  const fields=f.records[2].sections[0].fields;
  fields.find(x=>x.key==='moves').value=scalar('Synthesis');
  fields.push({key:'covers',value:scalar('src/')});
  f.records[3].sections.find(s=>s.name==='execution').fields[0].value=scalar('local-write');
  f.write(join(f.root,'.ia','bindings.json'),{format:1,bindings:{'delivery.change':binding}});
  ledger(f.root,{op:'create',expected:1,item:'item-a',title:'Spring seeds',floor:'seed-cycle'});
  const patch={tool_name:'apply_patch',cwd:f.root,tool_input:{command:'*** Begin Patch\n*** Add File: src/new\n+x\n*** End Patch'}};
  for(const task of [undefined,'not-a-ledger-item']){
    f.reader.observe('thread',{...binding,key:'delivery.change',task});
    for(const objective of ['Seed inspection','Spring seeds','desk/garden/inspect']){
      const answer=await f.open(objective);
      const policy=answer[authority];
      assert.match(refusal(patch,{root:f.root},{policy}),/IA-LOBBY-ASSIGNMENT/,objective);
      assert.equal(policy.stage.item,'item-a');
      assert.equal(policy.stage.status,'ready');
    }
  }
});

test('a ledger update invalidates the card while preserving the chat assignment',async t=>{
  const f=fixture(t);
  f.declare(inspection);
  const before=await f.open('Seed inspection');
  const take=await f.call('ia_explorer_assign',{...pin(before),action:'take',deskId:focus(before).deskId,
    expected:active(before).context.activity.version});
  publish(t,f);
  const after=await f.open('Seed inspection');
  assert.deepEqual(active(after).context.activity.assignment,take.structuredContent.activity.assignment);
  await assert.rejects(f.suggestions(before),/Stale/);
  f.declare({...inspection,label:'Another desk'});
  assert.equal(active(await f.open()).context.activity.assignment,undefined);
});

test('a qualified stage cannot propose a declaration with a different key',async t=>{
  const f=fixture(t);
  publish(t,f);
  const [floor]=ledger(f.root).floors;
  floor.layers[0][0].desk='desk/garden/quality';
  floor.layers[0][0].id='inspect';
  ledger(f.root,{op:'publish',expected:1,floor:{...floor,id:'another'}});
  const list=await f.suggestions(await f.open());
  assert.ok(!list.some(s=>s.sources.includes('floor/another@1#inspect')));
  assert.match(list.find(s=>s.title==='Proposed desk/garden/inspect').validation,/--review/);
});

test('a profile may omit the mandate reference but must respect the workspace mandate',async t=>{
  const f=fixture(t);
  const profile=row('agent-profile','seed-review',{composition:{agent:ref('agent','fern'),
    capabilities:ref('capability','inspect')},execution:{outcomes:scalar('Seed report')}});
  f.records.push(profile);
  const draft=async()=>(await f.suggestions(await f.open()))[0];
  assert.match((await draft()).validation,/--review inspect/);
  profile.sections[0].fields.push({key:'mandate',value:ref('mandate','other')});
  assert.match((await draft()).changes.join(' '),/Conflicting/);
  profile.sections[0].fields.pop();
  f.records.splice(2,1);
  assert.doesNotMatch((await draft()).validation,/--review/);
});

test('a desk path is not a qualified key and literal keys take precedence over punctuation',async t=>{
  const f=fixture(t);
  f.declare(inspection,{...inspection,id:'inspect.',label:'Dotted key'});
  assert.equal(focus(await f.open('Fix desk/README.md for Seed inspection')).deskId,'desk/garden/inspect');
  assert.equal(focus(await f.open('Open desk/garden/inspect.')).deskId,'desk/garden/inspect.');
  f.declare(inspection);
  assert.equal(focus(await f.open('Open desk/garden/inspect.')).deskId,'desk/garden/inspect');
});

test('the setup summary counts additional malformed system declarations',async t=>{
  const f=fixture(t);
  for(const id of ['one','two','three','four'])system(f,id,'invalid');
  const answer=await f.open();
  assert.match(answer.structuredContent.message,/1 more .*not shown/);
  assert.match(JSON.stringify(await f.suggestions(answer)),/1 more .*not shown/);
});

test('owner review identifies an unknown proposal key before asking for input',async t=>{
  const f=review(t);
  await assert.rejects(f.run(()=>assert.fail(),'unknown-key'),/not found/i);
  assert.ok(!existsSync(f.path));
});
