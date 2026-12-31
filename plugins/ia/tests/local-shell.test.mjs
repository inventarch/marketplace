import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {refusal,readAdvice,localShell} from '../scripts/lib/codex-policy.mjs';
import {current} from '../scripts/lib/codex-enrollment.mjs';
import {boundary} from '../scripts/lib/workbench-source.mjs';
import {guard} from '../scripts/codex-pre-tool.mjs';
import {lobbyFixture} from './helpers/lobby.mjs';

test('a trusted local shell keeps host approval and receives directions for bound record searches',async t=>{
  const {connect,repos,home}=lobbyFixture(t),server=connect('Apps');
  const cwd=repos.Apps;
  const event={hook_event_name:'PreToolUse',session_id:'one',cwd,tool_name:'exec_command'};
  const run=async(cmd,extra={})=>(await guard({...event,tool_input:{cmd,...extra}},home))?.hookSpecificOutput;
  const enter=async objective=>{
    await server.call('ia_open_explorer',{objective});
    assert.ok((await server.call('ia_session')).body.sessionId);
  };
  await enter('Apps');
  const normal=await run('rg release src');
  assert.equal(normal.permissionDecision,undefined);
  assert.doesNotMatch(normal.additionalContext,/ia_kb_search/);
  assert.equal((await run('dir',{workdir:repos.Office})).permissionDecision,'deny');
  mkdirSync(join(cwd,'nested','.git'),{recursive:true});
  assert.equal((await run('dir',{workdir:'nested'})).permissionDecision,'deny');
  const report=(await server.call('ia_lobby_diagnose')).body;
  assert.equal(report.authorization.localShell,'host');
  assert.deepEqual(report.authorization.moves,['Observation']);
  writeFileSync(join(cwd,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{
    'knowledge.find':{kit:'example/knowledge-kit',capability:'find'}
  }}));
  assert.equal((await run('pwd')).permissionDecision,'deny','stale session');
  await enter('Apps');
  const hint=await run('rg private-query .ia/src');
  assert.equal(hint.permissionDecision,undefined);
  assert.match(hint.additionalContext,/knowledge.find.*ia_kb_search/);
  assert.doesNotMatch(hint.additionalContext,/private-query/);
  assert.doesNotMatch((await run('npm test')).additionalContext,/ia_kb_search/);
  assert.match(readAdvice({tool_name:'Read'},cwd),/knowledge.find/);
  const restricted={status:'scoped',workspaceOnly:true,moves:['Observation'],effects:['read']};
  assert.match(refusal(event,{root:cwd},{policy:restricted}),/OPERATION-UNSUPPORTED/);
  const desk={...restricted,hostShell:true,owner:'owner',workspaceOnly:false};
  for(const stage of [undefined,{actor:'owner',status:'accept'},{actor:'owner',status:'start'}]){
    assert.equal(refusal(event,{root:cwd},{policy:{...desk,stage}}),undefined);
  }
  for(const stage of [{actor:'other',status:'start'},{actor:'owner',status:'ready'}]){
    assert.match(refusal(event,{root:cwd},{policy:{...desk,stage}}),/ASSIGNMENT/);
  }
  for(const extra of [{peer:true},{crossed:true}]){
    assert.match(refusal(event,{root:cwd},{policy:desk,...extra}),/OPERATION-UNSUPPORTED/);
  }
  assert.match(refusal({...event,tool_name:'another_tool'},{root:cwd},
    {policy:{...restricted,hostShell:true}}),/OPERATION-UNSUPPORTED/);
  await enter('Office');
  assert.equal((await run('rg x')).permissionDecision,'deny');
  await enter('Apps');
  const denied=await run('rg x');
  assert.equal(denied.permissionDecision,'deny','a redirect ends host delegation');
  assert.match(denied.permissionDecisionReason,/knowledge.find.*ia_kb_search/);
});

