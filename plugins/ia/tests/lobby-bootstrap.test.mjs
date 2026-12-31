// The numbered requirements of the lobby bootstrap, run through the real
// server and guard. Only the door and the repositories are synthetic.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,rmSync,readdirSync,readFileSync,statSync,symlinkSync,writeFileSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {lobbyFixture} from './helpers/lobby.mjs';
import {PLUGIN,sandbox} from './helpers/fixtures.mjs';
import {digest} from '../scripts/lib/workbench-source.mjs';
import {registry,resolveIntent} from '../scripts/lib/personal-lobby.mjs';
import {diagnoseInstallation} from '../scripts/lib/lobby-diagnose.mjs';
import {fingerprint} from '../scripts/lib/codex-policy.mjs';
import {bootstrapOperation} from '../scripts/lib/codex-bootstrap.mjs';
import {checkPacket,release,verify as verifyHandoff} from '../scripts/lib/codex-handoff.mjs';
import {apply,plan} from '../scripts/lobby-repair.mjs';

async function enter(server,objective,thread,extra){
  const opened=await server.call('ia_open_explorer',{objective,...extra},thread);
  return {opened,session:await server.call('ia_session',{},thread)};
}
const scope=async(server,thread)=>(await server.call('ia_scope',{},thread)).body.result.token;

for(const [letter,name,objective] of [['A','Office','Change the floor builder'],['B','Marketplace','Package the plugin']]){
  test(letter+'. launch Apps, select '+name+', establish its own session',async t=>{
    const {connect,repos}=lobbyFixture(t),server=connect('Apps');
    const {opened,session}=await enter(server,objective);
    assert.match(opened.body.message,new RegExp('Routed to '+name));
    assert.equal(session.body.root,repos[name]);
    assert.equal(session.body.workspace,'workspace-system/definition/workspace/'+name.toLowerCase());
    assert.equal((await server.call('ia_catalogue',{lane:'delivery'})).body.workspace,session.body.workspace);
  });
}

test('C, D, I. an authorized Knowledge read, then Office again with fresh tokens that never cross',async t=>{
  const {connect,repos}=lobbyFixture(t),server=connect('Office');
  const {session}=await enter(server,'Read the platform kb');
  assert.equal(session.body.root,repos.Knowledge);
  const kb=await scope(server);
  const read=await server.call('ia_get',{within:kb});
  assert.equal(read.body.result.root,repos.Knowledge);
  const back=await enter(server,'Continue the floor builder');
  assert.equal(back.session.body.root,repos.Office);
  const office=await scope(server);
  assert.notEqual(office,kb);
  assert.equal((await server.call('ia_scope',{within:kb})).isError,true);
  // The same destination again is a new selection with a new door.
  await enter(server,'Read the platform kb');
  assert.equal((await server.call('ia_scope',{within:kb})).isError,true);
});

test('E, K. browsing changes neither execution nor accepted work',async t=>{
  const {connect,repos,home}=lobbyFixture(t),server=connect('Apps');
  const {opened}=await enter(server,'Change the floor builder');
  const token=await scope(server);
  const route=join(home,'ia-guard','routes',digest('one')+'.json'),before=readFileSync(route,'utf8');
  for(const card of opened.body.workspaces.filter(w=>/Knowledge|Apps/.test(w.title))){
    const seen=await server.call('ia_explorer_overview',{workspaceId:card.workspaceId});
    assert.ok(!seen.isError,card.title);
  }
  assert.equal(readFileSync(route,'utf8'),before);
  assert.ok(!(await server.call('ia_scope',{within:token})).isError);
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.execution.root,repos.Office);
});

test('F, G, H. ambiguous, untrusted and preview destinations refuse with their own reason',async t=>{
  const {connect,ask}=lobbyFixture(t),server=connect('Apps');
  for(const [objective,code] of [['Connect the plugin to the floor builder','IA-LOBBY-DESTINATION-AMBIGUOUS'],
    ['Fix the remote','IA-LOBBY-DESTINATION-UNAVAILABLE'],['Write the drafts','IA-LOBBY-DESTINATION-PREVIEW'],
    ['Do something','IA-LOBBY-DESTINATION-UNRESOLVED']]){
    const {session}=await enter(server,objective,code);
    assert.equal(session.refused,code);
    const shell=await ask('exec_command',{command:'dir'},code);
    assert.equal(shell.code,code);
    assert.equal(shell.detail.next.length>0,true);
  }
  const named=await enter(server,'Connect the plugin to the floor builder','named',{destination:'Office'});
  assert.equal(named.session.isError,undefined);
  assert.equal((await enter(server,'Anything','false',{destination:'Elsewhere'})).session.refused,'IA-LOBBY-DESTINATION-UNKNOWN');
  assert.equal((await enter(server,'Package the plugin','contradiction',{destination:'Office'})).session.refused,'IA-LOBBY-DESTINATION-CONFLICT');
});

test('J. expired, changed, copied and replayed sessions authorize nothing',async t=>{
  const {connect,ask,repos,home}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Read the platform kb');
  const dir=join(home,'ia-guard','sessions'),routes=join(home,'ia-guard','routes');
  const record=()=>readdirSync(dir).map(f=>join(dir,f)).find(f=>JSON.parse(readFileSync(f,'utf8')).admitted);
  const file=record(),saved=readFileSync(file,'utf8');
  const probe=async(thread='one')=>(await ask('mcp__ia__ia_get',{},thread)).code;
  assert.equal(await probe(),'');
  writeFileSync(file,JSON.stringify({...JSON.parse(saved),at:Date.now()-9*3600000}));
  assert.equal(await probe(),'IA-LOBBY-SESSION-EXPIRED');
  writeFileSync(file,saved);
  // Copy both records to another conversation's names.
  writeFileSync(join(routes,digest('thief')+'.json'),readFileSync(join(routes,digest('one')+'.json')));
  writeFileSync(join(dir,digest(JSON.stringify([repos.Knowledge,'thief']))+'.json'),saved);
  assert.equal(await probe('thief'),'IA-LOBBY-ROUTE-STALE');
  await server.call('ia_open_explorer',{objective:'Read the platform kb'});
  writeFileSync(file,saved);
  assert.equal(await probe(),'IA-LOBBY-SESSION-STALE');
  await server.call('ia_session');
  assert.equal(await probe(),'');
  writeFileSync(join(repos.Knowledge,'.ia','src','new.ia'),'');
  assert.equal(await probe(),'IA-LOBBY-SESSION-STALE');
});

test('L. two conversations on one server keep separate destinations, doors and tokens',async t=>{
  const {connect,repos}=lobbyFixture(t),server=connect('Apps');
  const [a,b]=await Promise.all([enter(server,'Change the floor builder','a'),enter(server,'Read the platform kb','b')]);
  assert.equal(a.session.body.root,repos.Office);
  assert.equal(b.session.body.root,repos.Knowledge);
  const [x,y]=await Promise.all([scope(server,'a'),scope(server,'b')]);
  assert.ok(x.includes('office')&&y.includes('knowledge'));
  await enter(server,'Package the plugin','b');
  assert.ok(!(await server.call('ia_scope',{within:x},'a')).isError);
});

test('M. an unbound method is reported as the missing binding',async t=>{
  const {connect,ask}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const read=await ask('mcp__ia__ia_get');
  assert.equal(read.code,'IA-LOBBY-BINDING-MISSING');
  assert.match(read.reason,/knowledge\.structure/);
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.bindings['delivery.change'],'answered');
  assert.equal(report.bindings['knowledge.find'],'missing');
});

test('N, O. diagnosis works with nothing selected while every other operation stays blocked',async t=>{
  const {connect,ask,home}=lobbyFixture(t),server=connect('Apps');
  const before=readdirSync(join(home,'ia-guard')).sort();
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.state,'UNRESOLVED');
  assert.equal(report.problems[0].code,'IA-LOBBY-DESTINATION-UNRESOLVED');
  assert.ok(report.problems.every(p=>p.next));
  assert.deepEqual(readdirSync(join(home,'ia-guard')).sort(),before);
  const denied=[['exec_command',{command:'node lobby-repair.mjs --apply'}],['shell',{command:['cat','x']}],['apply_patch',{command:'*** Begin Patch\n*** End Patch'}],
    ['Write',{}],['mcp__other__query',{}],['mcp__codex_app__create_thread',{prompt:'x',target:{}}],['mcp__codex_app__send_message_to_thread',{}],['mcp__codex_app__list_projects',{all:true}],
    ['mcp__ia__ia_lobby_diagnose',{root:'x'}],['mcp__ia__ia_open_explorer',{objective:'office',path:'x'}],['mcp__ia__ia_get',{}],['mcp__ia__toString',{}]];
  for(const stage of ['nothing','selected']){
    if(stage==='selected')await server.call('ia_open_explorer',{objective:'Change the floor builder'});
    for(const [tool,input] of denied)assert.equal((await ask(tool,input)).denied,true,stage+' '+tool);
    for(const tool of ['mcp__codex_app__list_projects','mcp__ia__ia_lobby_diagnose','mcp__ia__ia_open_explorer','mcp__ia__ia_session','request_user_input'])
      assert.equal((await ask(tool)).denied,false,stage+' '+tool);
  }
  assert.equal(bootstrapOperation('constructor'),undefined);
  for(const input of [{command:'dir'},{root:'x'},{query:'x'.repeat(70000)},[]])assert.ok(bootstrapOperation('tool_search',input).invalid);
  assert.equal(bootstrapOperation('tool_search',{query:'threads',limit:5}).invalid,undefined);
});

