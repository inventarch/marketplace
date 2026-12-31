import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {sandboxGap} from '../scripts/lib/codex-sandbox.mjs';
import {authority,refusal} from '../scripts/lib/codex-policy.mjs';
import {enrollment} from '../scripts/lib/codex-enrollment.mjs';
import {boundary} from '../scripts/lib/workbench-source.mjs';
import {guard} from '../scripts/codex-pre-tool.mjs';
import {sandbox} from './helpers/fixtures.mjs';

const thread=()=>Date.now().toString(16).padStart(12,'0').replace(/^(.{8})/,'$1-')+'-7'+randomUUID().slice(15);
const at=(path,access)=>({path:{type:'path',path},access});
const special=(kind,access)=>({path:{type:'special',value:{kind}},access});
const glob=pattern=>({path:{type:'glob_pattern',pattern},access:'deny'});
function put(file,text=''){
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,text);
}
// The rows have the shape that Codex 0.180.0 records for a permission profile.
function fixture(t){
  const home=sandbox(t,'codex-'),user=sandbox(t,'user-'),root=sandbox(t,'repo-'),id=thread();
  for(const file of ['.ssh/id','.npmrc'])put(join(user,file));
  for(const file of ['.ia/src/desks.json','.git/config'])put(join(root,file));
  put(join(home,'auth.json'));
  put(join(home,'config.toml'),'model = "x"\n');
  const entries=[special('root','read'),special('slash_tmp','write'),special('tmpdir','write'),glob(join(root,'**','.env')),glob(join(root,'**','.env.local')),
    at(root,'write'),...['.ia','.codex','.claude','.agents'].map(name=>at(join(root,name),'read')),
    at(join(root,'.git'),'write'),at(join(root,'.git','hooks'),'read'),at(join(root,'.git','config'),'read'),
    at(join(user,'.ssh'),'deny'),at(join(user,'.npmrc'),'deny'),at(join(home,'auth.json'),'deny')];
  const context=(list=entries,more={})=>({approval_policy:'never',approvals_reviewer:'user',
    permission_profile:{type:'managed',file_system:{type:'restricted',entries:list,glob_scan_max_depth:4},network:'enabled'},...more});
  const save=(...rows)=>{
    const d=new Date();
    put(join(home,'sessions',String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'),'rollout-2026-01-01T00-00-00-'+id+'.jsonl'),
      [{type:'session_meta',payload:{id,session_id:id,source:'vscode'}},...rows].map((row,ordinal)=>JSON.stringify({ordinal,...row})).join('\n')+'\n');
  };
  const turn=payload=>({type:'turn_context',payload});
  const gap=(payload,event={},env={},where=root)=>{
    if(payload)save(turn(payload));
    return sandboxGap(home,{session_id:id,...event},where,{env,user});
  };
  return {home,user,root,id,entries,context,save,turn,gap};
}

test('a sandbox that keeps keys, rules and other folders out of reach has no gap',t=>{
  const {home,root,context,entries,gap,save,turn}=fixture(t);
  assert.equal(gap(context()),null);
  // Without any right to the Git folder a desk cannot commit, and that is fine.
  assert.equal(gap(context(entries.map(e=>e.path.path===join(root,'.git')?{...e,access:'read'}:e))),null);
  assert.equal(gap(context(entries,{approval_policy:'on-request'})),null);
  put(join(home,'config.toml'),'[shell_environment_policy]\nignore_default_excludes = false # drop them\n');
  assert.equal(gap(context(),{},{SERVICE_TOKEN:'x'}),null);
  // The newest row counts, also when it comes in the middle of a turn.
  const lifted={approval_policy:'never',permission_profile:{type:'disabled'}};
  save(turn(context()),{type:'event_msg',payload:{type:'thread_settings_applied',thread_settings:lifted}});
  assert.match(gap(),/full access/);
  save(turn(lifted),turn(context()));
  assert.equal(gap(),null);
});

test('each missing wall is named',t=>{
  const {home,user,root,entries,context,gap}=fixture(t),other=sandbox(t,'other-');
  const without=path=>entries.filter(e=>e.path.path!==path&&e.path.pattern!==path);
  const cases=[
    [context(entries,{permission_profile:{type:'disabled'}}),/full access/],
    [context(entries,{permission_profile:{type:'external',network:'enabled'}}),/full access/],
    [context(entries,{permission_profile:{type:'managed',file_system:{type:'unrestricted'}}}),/full access/],
    [context(entries,{permission_profile:undefined}),/full access/],
    [context(entries,{approval_policy:'on-request',approvals_reviewer:'auto_review'}),/without a person/],
    [context([...entries,special('root','write')]),/write outside/],
    [context([...entries,special('something_new','write')]),/write outside/],
    [context([...entries,at(other,'write')]),other],
    [context([...entries,at(dirname(root),'write')]),dirname(root)],
    [context([...entries,at(join(root,'x'),'owner')]),/cannot be read/],
    [context([...entries,null]),/cannot be read/],
    ...['.ia','.codex','.claude','.agents',join('.git','hooks'),join('.git','config')].map(name=>[context(without(join(root,name))),join(root,name)]),
    [context([...entries,at(join(root,'.ia','src'),'write')]),join(root,'.ia')],
    [context(without(join(root,'**','.env'))),/read \.env files/],
    [context(without(join(root,'**','.env.local'))),/read \.env\.local files/],
    [context([...without(join(root,'**','.env')),glob(join(root,'.env'))]),/read \.env files/],
    [context(without(join(user,'.ssh'))),join(user,'.ssh')],
    [context([...entries,at(join(user,'.ssh','id'),'read')]),join(user,'.ssh')],
    [context(without(join(home,'auth.json'))),join(home,'auth.json')],
  ];
  for(const [payload,want] of cases){
    const found=gap(payload);
    assert.ok(typeof want==='string'?found?.endsWith(' '+want):want.test(found),String(want)+': '+found);
  }
  assert.match(gap(context(),{},{SERVICE_API_KEY:'x'}),/SERVICE_API_KEY/);
  assert.doesNotMatch(gap(context(),{},{SERVICE_API_KEY:'secret-value'}),/secret-value/);
  assert.match(gap(context(),{agent_id:'a'}),/subagent/);
  assert.match(gap(context(),{session_id:thread()}),/not recorded/);
  assert.match(gap(context(),{session_id:'../x'}),/not recorded/);
  // A link may lead to the keys while the sandbox denies only the link.
  put(join(other,'token'));
  symlinkSync(other,join(user,'.aws'),'junction');
  assert.ok(gap(context([...entries,at(join(user,'.aws'),'deny')]))?.endsWith(join(user,'.aws')));
  assert.equal(gap(context([...entries,at(join(user,'.aws'),'deny'),at(other,'deny')])),null);
});

test('a linked worktree may write its own part of the shared Git folder, not its hooks',t=>{
  const {root,entries,context,gap}=fixture(t),tree=sandbox(t,'tree-'),own=join(root,'.git','worktrees','w');
  put(join(own,'commondir'),'../..\n');
  put(join(tree,'.git'),'gitdir: '+own.replaceAll('\\','/')+'\n');
  const moved=[...entries.filter(e=>!e.path.pattern&&e.path.path!==root),at(tree,'write'),glob(join(tree,'**','.env')),glob(join(tree,'**','.env.local')),
    ...['.ia','.codex','.claude','.agents'].map(name=>at(join(tree,name),'read')),at(own,'write'),at(join(own,'commondir'),'read')];
  assert.equal(gap(context(moved),{},{},tree),null);
  assert.ok(gap(context(moved.filter(e=>e.path.path!==join(own,'commondir'))),{},{},tree)?.endsWith('commondir'));
  assert.ok(gap(context([...moved,at(join(root,'.git','hooks'),'write')].filter(e=>e.path.path!==join(root,'.git','hooks')||e.access==='write')),{},{},tree)?.endsWith('hooks'));
  // The main checkout is another folder.
  assert.ok(gap(context([...moved,at(root,'write')]),{},{},tree)?.endsWith(root));
});

test('a desk runs any command while the sandbox holds, and only the verified ones when it does not',t=>{
  const root=sandbox(t,'desk-'),sub=join(root,'apps');
  mkdirSync(sub);
  put(join(root,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{'delivery.*':{kit:'example/k',capability:'c'}}}));
  const policy={status:'scoped',desk:'desk/example/engineering',owner:'e',moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers:[['apps/']],commands:['pnpm test']};
  const ask=(input,{changes={},gap=null,cwd=root,tool='Bash',sandbox=()=>gap}={})=>refusal({tool_name:tool,cwd,tool_input:input},{root},{policy:{...policy,...changes},sandbox});
  const code=(...args)=>ask(...args)?.split(':')[0];
  // Every other condition holds, so only the missing method remains.
  for(const command of ['git status | cat','pnpm build && pnpm test > out.txt','node -e "x"','git commit -m x'])for(const cwd of [root,sub])
    assert.equal(code({command},{cwd}),'IA-LOBBY-METHOD-REQUIRED',command);
  const refused=ask({command:'pnpm build'},{gap:'the sandbox can read .env files'});
  assert.match(refused,/^IA-LOBBY-OPERATION-UNSUPPORTED.*exactly these.*pnpm test.*now the sandbox can read \.env files\./);
  for(const command of ['git status','pnpm test'])assert.equal(code({command},{gap:'x'}),'IA-LOBBY-METHOD-REQUIRED',command);
  assert.equal(code({command:'pnpm build'},{sandbox:null}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'pnpm build'},{sandbox:()=>undefined}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  for(const input of [{command:'pnpm build',workdir:sub},{},{command:['pnpm','build']}])assert.equal(code(input),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'pnpm build'},{cwd:sandbox(t,'away-')}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  // The sandbox replaces the list of commands, not the mandate or the stage.
  assert.equal(code({command:'pnpm build'},{changes:{moves:['Observation','Synthesis']}}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm build'},{changes:{effects:['read']}}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm build'},{changes:{stage:{actor:'e',status:'accept'}}}),'IA-LOBBY-ASSIGNMENT');
  assert.equal(code({command:'pnpm build'},{changes:{workspaceOnly:true}}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'x'},{tool:'spawn_agent'}),'IA-LOBBY-OPERATION-UNSUPPORTED');
});

