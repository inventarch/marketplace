import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {guard} from '../scripts/codex-pre-tool.mjs';
import {upstream} from '../scripts/workbench-server.mjs';
import {temporaryDoor,temporaryEvidence} from '../scripts/lib/temporary-door.mjs';
import {enrollment,current} from '../scripts/lib/codex-enrollment.mjs';
import {fingerprint} from '../scripts/lib/codex-policy.mjs';
import {recoveryRead} from '../scripts/lib/codex-recovery.mjs';
import {digest} from '../scripts/lib/workbench-source.mjs';
import {intents} from '../scripts/lib/personal-lobby.mjs';
import {route} from '../scripts/lib/workbench-position.mjs';
import {sandbox} from './helpers/fixtures.mjs';

const server=version=>[
  "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
  "const {id,method}=JSON.parse(line);if(!id)return;",
  "const result=method==='initialize'?{serverInfo:{name:'ia-mcp-door',version:"+JSON.stringify(version)+"}}:{root:process.argv.at(-1)};",
  "console.log(JSON.stringify({id,result}));});"
].join('\n');

function stage(t){
  const home=sandbox(t),root=sandbox(t),kind='installed',version='3.13.0';
  const selection={root,kind,version};
  const folder=join(home,'ia-guard','temporary',digest(JSON.stringify([root,kind,version])));
  const pkg=join(folder,'node_modules','@inventarch','mcp-door');
  const entry=join(pkg,'dist','main.js');
  mkdirSync(join(pkg,'dist'),{recursive:true});
  writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'@inventarch/mcp-door',version}));
  writeFileSync(entry,server(version));
  const pin={...selection,material:fingerprint(folder),issued:Date.now(),expires:Date.now()+60000};
  writeFileSync(folder+'.json',JSON.stringify(pin));
  const stand=join(home,'npx.cjs');
  writeFileSync(stand,'process.exit(1)');
  const previous=process.env.IA_CORE_NPX_CLI;
  process.env.IA_CORE_NPX_CLI=stand;
  t.after(()=>{if(previous===undefined)delete process.env.IA_CORE_NPX_CLI;else process.env.IA_CORE_NPX_CLI=previous});
  return {home,selection,entry,pin,folder,stand};
}

test('missing registry release uses only an exact, verified temporary door and checks it again',async t=>{
  const {home,selection,entry,pin}=stage(t);
  assert.equal(temporaryDoor(home,{...selection,root:home}),undefined);
  assert.equal(temporaryDoor(home,{...selection,version:'3.13.1'}),undefined);
  assert.throws(()=>temporaryDoor(home,selection,pin.expires),/expired/);
  const door=upstream(selection,home);
  t.after(()=>door.stop());
  assert.deepEqual(await door.invoke('ia_scope',{}),{root:selection.root});
  writeFileSync(entry,'changed');
  await assert.rejects(door.invoke('ia_scope',{}),/verification/);
});
test('temporary enrollment expires with its registration and never survives material changes',async t=>{
  const {home,selection,entry,pin}=stage(t);
  const {root}=selection;
  mkdirSync(join(root,'.ia','src'),{recursive:true});
  writeFileSync(join(home,'ia-guard','enabled'),'');
  const observe=enrollment(home);
  observe('t',selection,'ia_open_explorer',{structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'workspace'}}}});
  observe('t',selection,'ia_session',{[temporaryEvidence]:pin,structuredContent:{workspace:'workspace',sessionId:'session',root}});
  assert.ok(current(home,'t',selection));
  assert.equal(current(home,'t',selection,pin.expires),false);
  writeFileSync(entry,'changed');
  assert.equal(current(home,'t',selection),false);
});

test('a mismatched primary handshake cannot trigger fallback',async t=>{
  const {home,selection,stand}=stage(t);
  writeFileSync(stand,server('3.14.0'));
  const door=upstream(selection,home);
  await assert.rejects(door.invoke('ia_scope',{}),/Cannot verify/);
});
test('missing release without a reviewed cohort refuses native work',async t=>{
  const {home,selection}=stage(t);
  const door=upstream({...selection,version:'3.13.1'},home);
  await assert.rejects(door.invoke('ia_scope',{}),/3\.13\.1/);
});

test('generic release and review language does not choose a publishing desk or stage',()=>{
  const d={word:'desk',title:'Hold it for release',id:'desk/publication/release'};
  const data={extra:new Map([[d.id,d]]),edges:[],items:[]};
  const snapshot={items:[{id:'task-21',title:'Prepare a release',floor:'release',stages:[{id:'review',desk:'Publish',status:'ready'}]}]};
  assert.equal(route(data,'Review GitHub PR release diagnostics',null,snapshot).desk,undefined);
  assert.equal(route(data,'Hold it for release',null,snapshot).deskId,d.id);
  assert.equal(route(data,'task-21 review',null,snapshot).stage,'review');
});
test('a longer alias covers only its own occurrence, including when the shorter name is explicit',()=>{
  const project={members:[{name:'Studio',terms:[]},{name:'Game',terms:['Studio Game']}]};
  assert.deepEqual(intents(project,'Studio Game'),['Game']);
  assert.deepEqual(intents(project,'Studio Game and Studio').sort(),['Game','Studio']);
});

test('unavailable adapter leaves origin-bound PR reads and repair reachable without a session',async t=>{
  const home=sandbox(t),cwd=sandbox(t);
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  mkdirSync(join(cwd,'.ia','src'),{recursive:true});
  mkdirSync(join(cwd,'.git'));
  writeFileSync(join(cwd,'.git','config'),'[remote "origin"]\n url = https://github.com/example/game.git\n');
  writeFileSync(join(cwd,'.ia','distributions.lock.json'),JSON.stringify({packages:[base]}));
  writeFileSync(join(home,'config.toml'),'[projects.'+JSON.stringify(cwd)+']\ntrust_level="trusted"\n');
  const github='mcp__codex_apps__github_';
  const args={repository_full_name:'example/game',pr_number:3};
  const event={hook_event_name:'PreToolUse',cwd,session_id:'new',tool_name:github+'get_pr_info',tool_input:args};
  const blocked=async(tool_name,tool_input=args)=>(await guard({...event,tool_name,tool_input},home))?.hookSpecificOutput?.permissionDecision==='deny';
  assert.equal(await blocked(event.tool_name),false);
  assert.equal(await blocked(github+'search_prs',{repository_full_name:'example/game',query:'repo:example/game is:pr'}),false);
  assert.equal(await blocked(github+'search_prs',{repository_full_name:'example/game',query:'repo:example/other'}),true);
  assert.equal(await blocked(event.tool_name,{...args,repository_full_name:'example/other'}),true);
  assert.equal(await blocked(event.tool_name,{...args,root:cwd}),true);
  for(const name of [github+'merge_pull_request',github+'fetch_pr_fake','exec_command','apply_patch','mcp__other__read','mcp__ia__ia_explorer_assign'])
    assert.equal(await blocked(name),true,name);
  assert.equal(recoveryRead(event,{root:cwd},{policy:{status:'scoped',moves:[],effects:[]}}),false);
  mkdirSync(join(home,'ia-guard','routes'),{recursive:true});
  writeFileSync(join(home,'ia-guard','routes',digest('new')+'.json'),'{');
  assert.equal(await blocked('mcp__ia__ia_open_explorer',{}),false);
  assert.equal(await blocked('mcp__ia__ia_explorer_overview',{}),false);
  assert.equal(await blocked('exec_command'),true);
});