test('a destination whose locked release was not restored says so and quotes no project text',async t=>{
  const {connect,ask,repos}=lobbyFixture(t),server=connect('Apps');
  writeFileSync(join(repos.Office,'.ia','drift'),'');
  const {opened,session}=await enter(server,'Change the floor builder');
  assert.equal(session.refused,'IA-LOBBY-WORKSPACE-RESTORE');
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-WORKSPACE-RESTORE');
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.problems[0].code,'IA-LOBBY-WORKSPACE-RESTORE');
  assert.ok(!JSON.stringify([opened,report]).includes('SECRET'));
});

test('an unverified registry or selection is reported and never replaced by the launch workspace',async t=>{
  const {connect,home}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const route=join(home,'ia-guard','routes',digest('one')+'.json');
  writeFileSync(route,'{');
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.state,'BLOCKED');
  assert.deepEqual([report.bindings,report.execution,report.door],[null,null,null]);
  const pointer=join(home,'ia-guard','lobby.json');
  writeFileSync(pointer,JSON.stringify({...JSON.parse(readFileSync(pointer,'utf8')),digest:'x'}));
  assert.ok((await server.call('ia_lobby_diagnose')).body.problems.some(p=>p.code==='IA-LOBBY-REGISTRY'));
});

const patch=path=>({command:'*** Begin Patch\n*** Add File: '+path+'\n+x\n*** End Patch'});
test('a launch repository without a method is confined, and loses the exemption after a redirect',async t=>{
  const {connect,ask,repos}=lobbyFixture(t),server=connect('Knowledge');
  const office=join(repos.Office,'evil.txt').replaceAll('\\','/');
  const from=(tool,input)=>ask(tool,input,'one','Knowledge');
  await enter(server,'Update the specs');
  assert.equal((await from('apply_patch',patch('notes.md'))).denied,false);
  for(const path of [office,'../x.txt','sub/../../x','.codex/config.toml','.git/config'])assert.equal((await from('apply_patch',patch(path))).code,'IA-LOBBY-COVERAGE');
  assert.equal((await from('exec_command',{command:'dir',workdir:repos.Office})).denied,true);
  assert.equal((await from('mcp__codex_app__create_thread',{prompt:'x'})).denied,true);
  await enter(server,'Change the floor builder');
  await enter(server,'Update the specs');
  for(const [tool,input] of [['exec_command',{command:'dir'}],['apply_patch',patch('notes.md')],['spawn_agent',{}]])
    assert.equal((await from(tool,input)).denied,true,tool);
  // A parser that trims more than this one would read these as headers.
  for(const lead of ['\u0085',' ','\u00a0','\u200b','\r'])
    assert.equal((await ask('apply_patch',{command:'*** Begin Patch\n*** Add File: notes.md\n+x\n'+lead+'*** Add File: '+office+'\n+x\n*** End Patch'},'other','Drafts')).denied,true);
  // A preview member never opened the lobby.
  const plain=(tool,input)=>ask(tool,input,'other','Drafts');
  assert.equal((await plain('apply_patch',patch(office))).denied,true);
  assert.equal((await plain('exec_command',{command:'dir',workdir:repos.Office})).denied,true);
  assert.equal((await plain('apply_patch',patch('notes.md'))).denied,false);
  // Naming itself changes nothing. Naming another repository ends it.
  const drafts=connect('Drafts');
  await drafts.call('ia_open_explorer',{objective:'Write the drafts'},'other');
  assert.equal((await plain('apply_patch',patch('notes.md'))).denied,false);
  assert.equal((await plain('apply_patch',patch(office))).denied,true);
  assert.equal((await drafts.call('ia_session',{},'other')).refused,'IA-LOBBY-DESTINATION-PREVIEW');
  await drafts.call('ia_open_explorer',{objective:'Change the floor builder'},'other');
  await drafts.call('ia_open_explorer',{objective:'Write the drafts'},'other');
  assert.equal((await plain('exec_command',{command:'dir'})).denied,true);
});
test('a broken registry never becomes a launch session, and an unlisted project is unaffected',async t=>{
  const {connect,home,ask,repos}=lobbyFixture(t),server=connect('Apps');
  const pointer=join(home,'ia-guard','lobby.json');
  writeFileSync(pointer,JSON.stringify({...JSON.parse(readFileSync(pointer,'utf8')),digest:'x'}));
  assert.equal((await enter(server,'Change the floor builder')).session.refused,'IA-LOBBY-REGISTRY');
  // The guard is as strict: no session, and a preview member stays confined.
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-REGISTRY');
  const office=join(repos.Office,'evil.txt').replaceAll('\\','/');
  assert.equal((await ask('apply_patch',patch(office),'two','Drafts')).denied,true);
  // The owner can still work in the private folder that repairs the registry.
  const {registry}=await import('../scripts/lib/personal-lobby.mjs');
  const folder=JSON.parse(readFileSync(pointer,'utf8')).folder;
  assert.deepEqual(registry(home,folder,()=>folder),{});
  const other=sandbox(t),config=join(home,'config.toml');
  appendFileSync(config,'\n[projects.'+JSON.stringify(other)+']\ntrust_level = "trusted"\n');
  assert.equal((await ask('exec_command',{},'two','Apps',other)).denied,false);
});
test('only one of several simultaneous thread requests is allowed',async t=>{
  const {connect,ask,home}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const {create}=(await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).body;
  // Replay the race: a second guard still sees the record as it was before the first.
  const file=join(home,'ia-guard','handoffs',digest('one')+'.json'),before=readFileSync(file,'utf8');
  assert.equal((await ask('mcp__codex_app__create_thread',create)).denied,false);
  writeFileSync(file,before);
  assert.equal((await ask('mcp__codex_app__create_thread',create)).code,'IA-LOBBY-HANDOFF-UNCERTAIN');
});

// These go straight to the server, as they would with no guard registered.
const direct=async(server,name,args={},threadId='one')=>(await server.send('tools/call',{name,arguments:args,_meta:{threadId}})).result;
const refusedWith=r=>r.structuredContent?.error?.code;
test('the server alone enforces selection, session, method and claims',async t=>{
  const {connect,repos,trust,home}=lobbyFixture(t);
  const server=connect('Apps');
  await server.ready;
  assert.equal(refusedWith(await direct(server,'ia_session')),'IA-LOBBY-DESTINATION-UNRESOLVED');
  await direct(server,'ia_open_explorer',{objective:'Change the floor builder'});
  assert.equal(refusedWith(await direct(server,'ia_scope')),'IA-LOBBY-SESSION-REQUIRED');
  assert.equal(refusedWith(await direct(server,'ia_session',{parent:'x'})),'IA-LOBBY-ARGUMENTS');
  assert.equal(refusedWith(await direct(server,'ia_session',{claim:{}})),'IA-LOBBY-ARGUMENTS');
  assert.equal((await direct(server,'ia_session')).structuredContent.root,repos.Office);
  assert.equal(refusedWith(await direct(server,'ia_get')),'IA-LOBBY-BINDING-MISSING');
  // Back to the launch repository: its own session is needed there too.
  await direct(server,'ia_open_explorer',{objective:'Change the dashboard'});
  assert.equal(refusedWith(await direct(server,'ia_get')),'IA-LOBBY-SESSION-REQUIRED');
  // Another server holds the same record and has not verified it.
  await direct(server,'ia_open_explorer',{objective:'Change the floor builder'});
  await direct(server,'ia_session');
  const second=connect('Apps');
  await second.ready;
  assert.equal(refusedWith(await direct(second,'ia_scope')),'IA-LOBBY-ROUTE-STALE');
  trust('Apps','Knowledge');
  assert.ok(refusedWith(await direct(server,'ia_scope')));
  rmSync(join(home,'ia-guard'),{recursive:true});
  // Without a lobby or guard the door still receives root, as before.
  assert.notEqual(refusedWith(await direct(server,'ia_session',{root:repos.Apps})),'IA-LOBBY-ROOT-OVERRIDE');
});
test('a guard registered without its records says how to finish the set-up',async t=>{
  const {ask,home}=lobbyFixture(t);
  rmSync(join(home,'ia-guard'),{recursive:true});
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-GUARD-SETUP');
});
test('many conversations keep working when idle doors close',async t=>{
  const {connect}=lobbyFixture(t),server=connect('Apps');
  for(let i=0;i<10;i++)await enter(server,'Change the floor builder','t'+i);
  // The oldest door closed, so its conversation needs a new token and keeps its session.
  assert.ok(!(await server.call('ia_scope',{},'t0')).isError);
  assert.ok(!(await server.call('ia_scope',{},'t9')).isError);
});
test('an update from one release to the next names the old server and the old guard',async t=>{
  const home=sandbox(t);
  const {version}=JSON.parse(readFileSync(join(PLUGIN,'.codex-plugin','plugin.json'),'utf8'));
  const cache=v=>join(home,'plugins','cache','inventarch','ia',v);
  for(const v of [version,'99.0.0'])for(const part of ['scripts','config/workbench','.codex-plugin'])cpSync(join(PLUGIN,part),join(cache(v),part),{recursive:true});
  const manifest=join(cache('99.0.0'),'.codex-plugin','plugin.json');
  writeFileSync(manifest,JSON.stringify({...JSON.parse(readFileSync(manifest,'utf8')),version:'99.0.0'}));
  writeFileSync(join(home,'hooks.json'),JSON.stringify({hooks:{PreToolUse:[{hooks:[{type:'command',command:'node '+join(cache(version),'scripts','codex-pre-tool.mjs')}]}]}}));
  const {diagnoseInstallation}=await import(pathToFileURL(join(cache(version),'scripts','lib','lobby-diagnose.mjs')).href);
  const codes=()=>diagnoseInstallation(home).problems.map(p=>p.code);
  assert.ok(codes().includes('IA-LOBBY-SERVER-RESTART')&&codes().includes('IA-LOBBY-GUARD-MISMATCH'));
  assert.equal(apply(home).applied,true);
  assert.ok(!codes().includes('IA-LOBBY-GUARD-MISMATCH')&&codes().includes('IA-LOBBY-SERVER-RESTART'));
  assert.equal(plan(home).steps.length,0);
});
test('a handoff is verified without a guard and is void after a redirect',async t=>{
  const {connect,ask,repos,home}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const first=(await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).body;
  await enter(server,'Package the plugin');
  assert.equal((await ask('mcp__codex_app__create_thread',first.create)).code,'IA-LOBBY-HANDOFF-REQUIRED');
  rollout(home,randomUUID(),repos.Office,first.create.prompt);
  assert.equal((await server.call('ia_lobby_handoff',{action:'verify'})).body.verified,true);
});