test('the hook reads the sandbox of its own conversation for each command',async t=>{
  const {home,user,root,id,entries,context,save,turn}=fixture(t),kitRoot=sandbox(t,'kit-');
  const before={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE};
  Object.assign(process.env,{HOME:user,USERPROFILE:user});
  t.after(()=>{for(const [name,value] of Object.entries(before))if(value===undefined)delete process.env[name];else process.env[name]=value});
  put(join(home,'ia-guard','enabled'));
  put(join(home,'config.toml'),'[projects.'+JSON.stringify(root)+']\ntrust_level="trusted"\n[shell_environment_policy]\nignore_default_excludes = false\n');
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  const kit='example/change-kit',archive='a'.repeat(64),revision='b'.repeat(64);
  put(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[base,{id:kit,version:'1.0.0',archive}]}));
  put(join(root,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{'delivery.*':{kit,capability:'edit'}}}));
  const policy={status:'scoped',desk:'desk/example/engineering',owner:'e',revision,moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers:[['apps/']],commands:[]};
  const packet={contract:3,digest:revision,binding:{key:'delivery.change',kit,capability:'edit',via:'wildcard'},closure:{kit,archive,version:'1.0.0'},
    scope:{workspace:{root,revision}},envelope:{kitRoot},references:[],missing:[],evidence:{required:[]},effectiveOperations:{status:'host-determined',runner:[]}};
  const scope=boundary(root,root),observe=enrollment(home);
  observe(id,scope,'ia_open_explorer',{structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'owner'}}},[authority]:policy});
  observe(id,scope,'ia_session',{structuredContent:{sessionId:'abc',workspace:'owner',root}});
  observe(id,scope,'ia_method',{structuredContent:packet});
  const run=async command=>(await guard({hook_event_name:'PreToolUse',cwd:root,session_id:id,tool_name:'Bash',tool_input:{command}},home)).hookSpecificOutput;
  save(turn(context()));
  const allowed=await run('pnpm build && git status | cat');
  assert.equal(allowed.permissionDecision,undefined,allowed.permissionDecisionReason);
  save(turn(context(entries,{permission_profile:{type:'disabled'}})));
  assert.match((await run('pnpm build')).permissionDecisionReason,/IA-LOBBY-OPERATION-UNSUPPORTED.*full access/);
  assert.equal((await run('git status')).permissionDecision,undefined);
});
