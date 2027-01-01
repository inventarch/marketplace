import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { guard } from '../scripts/codex-pre-tool.mjs';
import { checked, enrollment } from '../scripts/lib/codex-enrollment.mjs';
import { boundary } from '../scripts/lib/workbench-source.mjs';
import { sandbox } from './helpers/fixtures.mjs';

test('IA requires both local admission and the same thread session before a covered tool',async t=>{
  const home=sandbox(t,'guard-'), root=sandbox(t,'project-'), plain=sandbox(t,'plain-');
  const cwd=join(root,'child');
  mkdirSync(cwd);
  mkdirSync(join(home,'ia-guard'));
  writeFileSync(join(home,'ia-guard','enabled'),'');
  writeFileSync(join(home,'config.toml'),[root,plain].map(dir=>'[projects.'+JSON.stringify(dir)+']\ntrust_level="trusted"\n').join(''));
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  mkdirSync(join(root,'.ia','src'),{recursive:true});
  writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[base]}));
  writeFileSync(join(root,'.ia','src','desks.json'),'{}');
  const scope=boundary(cwd,root),observe=enrollment(home);
  const event={hook_event_name:'PreToolUse',cwd,session_id:'thread',tool_name:'Bash'};
  const blocked=async extra=>(await guard({...event,...extra},home))?.hookSpecificOutput?.permissionDecision==='deny';
  assert.equal(await blocked({cwd:plain}),false);
  for(const tool_name of ['Bash','apply_patch','mcp__other__query','update_plan'])assert.equal(await blocked({tool_name}),true);
  for(const tool_name of ['mcp__ia__ia_open_explorer','mcp__ia__ia_session'])assert.equal(await blocked({tool_name}),false);
  const open={structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'owner'}}}};
  const session={structuredContent:{sessionId:'abc',workspace:'owner',root}};
  observe('thread',scope,'ia_open_explorer',open);
  assert.equal(await blocked(),true);
  observe('thread',scope,'ia_session',{structuredContent:{...session.structuredContent,root:plain}});
  assert.equal(await blocked(),true);
  observe('thread',scope,'ia_session',session);
  assert.equal(await blocked(),true);
  assert.equal(await blocked({tool_name:'mcp__ia__ia_scope'}),false);
  assert.equal(checked(home,'thread',scope),true);
  assert.equal(await blocked({session_id:'other'}),true);
  assert.equal(checked(home,'thread',scope,Date.now()+9*3600000),false);
  observe('thread',scope,'ia_session',{isError:true});
  assert.equal(await blocked(),true);
  observe('thread',scope,'ia_session',session);
  writeFileSync(join(root,'.ia','bindings.json'),'{}');
  assert.equal(await blocked(),true);
  mkdirSync(join(cwd,'.ia'));
  assert.equal(await blocked(),true);
});

import {authority,inForce,refusal,resolved} from '../scripts/lib/codex-policy.mjs';
import {current} from '../scripts/lib/codex-enrollment.mjs';