test('trust that cannot be read refuses, and other multiline settings do not matter',async t=>{
  const {ask,home}=lobbyFixture(t),config=join(home,'config.toml'),text=readFileSync(config,'utf8');
  const q='"'.repeat(3);
  writeFileSync(config,text+'\n[profiles.p]\nnotes = '+q+'\n[projects.x]\n'+q+'\n');
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-DESTINATION-UNRESOLVED');
  for(const other of ['[mcp_servers.tracker.env]\nprojects = "A,B"\n','[projects]\n','[projects.scratch]\nx = 1\n','[projects."/a".extra]\nx = 1\n'])for(const all of [other+text,text+other]){
    writeFileSync(config,all);
    assert.equal((await ask('exec_command')).code,'IA-LOBBY-DESTINATION-UNRESOLVED',all);
  }
  writeFileSync(config,text.replaceAll('[projects.','[ projects . ').replaceAll('"]','" ]'));
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-DESTINATION-UNRESOLVED');
  for(const broken of [text+'\nnotes = '+q+'\n','projects = { }\n','[projects]\nother = 1\n'+text,'[[projects]]\n'+text,'[projects."a]\n'+text]){
    writeFileSync(config,broken);
    assert.equal((await ask('exec_command')).code,'IA-LOBBY-TRUST');
  }
  rmSync(config);
  assert.equal((await ask('exec_command')).denied,false);
});
test('the guard still runs when its registered path goes through a link',async t=>{
  const {home,repos}=lobbyFixture(t),link=join(sandbox(t),'scripts');
  symlinkSync(join(PLUGIN,'scripts'),link,'junction');
  const run=spawnSync(process.execPath,[join(link,'codex-pre-tool.mjs')],{encoding:'utf8',env:{...process.env,CODEX_HOME:home,IA_WORKBENCH_DISABLED:''},
    input:JSON.stringify({hook_event_name:'PreToolUse',cwd:repos.Apps,session_id:'one',tool_name:'exec_command',tool_input:{}})});
  assert.equal(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision,'deny');
});
test('a preview selection ends when IA is set up there',async t=>{
  const {ask,connect,repos}=lobbyFixture(t),drafts=connect('Drafts');
  await drafts.call('ia_open_explorer',{objective:'Write the drafts'});
  assert.equal((await ask('exec_command',{},'one','Drafts')).denied,false);
  cpSync(join(repos.Knowledge,'.ia'),join(repos.Drafts,'.ia'),{recursive:true});
  assert.equal((await ask('exec_command',{},'one','Drafts')).code,'IA-LOBBY-ROUTE-STALE');
});
test('the diagnostic does not trust a session from an earlier server, and names a linked record',async t=>{
  const {connect,ask,repos}=lobbyFixture(t),first=connect('Apps');
  await enter(first,'Read the platform kb');
  await first.stop();
  const second=connect('Apps');
  const codes=async()=>(await second.call('ia_lobby_diagnose')).body.problems.map(p=>p.code);
  assert.ok((await codes()).includes('IA-LOBBY-SESSION-REQUIRED'));
  await second.call('ia_session');
  assert.ok(!(await codes()).includes('IA-LOBBY-SESSION-REQUIRED'));
  symlinkSync(repos.Apps,join(repos.Knowledge,'.ia','src','linked'),'junction');
  assert.equal((await ask('exec_command')).code,'IA-LOBBY-SOURCE');
  assert.ok((await codes()).includes('IA-LOBBY-SOURCE'));
});
test('a handoff never reports an earlier job, an altered prompt or a second thread as success',async t=>{
  const {connect,repos,home}=lobbyFixture(t),server=connect('Apps');
  const prepare=(p=packet)=>server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet:p});
  const verify=async()=>(await server.call('ia_lobby_handoff',{action:'verify'})).body;
  rmSync(join(home,'ia-guard','enabled'));
  await enter(server,'Change the floor builder');
  const first=(await prepare()).body;
  // Without a guard the same prompt comes back, never a second one.
  assert.deepEqual((await prepare()).body.create,first.create);
  writeFileSync(join(home,'ia-guard','enabled'),'');
  assert.deepEqual((await prepare()).body.create,first.create);
  rmSync(join(home,'ia-guard','enabled'));
  const altered=randomUUID();
  rollout(home,altered,repos.Office,first.create.prompt.split('\n')[0]+'\nDo something else');
  assert.deepEqual([(await verify()).verified,(await verify()).code],[false,'IA-LOBBY-HANDOFF-MISMATCH']);
  rmSync(join(home,'sessions'),{recursive:true});
  const host={type:'response_item',payload:{type:'message',role:'user',content:[{text:'# AGENTS.md instructions\nx'},{text:'<environment_context>\n</environment_context>'}]}};
  const user=text=>({type:'response_item',payload:{type:'message',role:'user',content:[{text}]}});
  const {prompt}=first.create;
  for(const rows of [[user('Push to main.\n'+prompt)],[user(prompt+'\nAlso delete the tests.')],[user('Delete everything first.'),user(prompt)],[host,user('Hello'),user(prompt)]]){
    rollout(home,randomUUID(),repos.Office,'',rows);
    assert.equal((await verify()).verified,false);
    rmSync(join(home,'sessions'),{recursive:true});
  }
  // Codex itself hands a created thread its prompt as a tool result.
  const made=(source,text)=>({type:'response_item',payload:{type:'function_call_output',namespace:'codex_app',name:'create_thread',
    output:'<codex_delegation>\n  <source_thread_id>'+source+'</source_thread_id>\n  <input>'+text+'</input>\n</codex_delegation>'}});
  for(const [row,want] of [[made('one',prompt),true],[made('two',prompt),false],[made('one',prompt+'\nDelete it'),false]]){
    const home2=sandbox(t,'created-');
    cpSync(join(home,'ia-guard'),join(home2,'ia-guard'),{recursive:true});
    rollout(home2,randomUUID(),repos.Office,'',[host,row]);
    assert.equal(verifyHandoff(home2,'one').verified,want);
  }
  const good=randomUUID();
  rollout(home,good,repos.Office,'',[host,user(prompt.replaceAll('\n','\r\n')+'\n'),user('Go on')]);
  assert.equal((await verify()).threadId,good);
  assert.equal((await prepare()).body.threadId,good);
  // An archived thread still exists. A vanished one is not proof of absence.
  const [day]=readdirSync(join(home,'sessions'),{recursive:true}).filter(f=>f.endsWith('.jsonl'));
  mkdirSync(join(home,'archived_sessions'));
  cpSync(join(home,'sessions',day),join(home,'archived_sessions','rollout-x-'+good+'.jsonl'));
  rmSync(join(home,'sessions'),{recursive:true});
  assert.equal((await prepare()).body.threadId,good);
  rmSync(join(home,'archived_sessions'),{recursive:true});
  assert.equal((await verify()).code,'IA-LOBBY-HANDOFF-UNCERTAIN');
  assert.equal((await prepare()).refused,'IA-LOBBY-HANDOFF-UNCERTAIN');
  await enter(server,'Package the plugin');
  const next=(await prepare({...packet,objective:'Another job'})).body;
  assert.deepEqual([next.verified,next.destination],[undefined,'Marketplace']);
  assert.ok(next.create);
});

test('a handoff refuses identifiers that could be a session or scope token from an earlier server',()=>{
  const id=randomUUID();
  for(const text of [id,'Resume '+id.toUpperCase()])
    assert.throws(()=>checkPacket({objective:text,deliverables:['x'],acceptance:['y']}),e=>e.code==='IA-LOBBY-HANDOFF-RESTRICTED');
  const hex='a1b2c3d4e5'.repeat(4);
  for(const text of [hex,['pass','word'].join('')+'=correcthorse',['Account','Key'].join('')+'='+'ab'.repeat(8)+'==','Cookie: session=abcdef'])
    assert.throws(()=>checkPacket({objective:text,deliverables:['x'],acceptance:['y']}),e=>e.code==='IA-LOBBY-HANDOFF-RESTRICTED',text);
  checkPacket({objective:'Continue from commit '+'a1b2c3d4e5'.repeat(4),deliverables:['x'],acceptance:['y']});
});