test('taking and releasing a local seat updates only shell limits, including across refresh',async t=>{
  const {connect,repos,ask,home}=lobbyFixture(t);
  // No knowledge.structure binding. Discovery must preserve the restriction
  // without accepting the desk for IA work.
  const desks=[{id:'project',label:'Project records',owner:'apps',method:'apps-inspect'},
    {id:'restricted',label:'Restricted records',owner:'observer',method:'observer-inspect'}];
  writeFileSync(join(repos.Apps,'.ia','src','desks.json'),JSON.stringify({standing:'declaration-only',workspace:'apps',desks}));
  const {call}=connect('Apps');
  const open=async objective=>{
    const out=await call('ia_open_explorer',{objective,destination:'Apps'});
    assert.ok(out.body?.activeWorkspace,JSON.stringify(out.body?.error??out.body?.message??out.refused));
    return out.body.activeWorkspace;
  };
  let ws=await open('Apps Project records');
  assert.ok((await call('ia_session')).body.sessionId);
  const shell=()=>ask('exec_command',{cmd:'rg private-query'});
  const report=async()=>(await call('ia_lobby_diagnose')).body.authorization;
  let expected=ws.context.activity.version;
  const seat=async(action,id)=>{
    const reply=await call('ia_explorer_assign',{workspaceId:ws.workspaceId,pinnedRevision:ws.revision,
      action,expected,...(id?{deskId:'desk/apps/'+id}:{})});
    assert.ok(reply.body?.activity,reply.gate?.reason||reply.refused);
    assert.equal(reply.body.privateDesk?.source,'default');
    assert.equal(reply.body.privateDesk.shellRestrictions.length,id==='restricted'||
      ws.context.activity.position.focus.pendingDesk==='desk/apps/restricted'?1:0);
    expected=reply.body.activity.version;
  };
  const initial=await report();
  assert.equal(initial.localShell,'host');
  assert.equal(initial.desk,null);
  assert.deepEqual(initial.moves,[]);
  await seat('take','project');
  assert.equal((await shell()).denied,false);
  assert.equal((await ask('exec_command',{workdir:repos.Office})).denied,true);
  await seat('take','restricted');
  assert.match((await shell()).reason,/MANDATE-REFUSES.*observer-only/);
  const changed=await report();
  assert.equal(changed.localShell,'restricted');
  assert.equal(changed.desk,initial.desk);
  assert.deepEqual(changed.moves,initial.moves);
  assert.deepEqual(changed.shellRestrictions,['workspace-system/definition/mandate/observer-only']);
  const stale=await call('ia_explorer_assign',{workspaceId:ws.workspaceId,pinnedRevision:ws.revision,
    action:'release',expected:ws.context.activity.version});
  assert.ok(stale.isError);
  assert.match((await shell()).reason,/MANDATE-REFUSES.*observer-only/);
  const afterExpiry=current(home,'one',boundary(repos.Apps,repos.Apps),Date.now()+31*60*1000);
  assert.ok(afterExpiry);
  assert.equal(localShell(afterExpiry),true,'expired seats leave the underlying policy in effect');
  ws=await open('Apps Project records');
  expected=ws.context.activity.version;
  assert.ok((await call('ia_session')).body.sessionId);
  assert.match((await shell()).reason,/MANDATE-REFUSES.*observer-only/);
  await seat('release');
  assert.equal((await shell()).denied,false);
  ws=await open('Apps Restricted records');
  expected=ws.context.activity.version;
  assert.ok((await call('ia_session')).body.sessionId);
  await seat('take','project');
  assert.match((await shell()).reason,/MANDATE-REFUSES.*observer-only/,'a seat cannot lift focus limits');
  ws=await open('Apps');
  expected=ws.context.activity.version;
  assert.ok((await call('ia_session')).body.sessionId);
  assert.equal((await shell()).denied,false,'a seat without objective focus still inherits the shell');
  assert.equal((await ask('mcp__ia__ia_records')).code,'IA-LOBBY-DESK-UNRESOLVED');
  await seat('take','restricted');
  assert.match((await shell()).reason,/MANDATE-REFUSES.*observer-only/);
  await seat('release');
  assert.equal((await shell()).denied,false,'idle declared desks do not restrict the host');
  assert.deepEqual((await report()).moves,[]);
  await open('Apps desk/apps/project and desk/apps/restricted');
  assert.ok((await call('ia_session')).body.sessionId);
  assert.equal((await shell()).code,'IA-LOBBY-DESK-UNRESOLVED','an ambiguous task is not idle');
});
