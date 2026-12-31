import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sandbox} from './helpers/fixtures.mjs';
import {digest} from '../scripts/lib/workbench-source.mjs';
import {createWorkbench} from '../scripts/lib/workbench.mjs';
import {intents,membership,personalLobby} from '../scripts/lib/personal-lobby.mjs';

function setup(t){
  const home=sandbox(t),folder=sandbox(t),a=sandbox(t),b=sandbox(t),other=sandbox(t);
  const preferences=join(home,'prefs.json');
  const trusted=new Set([a,b,other]);
  const authorize=path=>trusted.has(path)?path:undefined;
  const project={name:'Sample',members:[
    {name:'Builder',root:a,terms:['build','canvas','feature']},
    {name:'Reader',root:b,terms:['reference','canvas guide','feature']}
  ]};
  const index=JSON.stringify({version:1,projects:[project]});
  const inputs=['private-agent @agent personal-assistant',
    '@agent-profile personal-assistant-profile\n@harness personal-lobby-harness\nimplementation lobby-intake-router\ntarget @agent-profile personal-assistant-profile\nmoves [Observation, Verification, Delegation]'];
  mkdirSync(join(folder,'.ia','src','desks'),{recursive:true});
  mkdirSync(join(folder,'.ia','office'));
  mkdirSync(join(home,'ia-guard'));
  writeFileSync(join(folder,'.ia','src','workspace.ia'),inputs[0]);
  const assistant=join(folder,'.ia','src','desks','personal-assistant.ia');
  writeFileSync(assistant,inputs[1]);
  const registry=join(folder,'.ia','office','projects.json');
  writeFileSync(registry,index);
  writeFileSync(preferences,JSON.stringify({personal_lobby_folder:folder}));
  writeFileSync(join(home,'ia-guard','lobby.json'),JSON.stringify({version:1,folder,preferences,digest:digest(index),identity:inputs.map(digest)}));
  writeFileSync(join(a,'README.md'),'# Build shop\n');
  writeFileSync(join(b,'README.md'),'# Library\n');
  function open(cwd){
    return personalLobby(home,cwd,authorize,createWorkbench(cwd,authorize),()=>assert.fail('no native door for preview'));
  }
  return {home,a,b,other,authorize,open,project,preferences,registry,assistant,trusted};
}

test('personal intake resolves whole phrases and preserves ambiguity',t=>{
  const {project}=setup(t);
  assert.deepEqual(intents(project,'Review my CANVAS-guide.'),['Reader']);
  assert.deepEqual(intents(project,'rebuild'),[]);
  assert.deepEqual(intents(project,'build a reference'),['Builder','Reader']);
  assert.deepEqual(intents(project,'feature'),['Builder','Reader']);
});

test('peer orientation preserves the actual enrollment and scopes graph handles',async t=>{
  const {a,b,open,trusted}=setup(t);
  for(const root of [a,b]){
    const lobby=open(root);
    let actual;
    const view=async objective=>(await lobby.call('ia_open_explorer',{objective},'one',r=>{actual=r.structuredContent.activeWorkspace.title})).structuredContent;
    const page=await view('canvas guide');
    assert.equal(actual,root===a?'Build shop':'Library');
    assert.equal(page.activeWorkspace.title,'Library');
    assert.equal(page.workspaces.length,2);
    assert.ok(!JSON.stringify(page).includes(JSON.stringify(root).slice(1,-1)));
    const {workspaceId,revision}=page.activeWorkspace;
    const args={workspaceId,pinnedRevision:revision};
    await assert.rejects(lobby.call('ia_explorer_activity',args,'two'),/Stale/);
    if(root===a)await assert.rejects(lobby.call('ia_explorer_assign',{...args,action:'take',expected:'x'},'one'),/Read-only/);
    const pick=await view('feature');
    assert.equal(pick.mode,'selection');
    assert.equal(pick.activeWorkspace,undefined);
    assert.equal((await view('build')).activeWorkspace.title,'Build shop');
    trusted.delete(root===a?b:a);
    await assert.rejects(lobby.call('ia_explorer_overview',{workspaceId},'one'),/Stale/);
    trusted.add(root===a?b:a);
  }
});

test('missing preference, modified profile, tampered registry and unrelated checkout cannot join',t=>{
  for(const key of ['preferences','assistant','registry']){
    const fixture=setup(t);
    const {home,a,other,authorize}=fixture;
    assert.ok(membership(home,a,authorize));
    assert.equal(membership(home,other,authorize),undefined);
    writeFileSync(fixture[key],'{}');
    assert.equal(membership(home,a,authorize),undefined);
  }
});

import {pinnedDoor,lookup,routing,verifyRoute} from '../scripts/lib/codex-route.mjs';
import {fingerprint} from '../scripts/lib/codex-policy.mjs';

test('a private door must match its exact source release, checkout and reviewed bytes',t=>{
  const home=sandbox(t),root=sandbox(t),version='3.14.0';
  const folder=join(home,'ia-guard','doors',version);
  const pkg=join(folder,'node_modules','@inventarch','mcp-door');
  mkdirSync(join(pkg,'dist'),{recursive:true});
  const entry=join(pkg,'dist','main.js');
  writeFileSync(entry,'');
  writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'@inventarch/mcp-door',version}));
  const selection={root,version,kind:'source'};
  assert.equal(pinnedDoor(home,selection),undefined);
  writeFileSync(folder+'.json',JSON.stringify({root,material:fingerprint(folder)}));
  assert.equal(pinnedDoor(home,selection),entry);
  assert.equal(pinnedDoor(home,{...selection,kind:'installed'}),undefined);
  assert.equal(pinnedDoor(home,{...selection,root:home}),undefined);
  assert.equal(pinnedDoor(home,{...selection,version:'3.14.1'}),undefined);
  writeFileSync(entry,'changed');
  assert.throws(()=>pinnedDoor(home,selection),/pin failed/);
});