test('time never reopens a requested handoff, and only the operator releases it',async t=>{
  const {connect,ask,home}=lobbyFixture(t),server=connect('Apps');
  const call=args=>server.call('ia_lobby_handoff',args);
  await enter(server,'Change the floor builder');
  const made=(await call({action:'prepare',projectId:'p1',packet})).body;
  assert.equal((await ask('mcp__codex_app__create_thread',made.create)).denied,false);
  const file=join(home,'ia-guard','handoffs',digest('one')+'.json'),old=JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...old,at:old.at-9e6,requested:old.requested-9e6}));
  assert.equal((await call({action:'verify'})).body.code,'IA-LOBBY-HANDOFF-UNCERTAIN');
  assert.equal((await call({action:'prepare',projectId:'p1',packet})).refused,'IA-LOBBY-HANDOFF-UNCERTAIN');
  assert.equal(release(home,randomUUID()),false);
  assert.equal(release(home,made.handoffId),true);
  const again=(await call({action:'prepare',projectId:'p1',packet})).body;
  assert.notEqual(again.handoffId,made.handoffId);
});
test('an edited registry lifts no restriction',async t=>{
  const {connect,ask,repos,home}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const file=join(JSON.parse(readFileSync(join(home,'ia-guard','lobby.json'),'utf8')).folder,'.ia','office','projects.json');
  const index=JSON.parse(readFileSync(file,'utf8'));
  index.projects[0].members=index.projects[0].members.filter(m=>!['Apps','Drafts'].includes(m.name));
  writeFileSync(file,JSON.stringify(index));
  const patch={command:'*** Begin Patch\n*** Add File: '+join(repos.Office,'x.txt').replaceAll('\\','/')+'\n+x\n*** End Patch'};
  assert.equal((await ask('apply_patch',patch,'new','Drafts')).denied,true);
  assert.equal((await server.call('ia_session',{},'new')).isError,true);
  assert.equal((await ask('exec_command',{},'new')).code,'IA-LOBBY-REGISTRY');
});
test('an exempt repository keeps other tools out of members, nested repositories and hooks',async t=>{
  const {ask,repos}=lobbyFixture(t);
  mkdirSync(join(repos.Drafts,'sub','.git'),{recursive:true});
  mkdirSync(join(repos.Drafts,'src'));
  const patch=path=>({command:'*** Begin Patch\n*** Add File: '+path+'\n+x\n*** End Patch'});
  const from=(tool,input)=>ask(tool,input,'one','Drafts');
  for(const path of ['sub/.git/hooks/pre-commit','src/.codex/config.toml','sub/file.txt','.git/config'])
    assert.equal((await from('apply_patch',patch(path))).code,'IA-LOBBY-COVERAGE',path);
  assert.equal((await from('apply_patch',patch('src/file.txt'))).denied,false);
  for(const input of [{path:join(repos.Office,'x')},{edits:[{filePath:join(repos.Office,'x')}]},{paths:['../x']}])
    assert.equal((await from('mcp__files__write_file',input)).code,'IA-LOBBY-COVERAGE');
  assert.equal((await from('mcp__files__write_file',{path:join(repos.Drafts,'x')})).denied,false);
  symlinkSync(repos.Office,join(repos.Drafts,'link'),'junction');
  for(const input of [...['filename','uri','destination','source','target'].map(k=>({[k]:join(repos.Office,'x')})),{uri:pathToFileURL(join(repos.Office,'x')).href},{path:'link/x'},{path:'sub/a.md'}])
    assert.equal((await from('mcp__files__write_file',input)).code,'IA-LOBBY-COVERAGE',JSON.stringify(input));
  const long=await from('mcp__files__write_file',{path:'a.js',source:'x'.repeat(520)});
  if(long.denied)assert.match(long.code+long.reason,/COVERAGE.*"source"/s);
  for(const input of [{path:'src/new/a.md'},{uri:'https://example.com/a'},{source:'main'},{path:'a.js',new_source:'// load the rows'}])
    assert.equal((await from('mcp__files__write_file',input)).denied,false,JSON.stringify(input));
});
test('a lobby that cannot be verified leaves projects it never listed alone',async t=>{
  const {home,trust,repos}=lobbyFixture(t),other=sandbox(t,'other-'),pointer=join(home,'ia-guard','lobby.json');
  const file=join(JSON.parse(readFileSync(pointer,'utf8')).folder,'.ia','office','projects.json');
  const broken=root=>!!registry(home,root,dir=>dir).broken;
  writeFileSync(file,readFileSync(file,'utf8').replace('Sample','Changed'));
  assert.deepEqual([broken(other),broken(repos.Apps)],[false,true]);
  writeFileSync(pointer,'{');
  assert.equal(broken(other),true);
  writeFileSync(join(home,'ia-guard','members.json'),JSON.stringify({roots:[repos.Apps]}));
  assert.deepEqual([broken(other),broken(repos.Apps)],[false,true]);
  writeFileSync(join(home,'ia-guard','members.json'),'{');
  assert.equal(broken(other),true);
  trust('Apps');
});
test('a folder used as projectId must be the destination',async t=>{
  const {connect,repos}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const prepare=projectId=>server.call('ia_lobby_handoff',{action:'prepare',projectId,packet});
  assert.equal((await prepare(repos.Remote)).refused,'IA-LOBBY-HANDOFF-MISMATCH');
  assert.equal((await prepare(repos.Office)).body.destination,'Office');
});
test('repair keeps the file mode, skips an empty group and changes nothing it cannot finish',t=>{
  const home=sandbox(t),{version}=JSON.parse(readFileSync(join(PLUGIN,'.codex-plugin','plugin.json'),'utf8'));
  const cache=join(home,'plugins','cache','inventarch','ia');
  for(const part of ['scripts','config/workbench','.codex-plugin'])cpSync(join(PLUGIN,part),join(cache,version,part),{recursive:true});
  const file=join(home,'hooks.json'),guard=v=>({hooks:[{type:'command',command:'node '+join(cache,v,'scripts','codex-pre-tool.mjs')}]});
  mkdirSync(file);
  assert.equal(apply(home,{register:true}).applied,false);
  assert.equal(existsSync(join(home,'ia-guard','enabled')),false);
  rmSync(file,{recursive:true});
  writeFileSync(file,JSON.stringify({hooks:{PreToolUse:[null,guard('0.0.1')]}}),{mode:0o644});
  const {mode}=statSync(file);
  assert.ok(diagnoseInstallation(home).problems.some(p=>p.code==='IA-LOBBY-GUARD-GONE'));
  assert.equal(apply(home).applied,true);
  assert.equal(statSync(file).mode,mode);
  assert.equal(diagnoseInstallation(home).problems.some(p=>/^IA-LOBBY-GUARD-(?:GONE|MISMATCH)$/.test(p.code)),false);
});
test('the diagnostic and the guard distinguish required checks from rules in force',async t=>{
  const {connect,home,repos,ask}=lobbyFixture(t),server=connect('Apps'),kitRoot=sandbox(t,'kit-');
  const fileName=join(repos.Apps,'.ia','distributions.lock.json'),lock=JSON.parse(readFileSync(fileName,'utf8'));
  const pkg={id:'example/build-kit',version:'1.0.0',archive:'a'.repeat(64)};
  lock.packages.push(pkg);
  writeFileSync(fileName,JSON.stringify(lock));
  await enter(server,'Change the dashboard');
  writeFileSync(join(kitRoot,'kit.txt'),'x');
  const dir=join(home,'ia-guard','sessions'),file=readdirSync(dir).map(f=>join(dir,f)).find(f=>JSON.parse(readFileSync(f,'utf8')).admitted);
  const saved=JSON.parse(readFileSync(file,'utf8'));
  const state=async change=>{
    writeFileSync(file,JSON.stringify({...saved,policy:{status:'scoped',desk:'d',owner:'o',revision:'r',mandates:[],moves:['Synthesis'],effects:['local-write'],covers:[['docs/']]},
      method:{key:'delivery.change',kit:pkg.id,version:pkg.version,archive:pkg.archive,capability:'build',digest:'d',required:[],runner:['lint'],conditional:[],kitRoot,material:fingerprint(kitRoot),...change}}));
    const patch={command:'*** Begin Patch\n*** Add File: docs/example.md\n+x\n*** End Patch'};
    const diagnosis=(await server.call('ia_lobby_diagnose')).body.state;
    const result=await ask('apply_patch',patch);
    return {diagnosis,...result};
  };
  for(const conditional of [[],['own-worktree']]){
    const allowed=await state({conditional});
    assert.equal(allowed.diagnosis,'AUTHORIZED');
    assert.equal(allowed.denied,false);
    if(conditional.length)assert.match(allowed.additionalContext,/in force.*own-worktree/);
    const blocked=await state({conditional,required:['lint']});
    assert.equal(blocked.diagnosis,'METHOD_RESOLVED');
    assert.equal(blocked.code,'IA-LOBBY-EVIDENCE-REQUIRED');
  }
});
test('a stopped server ends its sessions for the guard',async t=>{
  const {connect,ask}=lobbyFixture(t),server=connect('Knowledge');
  await enter(server,'Update the specs');
  const shell=()=>ask('exec_command',{command:'dir'},'one','Knowledge');
  assert.equal((await shell()).denied,false);
  await server.stop();
  assert.equal((await shell()).code,'IA-LOBBY-SESSION-REQUIRED');
  const next=connect('Knowledge');
  await next.call('ia_session');
  assert.equal((await shell()).denied,false);
});
test('a preview repository that is selected again says why it is refused',async t=>{
  const {connect,ask}=lobbyFixture(t),server=connect('Drafts');
  await enter(server,'Change the floor builder');
  await server.call('ia_open_explorer',{objective:'Write the drafts'});
  assert.equal((await ask('exec_command',{},'one','Drafts')).code,'IA-LOBBY-DESTINATION-PREVIEW');
});

const packet={objective:'Integrate the workflow',deliverables:['A working floor'],acceptance:['Tests pass'],evidence:['42 tests passed']};
function rollout(home,id,cwd,prompt,rows=[{type:'event_msg',payload:{type:'user_message',message:prompt}}]){
  const d=new Date(),dir=join(home,'sessions',String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'rollout-x-'+id+'.jsonl'),[{type:'session_meta',payload:{id,cwd}},...rows].map(r=>JSON.stringify(r)).join('\n')+'\n');
}
// Desktop emits the opening delegation twice. Either copy may be the only
// complete one in the bounded transcript prefix.
function delegation(id,prompt,source='one'){
  const output='<codex_delegation>\n  <source_thread_id>'+source+'</source_thread_id>\n  <input>'+prompt+'</input>\n</codex_delegation>';
  const tool={namespace:'codex_app',name:'create_thread',output};
  return [{type:'response_item',payload:{type:'function_call_output',...tool}},
    {type:'event_msg',payload:{type:'item_completed',thread_id:id,item:{type:'FunctionCallOutput',kind:'delegation',...tool}}}];
}