test('desk coverage and actual method evidence intersect on every patch',t=>{
  const root=sandbox(t),kitRoot=sandbox(t),home=sandbox(t);
  const selection={root};
  const kit='example/change-kit',capability='edit',archive='a'.repeat(64),revision='b'.repeat(64);
  mkdirSync(join(root,'.ia','src'),{recursive:true});
  mkdirSync(join(home,'ia-guard'));
  writeFileSync(join(home,'ia-guard','enabled'),'');
  const put=(file,data)=>writeFileSync(join(root,'.ia',file),JSON.stringify(data));
  put('bindings.json',{format:1,bindings:{'delivery.*':{kit,capability}}});
  put('distributions.lock.json',{packages:[{id:kit,version:'1.0.0',archive}]});
  const packet={contract:3,digest:revision,binding:{key:'delivery.change',kit,capability,via:'wildcard'},
    closure:{kit,archive,version:'1.0.0'},scope:{workspace:{root,revision}},envelope:{kitRoot},references:[],
    missing:[],evidence:{required:[]},effectiveOperations:{status:'host-determined',runner:[]}};
  const policy={status:'scoped',desk:'desk/example/editor',owner:'editor',revision,
    moves:['Synthesis'],effects:['local-write'],covers:[['docs/'],['docs/public/']]};
  const method=resolved(packet,selection,policy);
  assert.equal(method?.key,'delivery.change');
  for(const changes of [{missing:['check']},{scope:{workspace:{root,revision:'old'}}},
    {binding:{...packet.binding,capability:'other'}},{effectiveOperations:{status:'unknown'}}])
    assert.equal(resolved({...packet,...changes},selection,policy),undefined);
  const patch=(file,extra='')=>({tool_name:'apply_patch',cwd:root,
    tool_input:{command:'*** Begin Patch\n*** Update File: '+file+'\n'+extra+'@@\n-old\n+new\n*** End Patch'}});
  const event=patch('docs/public/a');
  const check=(e=event,p=policy,m=method)=>refusal(e,selection,{policy:p,method:m});
  assert.equal(check(),undefined);
  const carrier={kind:'package',kits:[{id:kit,version:'1.0.0',archive}]};
  put('distributions.lock.json',{packages:[],entries:[carrier]});
  put('bindings.json',{format:1,bindings:{'delivery.*':{kit:'change-kit',capability}}});
  const packaged=resolved({...packet,binding:{...packet.binding,kit:'change-kit'}},selection,policy);
  assert.equal(packaged?.kit,kit);
  assert.equal(check(event,{...policy,stage:{actor:'editor',status:'start',kit:'change-kit'}},packaged),undefined);
  put('bindings.json',{format:1,bindings:{'delivery.*':{kit,capability}}});
  assert.equal(check(event,{...policy,stage:{actor:'editor',status:'start',kit:'change'}}),undefined);
  assert.match(check(event,policy,{...method,archive:'c'.repeat(64)}),/differs from project lock/);
  put('distributions.lock.json',{packages:carrier.kits,entries:[carrier]});
  assert.match(check(),/differs from project lock/);
  put('distributions.lock.json',{packages:carrier.kits});
  put('bindings.json',{format:1,bindings:{'delivery.*':{kit:'ia-authoring',capability}}});
  const full='inventarch/ia-authoring-kit';
  const alias={...packet,binding:{...packet.binding,kit:full},closure:{...packet.closure,kit:full}};
  assert.equal(resolved(alias,selection,policy)?.kit,full);
  assert.equal(resolved(packet,selection,policy),undefined);
  put('bindings.json',{format:1,bindings:{'delivery.*':{kit,capability}}});
  const cross=e=>refusal(e,selection,{policy,method,peer:true});
  assert.ok(cross(event));
  assert.equal(cross(patch(join(root,'docs','public','a'))),undefined);
  assert.ok(cross(patch(join(home,'docs','public','a'))));
  assert.ok(cross(patch(join(root,'docs','public','a'),'*** Move to: '+join(home,'a')+'\n')));

  for(const file of ['docs/publicity/a','docs/private/a','docs/public/../b','docs/public/a:stream','../a','docs/public/a.'])
    assert.match(check(patch(file)),/coverage/);
  for(const kind of ['Move to','Update File','Add File','Delete File'])
    assert.match(check(patch('docs/public/a','*** '+kind+': elsewhere\n')),/coverage/);
  for(const changes of [{moves:[]},{effects:[]},{stage:{actor:'other',status:'start'}},
    {stage:{actor:'editor',status:'accept'}},{stage:{actor:'editor',status:'start',kit:'another'}}])
    assert.ok(check(event,{...policy,...changes}));
  for(const changes of [{key:'work.task'},{version:'2.0.0'},{required:['check']}])
    assert.ok(check(event,policy,{...method,...changes}));
  // A rule that may apply counts as one that does. It is named, not a lock.
  const pending=resolved({...packet,references:[{identity:'g/governance/law/own-worktree',when:'activation'},{identity:'g/governance/law/other',when:'always'}]},selection,policy);
  assert.deepEqual(pending.conditional,['own-worktree']);
  assert.equal(check(event,policy,pending),undefined);
  assert.match(inForce({method:pending}),/in force.*own-worktree/);
  assert.equal(inForce({method}),'');
  // A kit offers checks without requiring them, as every bundled delivery kit does.
  assert.equal(check(event,policy,{...method,runner:['lint']}),undefined);
  const observe=enrollment(home);
  const open={structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'owner'}}},[authority]:policy};
  const read=()=>current(home,'chat',selection);
  observe('chat',selection,'ia_open_explorer',open);
  observe('chat',selection,'ia_session',{structuredContent:{sessionId:'abc',workspace:'owner',root}});
  observe('chat',selection,'ia_method',{structuredContent:packet});
  assert.equal(read().method.digest,packet.digest);
  observe('chat',selection,'ia_method',{isError:true});
  assert.equal(read().method,undefined);
  observe('chat',selection,'ia_method',{structuredContent:packet});
  observe('chat',selection,'ia_open_explorer',open);
  assert.equal(read().method,undefined);
  writeFileSync(join(kitRoot,'changed'),'');
  assert.match(check(),/Kit changed/);
  put('src/changed.ia',{});
  assert.equal(read(),false);
});

test('language-only project keeps governance after enrollment and cannot downgrade a declared desk',async t=>{
  const home=sandbox(t),root=sandbox(t);
  mkdirSync(join(home,'ia-guard'));
  writeFileSync(join(home,'ia-guard','enabled'),'');
  writeFileSync(join(home,'config.toml'),'[projects.'+JSON.stringify(root)+']\ntrust_level="trusted"\n');
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  const src=join(root,'.ia','src');
  mkdirSync(join(src,'node_modules'),{recursive:true});
  writeFileSync(join(src,'node_modules','desks.json'),'{}');
  writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[base]}));
  const scope=boundary(root,root),observe=enrollment(home);
  const event={hook_event_name:'PreToolUse',cwd:root,session_id:'one',tool_name:'Bash'};
  const blocked=async()=>!!(await guard(event,home))?.hookSpecificOutput?.permissionDecision;
  const enroll=()=>{
    observe('one',scope,'ia_open_explorer',{structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'owner'}}}});
    observe('one',scope,'ia_session',{structuredContent:{sessionId:'abc',workspace:'owner',root}});
  };
  assert.equal(await blocked(),true);
  enroll();
  assert.equal(await blocked(),false);
  writeFileSync(join(src,'desks.json'),'{}');
  assert.equal(await blocked(),true);
  enroll();
  assert.equal(await blocked(),true);
});