test('changing destinations revokes the old route before admission and isolates threads',t=>{
  const {a,b,home,authorize,open,trusted}=setup(t);
  const build=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url)));
  for(const root of [a,b]){
    mkdirSync(join(root,'.ia','src'),{recursive:true});
    writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[build.bases[0]]}));
  }
  writeFileSync(join(home,'ia-guard','enabled'),'');
  const r=routing(home,a,open(a),authorize);
  const answer={structuredContent:{activeWorkspace:{admitted:true}}};
  const first=r.begin('thread','reference');
  assert.throws(()=>r.current('thread'));
  first.commit(answer);
  assert.equal(r.current('thread').root,b);
  assert.equal(lookup(home,'other'),undefined);
  const saved=lookup(home,'thread');
  const next=r.begin('thread','build');
  first.commit(answer);
  assert.throws(()=>r.current('thread'));
  next.commit(answer);
  assert.equal(r.current('thread').root,a);
  r.begin('thread','feature');
  assert.throws(()=>r.current('thread'));
  trusted.delete(b);
  assert.throws(()=>verifyRoute(home,saved,authorize));
});

import {guard} from '../scripts/codex-pre-tool.mjs';
import {current,enrollment} from '../scripts/lib/codex-enrollment.mjs';

test('stale registrations, failed handoffs and repeat visits cannot lend another workspace a session',async t=>{
  const {a,b,other,home,authorize,open}=setup(t);
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  for(const [root,name] of [[a,'one'],[b,'two']]){
    mkdirSync(join(root,'.ia','src'),{recursive:true});
    writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[base]}));
    mkdirSync(join(root,'.git'));
    writeFileSync(join(root,'.git','config'),'[remote "origin"]\n url = https://github.com/example/'+name+'.git\n');
  }
  writeFileSync(join(home,'config.toml'),[a,b,other].map(root=>'[projects.'+JSON.stringify(root)+']\ntrust_level="trusted"\n').join(''));
  writeFileSync(join(home,'ia-guard','enabled'),'');
  const r=routing(home,a,open(a),authorize);
  const event={hook_event_name:'PreToolUse',session_id:'chat',cwd:a};
  const read=async(repo,cwd=a)=>guard({...event,cwd,tool_name:'mcp__codex_apps__github_get_pr_info',
    tool_input:{repository_full_name:'example/'+repo,pr_number:2}},home);
  const denied=async result=>(await result)?.hookSpecificOutput?.permissionDecision==='deny';
  r.begin('chat','feature');
  assert.equal(await denied(read('one')),true);
  writeFileSync(join(home,'ia-guard','routes',digest('chat')+'.json'),'{');
  const next=r.begin('chat','Reader');
  assert.throws(()=>r.current('chat'));
  assert.equal(await denied(read('one')),true);
  assert.equal(await denied(read('two')),false);
  assert.equal(await denied(read('two',other)),true);
  assert.equal(await denied(guard({...event,tool_name:'exec_command'},home)),true);
  const answer={structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'reader'}}}};
  next.commit(answer);
  const selection=r.current('chat');
  const observe=enrollment(home);
  observe('chat',selection,'ia_open_explorer',answer);
  observe('chat',selection,'ia_session',{structuredContent:{workspace:'reader',root:b,sessionId:'ok'}});
  assert.ok(current(home,'chat',selection));
  r.begin('chat','Builder');
  assert.equal(await denied(read('two')),true);
  r.begin('chat','Reader').commit(answer);
  assert.equal(current(home,'chat',selection),false);
  writeFileSync(join(b,'package.json'),JSON.stringify({dependencies:{'@inventarch/cli':'3.11.1'}}));
  assert.equal(await denied(read('two')),true);
});

import {constraints as deskPolicy,refusal as deskRefusal} from '../scripts/lib/codex-policy.mjs';

test('a destination desk intersects every mandate and cannot fall back to the workspace on a tie',()=>{
  const id='desk/studio/check',person='agent/checker';
  const ref=(discriminator,name)=>({kind:'ref',discriminator,name});
  const row=(kind,name,fields={})=>({discriminator:kind,name,identity:kind+'/'+name,
    sections:Object.entries(fields).map(([name,items])=>({name,fields:Object.entries(items).map(([key,value])=>({key,value}))}))});
  const limit=(name,move)=>row('mandate',name,{authority:{participant:ref('agent','checker'),
    scope:ref('workspace','studio'),moves:{kind:'scalar',text:move}}});
  const data={context:{sourceRevision:'rev'},rows:[row('workspace','studio'),row('agent','checker'),
    row('capability','inspect',{invocation:{agent:ref('agent','checker')},execution:{effects:{text:'read'}}}),
    limit('first','Observation')],primary:new Map([[id,'inspect']]),extra:new Map([[id,{id,word:'desk'}]]),
    edges:[{from:id,to:person,predicate:'owner'}]};
  const position={version:0,focus:{deskId:id},items:[]};
  const check=tool_name=>deskRefusal({tool_name},{root:'here'},{peer:true,policy:deskPolicy(data,position)});
  assert.match(check('Bash'),/cannot verify this command/);
  assert.match(check('spawn_agent'),/never allows this tool/);
  assert.match(check('mcp__ia__ia_records'),/Resolve knowledge.structure/);
  assert.equal(deskPolicy(data,{...position,focus:{}}).status,'unresolved');
  data.rows.push(limit('second','Verification'));
  assert.match(check('mcp__ia__ia_records'),/refuses Observation/);
});