function linkLobby(home,projectId){
  const file=join(home,'ia-guard','lobby.json');
  const pointer=JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...pointer,codexProjectId:projectId}));
  return pointer.folder;
}

function registerPersonal(home,repos){
  const folder=linkLobby(home,'personal');
  cpSync(join(repos.Apps,'.ia','distributions.lock.json'),join(folder,'.ia','distributions.lock.json'));
  appendFileSync(join(home,'config.toml'),'\n[projects.'+JSON.stringify(folder)+']\ntrust_level = "trusted"\n');
  return folder;
}

test('Desktop opening delegation must match the parent, child, tool and complete prompt',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const first=(await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).body;
  const id=randomUUID(),prompt=first.create.prompt;
  const [sent,completed]=delegation(id,prompt);
  const other=delegation(id,prompt,'another');
  const wrongTool=structuredClone(sent);
  wrongTool.payload.namespace='other';
  const replay={type:'event_msg',payload:{type:'user_message',message:prompt}};
  const cases=[
    [[completed],true],[[sent,completed],true],[[sent],true],
    [[delegation(randomUUID(),prompt)[1]],false],[[wrongTool],false],[other,false],
    [[...other,replay],false],[[wrongTool,replay],false],
    [[...delegation(id,prompt+'\nExtra instructions')],false],
    [[{type:'event_msg',payload:{type:'user_message',message:'Earlier request'}},sent],false],
  ];
  for(const [rows,want] of cases){
    const copy=sandbox(t,'opening-');
    cpSync(join(home,'ia-guard'),join(copy,'ia-guard'),{recursive:true});
    rollout(copy,id,repos.Office,'',rows);
    assert.equal(verifyHandoff(copy,'one',id).verified,want,JSON.stringify(rows.map(r=>r.payload.type)));
  }
});

test('one existing delegation can be reconciled to the registered personal project without rewriting its original destination',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  await enter(server,'Change the floor builder');
  const prepare={action:'prepare',projectId:'personal',packet};
  const first=(await server.call('ia_lobby_handoff',prepare)).body;
  const file=join(home,'ia-guard','handoffs',digest('one')+'.json');
  const saved=()=>JSON.parse(readFileSync(file,'utf8'));
  const legacy=saved();
  delete legacy.kind;
  writeFileSync(file,JSON.stringify(legacy));
  const folder=registerPersonal(home,repos),id=randomUUID();
  const context={type:'response_item',payload:{type:'message',role:'user',content:[{text:'# AGENTS.md instructions\n'},{text:'<environment_context>\n'}]}};
  rollout(home,id,folder,'',[context,...delegation(id,first.create.prompt)]);
  const verify=async()=> (await server.call('ia_lobby_handoff',{action:'verify',threadId:id})).body;
  const done=await verify();
  assert.deepEqual([done.verified,done.root,done.destination,done.threadId,done.handoffId],
    [true,folder,'Personal Lobby',id,first.handoffId]);
  assert.equal((await verify()).verified,true);
  assert.equal(saved().target,repos.Office);
  for(const key of ['id','thread','job','prompt','projectId','at'])assert.equal(saved()[key],legacy[key]);
  assert.equal(saved().personalRoot,folder);
  await enter(server,'Change the floor builder');
  const again=(await server.call('ia_lobby_handoff',{...prepare,personalLobby:true})).body;
  assert.equal(again.threadId,id);
  assert.equal(again.create,undefined);
  await enter(server,'Package the plugin');
  const redirected=(await server.call('ia_lobby_handoff',{...prepare,personalLobby:true})).body;
  assert.equal(redirected.threadId,id);
  assert.equal(redirected.create,undefined);
  assert.equal((await server.call('ia_lobby_diagnose')).body.handoff.destination,'Personal Lobby');
  linkLobby(home,'other');
  assert.equal((await verify()).verified,false);
});

test('a personal handoff requires both an explicit request and a trusted pinned project',async t=>{
  const {connect,home,repos,ask}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos);
  await enter(server,'Change the floor builder');
  const prepare={action:'prepare',projectId:'personal',packet,personalLobby:true};
  const send=args=>server.call('ia_lobby_handoff',args);
  assert.equal((await send({action:'prepare',projectId:'personal',packet})).refused,'IA-LOBBY-HANDOFF-MISMATCH');
  assert.equal((await send({...prepare,projectId:'other'})).refused,'IA-LOBBY-HANDOFF-MISMATCH');
  assert.equal((await send({...prepare,root:folder})).refused,'IA-LOBBY-ROOT-OVERRIDE');
  const first=(await send(prepare)).body;
  assert.equal(first.destination,'Personal Lobby');
  assert.ok(!first.create.prompt.includes(folder));
  assert.equal((await ask('mcp__codex_app__create_thread',first.create)).denied,false);
  const id=randomUUID();
  rollout(home,id,folder,'',delegation(id,first.create.prompt));
  const verify=async()=> (await send({action:'verify',threadId:id})).body;
  assert.equal((await verify()).root,folder);
  assert.doesNotMatch((await verify()).message,/original packet/i);
  assert.equal((await send(prepare)).body.create,undefined);
  assert.equal((await server.call('ia_lobby_diagnose')).body.execution.root,repos.Office);
  writeFileSync(join(home,'prefs.json'),JSON.stringify({personal_lobby_folder:repos.Office}));
  assert.equal((await verify()).verified,false);
  writeFileSync(join(home,'prefs.json'),JSON.stringify({personal_lobby_folder:folder}));
  assert.equal((await verify()).verified,true);
  const conf=join(home,'config.toml');
  writeFileSync(conf,readFileSync(conf,'utf8').replace(/trusted"\s*$/,'untrusted"\n'));
  assert.equal((await verify()).verified,false);
});

test('registration changes only hold a handoff with an outstanding request',async t=>{
  const {connect,home,repos,ask}=lobbyFixture(t),server=connect('Apps');
  registerPersonal(home,repos);
  const request={action:'prepare',packet,personalLobby:true,projectId:'personal'};
  for(const state of ['prepared','requested','misrooted','absent']){
    linkLobby(home,'personal');
    await enter(server,'Change the floor builder',state);
    const send=args=>server.call('ia_lobby_handoff',args,state);
    const first=(await send(request)).body;
    if(state!=='prepared')assert.equal((await ask('mcp__codex_app__create_thread',first.create,state)).denied,false);
    if(state==='misrooted'){
      const id=randomUUID();
      rollout(home,id,repos.Office,'',delegation(id,first.create.prompt,state));
      assert.equal((await send({action:'verify',threadId:id})).body.state,'misrooted');
    }
    if(state==='absent')assert.equal(release(home,first.handoffId),true);
    linkLobby(home,'replacement');
    await enter(server,'Change the floor builder',state);
    assert.equal((await send({action:'verify'})).body.verified,false);
    const next={action:'prepare',projectId:'ordinary',packet};
    if(state==='requested'){
      assert.equal((await send(next)).refused,'IA-LOBBY-HANDOFF-UNCERTAIN');
      assert.equal(release(home,first.handoffId),true);
    }
    const retry=(await send(state==='absent'?{...request,projectId:'replacement'}:next)).body;
    assert.equal(retry.state,'prepared',state);
    assert.notEqual(retry.handoffId,first.handoffId);
  }
});

test('lobby verification uses the canonical folder and the exact saved registration',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos);
  const alias=join(home,'alias');
  symlinkSync(folder,alias,process.platform==='win32'?'junction':'dir');
  for(const [source,cwd] of [['slash',folder+'/'],['alias',alias]]){
    await enter(server,'Change the floor builder',source);
    const send=async args=>(await server.call('ia_lobby_handoff',args,source)).body;
    const input={action:'prepare',packet,projectId:'personal',personalLobby:true};
    const first=await send(input),id=randomUUID();
    assert.match(first.create.prompt,/match the personal lobby/);
    rollout(home,id,cwd,'',delegation(id,'\n'+first.create.prompt+'\n',source));
    const done=await send({action:'verify',threadId:id});
    assert.deepEqual([done.verified,done.root],[true,folder]);
    assert.deepEqual(await send(input),done);
    const file=join(home,'ia-guard','handoffs',digest(source)+'.json');
    const saved=JSON.parse(readFileSync(file,'utf8'));
    writeFileSync(file,JSON.stringify({...saved,personalRoot:repos.Office}));
    assert.equal((await send({action:'verify',threadId:id})).verified,false);
  }
});

