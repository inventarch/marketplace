import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {refusal,readAdvice,localShell,shellUnlimited} from '../scripts/lib/codex-policy.mjs';
import {current} from '../scripts/lib/codex-enrollment.mjs';
import {boundary} from '../scripts/lib/workbench-source.mjs';
import {lobbyFixture} from './helpers/lobby.mjs';

const desk={status:'scoped',desk:'desk/apps/engineering',owner:'owner',moves:['Observation','Synthesis','Execution'],
  effects:['read','local-write'],covers:[['src/']],commands:['pnpm test'],hostShell:true,shellRestrictions:[]};

test('a workspace without a desk has no shell, and a refused record search names the bound method',async t=>{
  const {connect,repos,ask}=lobbyFixture(t),{call}=connect('Apps');
  const enter=async()=>{
    await call('ia_open_explorer',{objective:'Apps'});
    assert.ok((await call('ia_session')).body.sessionId);
  };
  await enter();
  const plain=await ask('exec_command',{command:'rg private-query .ia/src'});
  assert.equal(plain.code,'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.doesNotMatch(plain.reason,/ia_kb_search/);
  const report=(await call('ia_lobby_diagnose')).body;
  assert.equal(report.authorization.localShell,'restricted');
  assert.deepEqual(report.authorization.moves,['Observation']);
  writeFileSync(join(repos.Apps,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{
    'knowledge.find':{kit:'example/knowledge-kit',capability:'find'}
  }}));
  await enter();
  const hint=await ask('exec_command',{command:'rg private-query .ia/src'});
  assert.equal(hint.denied,true);
  assert.match(hint.reason,/knowledge.find.*ia_kb_search/);
  assert.doesNotMatch(hint.reason,/private-query/);
  assert.doesNotMatch((await ask('exec_command',{command:'npm test'})).reason,/ia_kb_search/);
  assert.match(readAdvice({tool_name:'Read'},repos.Apps),/knowledge.find/);
});

test('mandates and seats only take declared commands away, and never open the host shell',t=>{
  const {repos}=lobbyFixture(t),root=repos.Apps;
  const why=(command,policy={},record={})=>refusal({tool_name:'exec_command',cwd:root,tool_input:{command}},{root},{policy:{...desk,...policy},...record});
  // Past the shell rule, the next requirement is the resolved method.
  assert.match(why('pnpm test'),/METHOD-REQUIRED/);
  for(const command of ['npm publish','git status; rm a','node x.mjs'])assert.match(why(command),/OPERATION-UNSUPPORTED/,command);
  const limited={shellRestrictions:['mandate/observer-only'],hostShell:false};
  assert.match(why('pnpm test',limited),/MANDATE-REFUSES.*observer-only/);
  assert.match(why('pnpm test',{seat:limited}),/MANDATE-REFUSES.*observer-only/);
  assert.match(why('pnpm test',{seat:{hostShell:false}}),/DESK-UNRESOLVED/);
  assert.match(why('git status',limited),/METHOD-REQUIRED/,'a verified read needs Observation only');
  // An open seat adds nothing to a desk that has no such command.
  assert.match(why('pnpm test',{commands:[],seat:{hostShell:true,shellRestrictions:[]}}),/OPERATION-UNSUPPORTED/);

  assert.equal(localShell({policy:desk}),'verified');
  for(const record of [{policy:{...desk,workspaceOnly:true}},{policy:{...desk,status:'unresolved',shellOnly:true}},
    {policy:desk,peer:true},{policy:desk,crossed:true},{policy:{...desk,stage:{actor:'other',status:'start'}}}])
    assert.equal(localShell(record),'restricted');
  assert.equal(localShell({languageOnly:true}),'host');
  assert.equal(shellUnlimited(desk),true);
  assert.equal(shellUnlimited({...desk,seat:limited}),false);
});

test('taking and releasing a local seat updates only its limits, including across refresh',async t=>{
  const {connect,repos,ask,home}=lobbyFixture(t);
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
  const report=async()=>(await call('ia_lobby_diagnose')).body.authorization;
  const only=['workspace-system/definition/mandate/observer-only'];
  let expected=ws.context.activity.version;
  const seat=async(action,id)=>{
    const reply=await call('ia_explorer_assign',{workspaceId:ws.workspaceId,pinnedRevision:ws.revision,
      action,expected,...(id?{deskId:'desk/apps/'+id}:{})});
    assert.ok(reply.body?.activity,reply.gate?.reason||reply.refused);
    assert.equal(reply.body.privateDesk?.source,'default');
    expected=reply.body.activity.version;
    return reply.body.privateDesk.shellRestrictions;
  };
  const initial=await report();
  assert.equal(initial.localShell,'restricted');
  assert.equal(initial.desk,null);
  assert.deepEqual(initial.moves,[]);
  assert.deepEqual(await seat('take','project'),[]);
  assert.equal((await ask('exec_command',{command:'rg x'})).denied,true,'a seat never opens the shell');
  assert.deepEqual(await seat('take','restricted'),only);
  const changed=await report();
  assert.equal(changed.desk,initial.desk);
  assert.deepEqual(changed.moves,initial.moves);
  assert.deepEqual(changed.shellRestrictions,only);
  const stale=await call('ia_explorer_assign',{workspaceId:ws.workspaceId,pinnedRevision:ws.revision,
    action:'release',expected:ws.context.activity.version});
  assert.ok(stale.isError);
  assert.deepEqual((await report()).shellRestrictions,only);
  const afterExpiry=current(home,'one',boundary(repos.Apps,repos.Apps),Date.now()+31*60*1000);
  assert.ok(afterExpiry);
  assert.equal(shellUnlimited(afterExpiry.policy),true,'expired seats leave the underlying policy in effect');
  ws=await open('Apps Project records');
  expected=ws.context.activity.version;
  assert.ok((await call('ia_session')).body.sessionId);
  assert.deepEqual((await report()).shellRestrictions,only);
  assert.deepEqual(await seat('release'),[]);
  ws=await open('Apps Restricted records');
  expected=ws.context.activity.version;
  assert.ok((await call('ia_session')).body.sessionId);
  assert.deepEqual(await seat('take','project'),only,'a seat cannot lift focus limits');
});