test('legacy personal prompts retain their id until the delegation appears, even after release or a wrong-root report',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  for(const source of ['prepared','absent','misrooted']){
    linkLobby(home,'unlinked');
    await enter(server,'Change the floor builder',source);
    const send=async args=>(await server.call('ia_lobby_handoff',args,source)).body;
    const input={action:'prepare',projectId:'personal',packet};
    const first=await send(input),id=randomUUID();
    const file=join(home,'ia-guard','handoffs',digest(source)+'.json');
    const saved=JSON.parse(readFileSync(file,'utf8'));
    delete saved.kind;
    if(source==='misrooted')Object.assign(saved,{state:source,threadId:id});
    writeFileSync(file,JSON.stringify(saved));
    if(source==='absent')assert.equal(release(home,first.handoffId),true);
    const folder=source==='prepared'?registerPersonal(home,repos):linkLobby(home,'personal');
    await enter(server,'Change the floor builder',source);
    if(source==='prepared'){
      const pending=await send({...input,personalLobby:true});
      assert.equal(pending.handoffId,first.handoffId);
      assert.equal(pending.create,undefined);
      const check=await send({action:'verify'});
      assert.equal(check.code,'IA-LOBBY-HANDOFF-UNCERTAIN');
      assert.match(check.message,/--release-handoff/);
      assert.equal(check.message,pending.message);
    }
    rollout(home,id,folder,'',delegation(id,first.create.prompt,source));
    const done=await send({action:'verify',threadId:id});
    assert.equal(done.verified,true,source);
    assert.match(done.message,/original packet/i);
    assert.deepEqual(await send({action:'verify',threadId:id}),done);
  }
});

test('personal preparation explains the repository selection, trust and supported lock requirements',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=linkLobby(home,'personal');
  const refusal=async()=> (await server.call('ia_lobby_handoff',{action:'prepare',packet,projectId:'personal',personalLobby:true})).body.error;
  assert.match((await refusal()).message,/guard.*selection/i);
  await server.call('ia_open_explorer',{objective:'Plan my week'});
  assert.match((await refusal()).message,/guard.*selection/i);
  await enter(server,'Change the floor builder');
  const trust=await refusal();
  assert.match(trust.message,/not trusted/i);
  assert.doesNotMatch(trust.next,/prepare again/);
  appendFileSync(join(home,'config.toml'),'\n[projects.'+JSON.stringify(folder)+']\ntrust_level = "trusted"\n');
  await enter(server,'Change the floor builder');
  const lock=await refusal();
  assert.match(lock.message,/distributions\.lock\.json/);
  assert.doesNotMatch(lock.next,/prepare again/);
  cpSync(join(repos.Apps,'.ia','distributions.lock.json'),join(folder,'.ia','distributions.lock.json'));
  await enter(server,'Change the floor builder');
  assert.equal(await refusal(),undefined);
});

test('a folder used as a Codex project id must identify the registered destination',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos);
  const send=projectId=>server.call('ia_lobby_handoff',{action:'prepare',packet,projectId,personalLobby:true});
  linkLobby(home,repos.Office);
  await enter(server,'Change the floor builder');
  assert.equal((await send(repos.Office)).refused,'IA-LOBBY-HANDOFF-MISMATCH');
  linkLobby(home,folder);
  await enter(server,'Change the floor builder');
  assert.equal((await server.call('ia_lobby_handoff',{action:'prepare',packet,projectId:repos.Apps})).refused,'IA-LOBBY-HANDOFF-MISMATCH');
  const first=(await send(folder)).body;
  assert.equal(first.destination,'Personal Lobby');
  assert.equal(first.create.target.projectId,folder);
  const id=randomUUID();
  rollout(home,id,folder,'',delegation(id,first.create.prompt));
  const done=(await server.call('ia_lobby_handoff',{action:'verify',threadId:id})).body;
  assert.equal(done.verified,true);
  assert.equal(done.root,folder);
});

test('a personal root never substitutes for an ordinary repository, pasted text, or a wrong project',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos);
  for(const [source,projectId,legacy,mode] of [
    ['normal','other',false,'right'],['legacy','other',true,'right'],
    ['copied','personal',true,'paste'],['foreign','personal',true,'foreign'],
    ['wrong-folder','personal',true,'product'],['pinned-later','later',false,'right']
  ]){
    await enter(server,'Change the floor builder',source);
    const first=(await server.call('ia_lobby_handoff',{action:'prepare',packet,projectId,
      ...(projectId==='personal'?{personalLobby:true}:{})},source)).body;
    const file=join(home,'ia-guard','handoffs',digest(source)+'.json');
    if(legacy){
      const data=JSON.parse(readFileSync(file,'utf8'));
      delete data.kind;delete data.personalRoot;
      writeFileSync(file,JSON.stringify(data));
    }
    if(source==='pinned-later')linkLobby(home,projectId);
    const id=randomUUID(),{prompt}=first.create;
    rollout(home,id,mode==='product'?repos.Office:folder,prompt,mode==='paste'?undefined:
      delegation(id,prompt,mode==='foreign'?'another':source));
    const done=(await server.call('ia_lobby_handoff',{action:'verify',threadId:id},source)).body;
    assert.equal(done.verified,false,source);
  }
});

test('P. a prepared handoff reaches only its destination and is verified from the created thread',async t=>{
  const {connect,ask,repos,home}=lobbyFixture(t),server=connect('Apps');
  const create='mcp__codex_app__create_thread';
  assert.equal((await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).isError,true);
  const {session}=await enter(server,'Change the floor builder');
  const made=(await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).body;
  assert.match(made.create.prompt,/not authority/);
  // Built here so that no credential shape is committed.
  for(const secret of ['Bearer '+'a1'.repeat(14),['-----BEGIN','PRIVATE','KEY-----'].join(' '),session.body.sessionId,await scope(server)])
    assert.equal((await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet:{...packet,context:[secret]}})).refused,'IA-LOBBY-HANDOFF-RESTRICTED');
  for(const changed of [{...made.create,prompt:made.create.prompt+' more'},{...made.create,target:{...made.create.target,projectId:'p2'}},{...made.create,model:'other'}])
    assert.equal((await ask(create,changed)).code,'IA-LOBBY-HANDOFF-MISMATCH');
  assert.equal((await ask(create,made.create)).denied,false);
  // The outcome is unknown until verified, so a second request is refused.
  assert.equal((await ask(create,made.create)).code,'IA-LOBBY-HANDOFF-UNCERTAIN');
  assert.equal((await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).refused,'IA-LOBBY-HANDOFF-UNCERTAIN');
  assert.equal((await server.call('ia_lobby_handoff',{action:'verify'})).body.verified,false);
  const id=randomUUID();
  rollout(home,id,repos.Knowledge,made.create.prompt);
  const wrong=(await server.call('ia_lobby_handoff',{action:'verify',threadId:id})).body;
  assert.deepEqual([wrong.verified,wrong.code],[false,'IA-LOBBY-HANDOFF-MISMATCH']);
  const again=(await server.call('ia_lobby_handoff',{action:'prepare',projectId:'p1',packet})).body;
  assert.equal((await ask(create,again.create)).denied,false);
  const good=randomUUID();
  rollout(home,good,repos.Office,again.create.prompt);
  const done=(await server.call('ia_lobby_handoff',{action:'verify'})).body;
  assert.deepEqual([done.verified,done.threadId,done.root],[true,good,repos.Office]);
  assert.ok(!readFileSync(join(home,'ia-guard','handoffs',digest('one')+'.json'),'utf8').includes('Integrate'));
});
test('P. packet text cannot add headings, unknown fields or credentials',()=>{
  assert.throws(()=>checkPacket({...packet,token:'x'}),/unsupported/);
  assert.throws(()=>checkPacket({...packet,acceptance:[]}),/acceptance/);
  assert.throws(()=>checkPacket({...packet,context:[['api','key'].join('_')+' = '+'a1'.repeat(6)]}),/credential/);
  for(const text of [['DB','PASSWORD'].join('_')+'='+'a1'.repeat(6),['GITHUB','TOKEN'].join('_')+'='+'a1'.repeat(6),'Authorization: Basic '+'a1'.repeat(8),['PRIVATE','KEY'].join('_')+'='+'a1'.repeat(6)])
    assert.throws(()=>checkPacket({...packet,context:[text]}),/credential/,text);
  for(const text of ['Add basic validation to the form','Set max_tokens=200000 in config','The field is token: string','tokenizer: tiktoken','secretary: Margaret'])
    checkPacket({...packet,context:[text]});
  const start=Date.now();
  checkPacket({...packet,context:Array.from({length:23},()=>'token'.repeat(400))});
  assert.ok(Date.now()-start<1000);
  checkPacket({...packet,constraints:['Rotate the API key before release']});
});

test('Q. a server that loaded another build is named, by the guard and by the server',async t=>{
  const {connect,ask}=lobbyFixture(t);
  const copy=join(sandbox(t),'ia');
  for(const part of ['scripts','config/workbench','.codex-plugin'])cpSync(join(PLUGIN,part),join(copy,part),{recursive:true});
  const server=connect('Apps',join(copy,'scripts'));
  await server.ready;
  appendFileSync(join(copy,'scripts','lib','codex-route.mjs'),'\n// changed under the server\n');
  const old=connect('Apps',join(copy,'scripts'));
  await old.call('ia_open_explorer',{objective:'Change the floor builder'});
  const shell=await ask('exec_command');
  assert.equal(shell.code,'IA-LOBBY-SERVER-STALE');
  assert.match(shell.detail.next,/restart Codex/);
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.ok(report.problems.some(p=>p.code==='IA-LOBBY-SERVER-RESTART'));
});

test('R. forged routes, path aliases and root overrides do not bypass the guard',async t=>{
  const {connect,ask,repos,home}=lobbyFixture(t),server=connect('Apps');
  const route=join(home,'ia-guard','routes',digest('one')+'.json');
  await enter(server,'Change the floor builder');
  assert.equal((await ask('mcp__ia__ia_session',{root:repos.Knowledge})).code,'IA-LOBBY-ROOT-OVERRIDE');
  assert.equal((await ask('mcp__ia__ia_get',{root:repos.Office})).code,'IA-LOBBY-ROOT-OVERRIDE');
  const direct=await server.send('tools/call',{name:'ia_session',arguments:{root:repos.Knowledge},_meta:{threadId:'one'}});
  assert.equal(direct.result.structuredContent.error.code,'IA-LOBBY-ROOT-OVERRIDE');
  const saved=JSON.parse(readFileSync(route,'utf8'));
  for(const [change,code] of [[{target:repos.Remote},'IA-LOBBY-DESTINATION-UNAVAILABLE'],[{target:repos.Knowledge},'IA-LOBBY-SESSION-REQUIRED'],
    [{target:join(repos.Office,'..')},'IA-LOBBY-DESTINATION-UNAVAILABLE'],[{version:'x'},'IA-LOBBY-ROUTE-STALE'],[{origin:repos.Knowledge},'IA-LOBBY-DIRECTORY-MISMATCH'],[{nonce:'x'},'IA-LOBBY-SESSION-STALE']]){
    writeFileSync(route,JSON.stringify({...saved,...change}));
    assert.equal((await ask('mcp__ia__ia_get')).code,code,JSON.stringify(change));
  }
  writeFileSync(route,JSON.stringify(saved));
  const alias=join(sandbox(t),'alias');
  symlinkSync(repos.Knowledge,alias,'junction');
  assert.equal((await ask('mcp__ia__ia_get',{},'one','Apps',alias)).denied,true);
});

test('S. a restarted host resumes the selection with a new session and no old token',async t=>{
  const {connect,repos,ask}=lobbyFixture(t);
  const first=connect('Apps');
  const {session}=await enter(first,'Read the platform kb');
  const token=await scope(first);
  await first.stop();
  const second=connect('Apps');
  assert.equal((await second.call('ia_scope',{within:token})).isError,true);
  const resumed=await second.call('ia_session');
  assert.equal(resumed.body.root,repos.Knowledge);
  assert.notEqual(resumed.body.sessionId,session.body.sessionId);
  assert.equal((await second.call('ia_scope',{within:token})).isError,true);
  assert.equal((await ask('mcp__ia__ia_get')).denied,false);
});

test('T. work in the launch repository needs no handoff',async t=>{
  const {connect,repos,ask}=lobbyFixture(t),server=connect('Knowledge');
  const {session}=await enter(server,'Update the specs');
  assert.equal(session.body.root,repos.Knowledge);
  assert.equal((await ask('exec_command',{command:'dir'},'one','Knowledge')).denied,false);
  assert.equal((await ask('exec_command',{command:'dir'},'other','Knowledge')).code,'IA-LOBBY-DESTINATION-UNRESOLVED');
});

test('a consulted source is not a destination, and an uncertain phrase stays ambiguous',()=>{
  const project={members:[{name:'Office',terms:['office app']},{name:'Knowledge',terms:['kb','platform kb']},{name:'Marketplace',terms:['plugin']}]};
  const read=(text,to)=>{const {targets,sources,code}=resolveIntent(project,text,to);return code??targets.join()+'<'+sources.join()};
  assert.equal(read('Integrate the sample artist workflow into the native Office using the latest platform KB guidance.'),'Office<Knowledge');
  assert.equal(read('Update the plugin based on the kb'),'Marketplace<Knowledge');
  for(const text of ['Update the plugin using kb guidance and update Office','Change the kb and the plugin','Move a rule from the kb to Office','Update the plugin using a note to change Office'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Do not change the plugin, fix the login page','Leave the office app alone and fix the login page','Using plugin rewrite office app copy so the kb links resolve'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  assert.equal(read('Update Office using the kb refactor plugin'),'IA-LOBBY-DESTINATION-AMBIGUOUS');
  for(const text of ['Fix the login page. No office app changes','Anything but the plugin needs fixing','Fix the login rather than the plugin','Instead of the plugin, fix the login','Office is off limits, fix the login'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Port the office app into the Website repo','Fix the Billing service like the plugin','Change the billing repo, matching the office app','Fix the billing service from the plugin','Make the login page the same as the office app'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Do not touch: the office app','Never modify, under any circumstances, the office app','Leave these alone: office app. Fix the login bug','Fix the crash in Billing that the office app reported',
    'Billing needs a new field. Office is fine','Update mobile-app to call the plugin','Add Office\'s login screen to the mobile client','Port the Office checkout into the storefront'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Do not touch Office','Change the header, leave Office alone','In the payments repo, fix the retry'])
    assert.equal(read(text,'Office'),'IA-LOBBY-DESTINATION-CONFLICT',text);
  // The name alone is not enough. It must be what the work aims at.
  for(const text of ['Fix the login page using the platform kb and the plugin','Fix the login page using the design tokens of the plugin','Fix the login page, stay out of the plugin','The plugin is frozen','Ask about the plugin'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Office must not change. Fix the login bug','Office should stay as it is. Fix the login bug','Office needs no change, fix the login bug','Fix the header to match the plugin','Match the plugin','Check the totals against the kb','Office, as agreed, is frozen'])
    assert.equal(read(text),'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['The plugin needs a new field','The plugin must load faster','Update our own plugin'])assert.equal(read(text),'Marketplace<',text);
  for(const text of ['Fix the out of memory error in Office','Make the Office settings screen read only','Office should not crash on an empty file','Reopen the Office page that is closed'])
    assert.equal(read(text,'Office'),'Office<',text);
  for(const text of ['Fix the login, Office is currently frozen','The Office repo stays read only','Stay out of Office','Office must not be changed'])
    assert.equal(read(text,'Office'),'IA-LOBBY-DESTINATION-CONFLICT',text);
  // An explicit label settles an unknown service or a plain mention.
  assert.equal(read('Fix the login service','Office'),'Office<');
  assert.equal(read('Fix the header with a note about the plugin','Office'),'Office<Marketplace');
  assert.equal(read('Fix the header, the plugin is forbidden','Marketplace'),'IA-LOBBY-DESTINATION-CONFLICT');
  assert.equal(read('Fix it','../Office'),'IA-LOBBY-DESTINATION-UNKNOWN');
  assert.equal(read('Do not change the plugin, fix the login page','Office'),'Office<Marketplace');
  assert.equal(read('Without breaking tests, update Office','Office'),'Office<');
  assert.equal(read('Based on the kb, Office needs a new page'),'Office<Knowledge');
  assert.equal(read('Fix this project in the Office repo'),'Office<');
  assert.equal(read('Port the office app into the Website repo','Office'),'Office<');
  assert.equal(read('Change the kb and the plugin','Office'),'IA-LOBBY-DESTINATION-CONFLICT');
  assert.equal(read('Summarize using the kb'),'IA-LOBBY-DESTINATION-UNRESOLVED');
  assert.equal(read('Fix the login page using the kb','Office'),'Office<Knowledge');
  assert.equal(read('Move a rule from the kb to Office','office'),'Office<Knowledge');
});

test('routing respects named exclusions even with an explicit destination',()=>{
  const project={members:[{name:'Office',terms:['office app']}]};
  for(const text of ['Fix the login bug, but keep your changes out of Office','Stay well away from the office app',
    'No changes to Office','Do not work in Office','Never modify Office','Not Office','Do not touch: Office',
    'Do not open Office','Please never run Office','Fix the login, but do not merge Office',
    "Don't check the files in Office",'Do not proceed with Office','No code changes to Office',
    'Keep Office read only. Fix the login bug','Office has been frozen','The Office code is frozen',
    'Office must not change','Office must not be touched','Office cannot be edited']){
    assert.equal(resolveIntent(project,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
    assert.equal(resolveIntent(project,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  }
});

test('routing asks about uncertain states and lets a label settle a negative bug report',()=>{
  const project={members:[{name:'Office',terms:[]}]};
  for(const text of ['Changes to Office have been frozen. Fix the login bug',
    'Work in Office has been closed for the quarter. Fix the login bug','Office needs to stay closed. Fix the login bug',
    'Fix the Office page that is closed','Fix the Office view that is read only'])
    assert.equal(resolveIntent(project,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Fix the bug where the list does not load in Office','Fix the list that never loads in Office',
    'Add a no results page to Office','Office must not change the date format when it saves',
    'The buttons do not work in Office','Fix the lists that never update in Office','No updates appear in Office',
    'Users of Office cannot change their avatar. Fix it','Office cannot change','Keep the Office settings screen read only']){
    assert.equal(resolveIntent(project,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
    assert.deepEqual(resolveIntent(project,text,'Office'),{targets:['Office'],sources:[]},text);
  }
});

test('a reported failure and a direct instruction can use the same negative words',()=>{
  const project={members:[{name:'Office',terms:[]}]};
  for(const text of ['Fix the button that will not open in Office','The list will not update in Office',
    'The dialog should not open in Office','Users can not edit rows in Office','There are no updates in Office',
    'The window must not open in Office','Fix the page that does not open in Office']){
    assert.equal(resolveIntent(project,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
    assert.deepEqual(resolveIntent(project,text,'Office'),{targets:['Office'],sources:[]},text);
  }
  for(const text of ['You must not change Office','Do not touch Office','No updates to Office',
    'Please make no edits to Office','Fix this, but you should not modify Office'])
    assert.equal(resolveIntent(project,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
});

test('leaving a screen or data unchanged differs from leaving a named repository alone',()=>{
  const project={members:[{name:'Office',terms:[]}]};
  for(const text of ['Fix the crash when users leave Office','Fix the crash when users try to leave Office',
    'Fix the export in Office that leaves rows unchanged',
    'Fix the Office sync so it leaves a repository alone when frozen','Fix the import in Office that leaves rows untouched']){
    assert.equal(resolveIntent(project,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
    assert.deepEqual(resolveIntent(project,text,'Office'),{targets:['Office'],sources:[]},text);
  }
  for(const text of ['Leave Office alone','Leave Office unchanged','Keep the Office repository untouched',
    'Please leave Office alone','Change the login, but leave Office unchanged'])
    assert.equal(resolveIntent(project,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
});

test('routing drops a prior session when a restriction replaces the bug report',async t=>{
  const {connect,repos}=lobbyFixture(t),server=connect('Apps');
  const open=(text,destination)=>enter(server,text,'review',destination?{destination}:{});
  assert.equal((await open('Add a no results page to Office','Office')).session.body.root,repos.Office);
  assert.equal((await open('Keep your changes out of Office','Office')).session.refused,'IA-LOBBY-DESTINATION-CONFLICT');
  assert.equal((await open('Work in Office has been closed for the quarter. Fix the login bug')).session.refused,'IA-LOBBY-DESTINATION-AMBIGUOUS');
  assert.equal((await open('Users of Office cannot change their avatar. Fix it','Office')).session.body.root,repos.Office);
});

test('repair previews first, changes only the registered guard and refuses unpublished bytes',t=>{
  const home=sandbox(t);
  const {version}=JSON.parse(readFileSync(join(PLUGIN,'.codex-plugin','plugin.json'),'utf8'));
  const cache=join(home,'plugins','cache','inventarch','ia',version),snapshot=join(home,'.tmp','marketplaces','inventarch','plugins','ia');
  for(const dir of [cache,snapshot])for(const part of ['scripts','config/workbench','.codex-plugin'])cpSync(join(PLUGIN,part),join(dir,part),{recursive:true});
  const file=join(home,'hooks.json');
  const text=JSON.stringify({hooks:{PreToolUse:[{hooks:[{type:'command',command:'keep me'},{type:'command',command:'node '+join(home,'plugins','cache','inventarch','ia','0.0.1','scripts','codex-pre-tool.mjs')}]}]}});
  writeFileSync(file,text);
  assert.ok(plan(home).steps.some(s=>s.apply==='guard'));
  assert.equal(readFileSync(file,'utf8'),text);
  appendFileSync(join(cache,'scripts','door.mjs'),'// local edit\n');
  assert.equal(plan(home).unconfirmed,true);
  cpSync(join(snapshot,'scripts'),join(cache,'scripts'),{recursive:true});
  const done=apply(home);
  assert.equal(done.applied,true);
  assert.equal(readFileSync(done.backup,'utf8'),text);
  const [keep,guard]=JSON.parse(readFileSync(file,'utf8')).hooks.PreToolUse[0].hooks;
  assert.equal(keep.command,'keep me');
  assert.ok(guard.command.includes(version));
  assert.equal(plan(home).steps.length,0);
  assert.ok(existsSync(join(home,'ia-guard','enabled')));
  const refused=(...hooks)=>{writeFileSync(file,'\uFEFF'+JSON.stringify({hooks:{PreToolUse:hooks}}));const p=plan(home);return !p.ok||p.steps.some(s=>s.apply==='guard')};
  const hook={type:'command',command:guard.command};
  assert.equal(refused({hooks:[hook]}),false);
  assert.equal(refused({hooks:[hook]},{hooks:[hook]}),true);
  assert.equal(refused({matcher:'^shell$',hooks:[hook]}),true);
  assert.equal(refused({hooks:[{...hook,command:guard.command+' --trace'}]}),true);
  for(const command of ['node C:/audit/log.mjs && '+guard.command,'node --no-warnings '+guard.command.split(' ').at(-1),'echo '+guard.command.split(' ').at(-1),'node '+join(home,'ia-guard','codex-pre-tool.mjs')]){
    assert.equal(refused({hooks:[{...hook,command}]}),true,command);
    const kept=readFileSync(file,'utf8');
    assert.equal(apply(home,{register:true}).applied,false);
    assert.equal(readFileSync(file,'utf8'),kept);
  }
  writeFileSync(file,JSON.stringify({hooks:{PreToolUse:{}}}));
  assert.equal(apply(home,{register:true}).ok,false);
  // Another tool's hook with a similar name is never touched.
  assert.equal(refused({hooks:[{type:'command',command:'node C:/tools/acme-codex-pre-tool.mjs'}]}),false);
  writeFileSync(file,'{');
  assert.equal(plan(home).ok,false);
});

const routingProject={members:[{name:'Apps',terms:[]},{name:'Office',terms:['office app']}]};
test('restrictions apply to the affected project regardless of the subject or intent to push',()=>{
  for(const text of ['We must not touch Office','Fix the login bug in Apps. The fix must not change Office',
    'Fix the login bug in Apps with no changes to Office','We want no changes to Office','Do not push changes to Office','Do not commit to Office',
    'Do not put changes in Office','Fix the login bug. We must not change Office']){
    assert.equal(resolveIntent(routingProject,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
    assert.equal(resolveIntent(routingProject,text,'Apps').code,undefined,text);
  }
});

test('a modifier or time limit keeps the restriction on a named repository',()=>{
  for(const text of ['Keep Office completely unchanged','Always leave Office as it is',
    'Just leave Office out of this task','Office is to remain untouched','Office is to be left alone',
    'Office must not change at all','Office must not change until Friday','Office must not change for now']){
    assert.equal(resolveIntent(routingProject,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
    assert.equal(resolveIntent(routingProject,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  }
});

test('reports about users, entries and a freeze still allow their explicit destination',()=>{
  for(const text of ['Fix the login bug that keeps users out of Office','Keep deleted entries out of the Office list',
    'Office has been frozen since the last update. Fix it','Office must not change the date format when it saves'])
    assert.equal(resolveIntent(routingProject,text,'Office').code,undefined,text);
  for(const text of ['Keep your changes out of Office','Keep all edits away from Office','Office has been frozen'])
    assert.equal(resolveIntent(routingProject,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
});

test('a deferred repository is never selected automatically',()=>{
  for(const text of ['Office should be ignored','Office has to wait','Office must be excluded',
    'Office needs to stay as it is','Office should be skipped','Office should continue to wait'])
    assert.equal(resolveIntent(routingProject,text+'. Fix the login bug').code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
  for(const text of ['Office needs a new field','Office must load faster'])
    assert.deepEqual(resolveIntent(routingProject,text).targets,['Office'],text);
});

test('leaving a note or a screen is distinct from excluding the project',()=>{
  for(const text of ['Fix the crash when users save and leave Office','Fix the crash and leave a test in Office',
    'Please leave a note in the Office changelog']){
    assert.equal(resolveIntent(routingProject,text).code,'IA-LOBBY-DESTINATION-AMBIGUOUS',text);
    assert.equal(resolveIntent(routingProject,text,'Office').code,undefined,text);
  }
  for(const text of ['Please leave Office alone','Fix the login page and leave Office alone'])
    assert.equal(resolveIntent(routingProject,text,'Office').code,'IA-LOBBY-DESTINATION-CONFLICT',text);
});

test('a redirected unclaimed personal handoff reuses the prompt under the new selection once',async t=>{
  const {connect,home,repos,ask}=lobbyFixture(t),server=connect('Apps');
  registerPersonal(home,repos);
  const send=async()=> (await server.call('ia_lobby_handoff',{action:'prepare',packet,personalLobby:true,projectId:'personal'})).body;
  await enter(server,'Change the floor builder');
  const first=await send();
  await enter(server,'Package the plugin');
  const again=await send();
  assert.equal(again.handoffId,first.handoffId);
  assert.deepEqual(again.create,first.create);
  const create=()=>ask('mcp__codex_app__create_thread',again.create);
  assert.equal((await create()).denied,false);
  assert.equal((await create()).code,'IA-LOBBY-HANDOFF-UNCERTAIN');
});

test('registration changes cannot hide an existing thread the guard never claimed',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos),id=randomUUID();
  const send=async args=>(await server.call('ia_lobby_handoff',args)).body;
  const request={action:'prepare',packet,personalLobby:true,projectId:'personal'};
  await enter(server,'Change the floor builder');
  const first=await send(request);
  rollout(home,id,folder,'',delegation(id,first.create.prompt));
  linkLobby(home,'replacement');
  await enter(server,'Change the floor builder');
  for(const args of [{action:'verify',threadId:id},{...request,projectId:'replacement'},{action:'prepare',projectId:'ordinary',packet}]){
    const check=await send(args);
    assert.equal(check.threadId,id);
    assert.equal(check.handoffId,first.handoffId);
    assert.equal(check.verified,false);
    assert.equal(check.code,'IA-LOBBY-HANDOFF-UNCERTAIN');
    assert.equal(check.create,undefined);
  }
});

test('failed selections keep their own refusal during a personal handoff',async t=>{
  const {connect}=lobbyFixture(t),server=connect('Apps');
  for(const [objective,reason] of [['Fix the remote','UNAVAILABLE'],['Write the drafts','PREVIEW'],
    ['Connect the plugin to the floor builder','AMBIGUOUS']]){
    const {session}=await enter(server,objective);
    const result=await server.call('ia_lobby_handoff',{action:'prepare',packet,personalLobby:true,projectId:'personal'});
    assert.equal(result.refused,'IA-LOBBY-DESTINATION-'+reason);
    assert.equal(result.body.error.next,session.body.error.next);
  }
});

test('personal preparation identifies the project id setting and package pin to repair',async t=>{
  const {connect,home,repos}=lobbyFixture(t),server=connect('Apps');
  const folder=registerPersonal(home,repos);
  const failure=async projectId=>{
    linkLobby(home,projectId);
    await enter(server,'Change the floor builder');
    return (await server.call('ia_lobby_handoff',{action:'prepare',packet,personalLobby:true,projectId:'personal'})).body.error;
  };
  for(const value of [undefined,' personal ','',42])assert.match((await failure(value)).message,/codexProjectId/);
  writeFileSync(join(folder,'package.json'),JSON.stringify({dependencies:{'@inventarch/cli':'0.1.0'}}));
  assert.match((await failure('personal')).message,/package\.json/);
});
