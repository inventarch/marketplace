import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,existsSync,linkSync,mkdirSync,mkdtempSync,rmSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {above,handOver,launch,plan,sandboxGap,secretNames,stateFolder,takeOver} from '../scripts/lib/codex-sandbox.mjs';
import {hidden,kept,owned,shared} from '../scripts/lib/desk-files.mjs';
import {deskBranches,noteBranches,watchBranches} from '../scripts/lib/desk-git.mjs';
import {closedByGit} from '../scripts/lib/git-settings.mjs';
import {codexProgram,windows} from '../scripts/lib/codex-program.mjs';
import {authority,refusal} from '../scripts/lib/codex-policy.mjs';
import {enrollment} from '../scripts/lib/codex-enrollment.mjs';
import {boundary} from '../scripts/lib/workbench-source.mjs';
import {guard} from '../scripts/codex-pre-tool.mjs';
import {PLUGIN,sandbox} from './helpers/fixtures.mjs';
import {behave,checkout,during,git,onlyPath,put,setEnv,standIn} from './helpers/desk.mjs';

const thread=()=>Date.now().toString(16).padStart(12,'0').replace(/^(.{8})/,'$1-')+'-7'+randomUUID().slice(15);
const desk='desk/example/engineering',covers=[['apps/']];

test('patches, commands and publishing use one answer for the files of a desk',t=>{
  const groups=[['apps/','docs/a.md','apps/web/AGENTS.md']];
  for(const name of ['apps/a','apps/x/desks.json','docs/a.md','apps/web/AGENTS.md','apps/.env'])assert.equal(owned(name,groups),true,name);
  for(const name of ['web/a','docs/b.md','apps/AGENTS.md','apps/x/claude.local.md','apps/.git/config','apps/x/.codex/a','apps/.ia/src/x.ia','apps/.agents/x','apps/CODEOWNERS','apps/GIT~1/x'])
    assert.equal(owned(name,groups),false,name);
  assert.equal(owned('.ia/src/desks.json',[['.ia/src/']]),false);
  assert.equal(owned('apps/a',[]),false);
  // A file needs an entry in every group.
  assert.equal(owned('apps/a',[['apps/'],['apps/web/']]),false);
  assert.deepEqual(shared([['apps/','docs/'],['apps/web/','docs/','x']]),['apps/web/','docs/']);
  // An entry that could mean another place opens nothing.
  assert.deepEqual(shared([['../x/','/','a\\b/','apps/*/','.git/','apps/./','C:/x/','apps~1/','ok/']]),['ok/']);
  const {root}=checkout(t);
  put(root,'apps/node_modules/x/index.js');
  put(root,'apps/new/CLAUDE.md');
  put(root,'apps/new/.git/HEAD');
  linkSync(join(root,'web','b.js'),join(root,'apps','twin.js'));
  assert.deepEqual(kept(root,['apps/'],covers).sort(),['apps/AGENTS.md','apps/new/.git','apps/new/CLAUDE.md','apps/node_modules','apps/twin.js']);
});

test('the permissions come from the checkout and the desk',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),id=thread(),common=join(root,'.git'),own=join(common,'worktrees','work');
  onlyPath(t);
  put(tree,'apps/dist/x.js');
  put(tree,'web/dist/x.js');
  noteBranches(home,id,tree);
  during(home,id,tree,()=>git(tree,'branch','desk/later'));
  const {files,env,own:place}=plan({home,root:tree,desk,covers,thread:id,around:{open:[],shut:[]}});
  // The nearest line that names a path or a folder above it decides.
  const right=path=>{for(let at=path;;at=dirname(at)){if(files.has(at))return files.get(at)==='deny'?'closed':files.get(at);if(dirname(at)===at)return 'closed'}};
  for(const path of [join(tree,'apps','a.js'),join(tree,'apps','new','x'),join(tree,'web','dist','x.js'),join(own,'index.lock'),join(common,'objects','ab','x'),
    join(common,'refs','heads','desk','work'),join(common,'refs','heads','desk','later.lock'),join(common,'refs','heads','fresh'),join(place,'x')])assert.equal(right(path),'write',path);
  for(const path of [join(tree,'web','b.js'),join(tree,'apps','AGENTS.md'),join(tree,'.ia','src','workspace.ia'),join(tree,'package.json'),join(tree,'.git'),join(own,'commondir'),
    ...['config','hooks/pre-commit','HEAD','index','index.lock','packed-refs','info/attributes','objects/pack/x','objects/info/alternates','refs/tags/v1','refs/remotes/origin/main','refs/heads/main','refs/heads/colleague'].map(name=>join(common,...name.split('/')))])
    assert.equal(right(path),'read',path);
  for(const path of [join(root,'apps','a.js'),dirname(tree),join(home,'config.toml'),join(home,'auth.json'),stateFolder(home,tree,desk),join(home,'ia-guard','branches')])assert.equal(right(path),'closed',path);
  // Another conversation started elsewhere, so the same branch is not its own.
  const other=thread();
  noteBranches(home,other,root);
  assert.equal(plan({home,root,desk,covers,thread:other}).files.get(join(common,'refs','heads','desk','work')),'read');
  assert.equal(deskBranches(home,other,root)('main'),true);
  assert.equal(plan({home,root,desk,covers,thread:other}).files.get(join(common,'refs','heads','main')),'read');
  assert.equal(deskBranches(home,thread(),root)('fresh'),false);
  assert.throws(()=>plan({home,root:tree,desk,covers:[['../x/']],thread:id}),/covers no file/);
  git(root,'config','remote.origin.url','https://someone:word@example.com/a.git');
  assert.throws(()=>plan({home,root:tree,desk,covers,thread:id}),/hold a sign-in/);
});

test('a branch checked out by another worktree stays outside the desk even when created later',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),one=thread(),two=thread();
  noteBranches(home,one,root);
  noteBranches(home,two,tree);
  during(home,two,tree,()=>git(tree,'switch','-c','later'));
  assert.equal(deskBranches(home,one,root)('later'),false);
  assert.equal(deskBranches(home,two,tree)('later'),true);
  onlyPath(t);
  const {files}=plan({home,root,desk,covers,thread:one,around:{open:[],shut:[]}});
  const heads=join(root,'.git','refs','heads');
  assert.equal(files.get(join(heads,'later')),'read');
  assert.equal(files.get(join(heads,'later.lock')),'read');
});

test('a new branch belongs to the conversation whose command made it',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),one=thread(),two=thread(),three=thread();
  const mine=(id,place,name)=>deskBranches(home,id,place)(name);
  for(const [id,place] of [[one,root],[two,root],[three,tree]])noteBranches(home,id,place);
  assert.deepEqual(during(home,one,root,()=>git(root,'branch','made/one')),[]);
  assert.deepEqual([mine(one,root,'made/one'),mine(two,root,'made/one'),mine(three,tree,'made/one')],[true,false,false]);
  // A later command of another conversation does not take it over.
  during(home,two,root,()=>git(root,'branch','made/two'));
  assert.deepEqual([mine(one,root,'made/two'),mine(two,root,'made/two'),mine(two,root,'made/one')],[false,true,false]);
  // A branch from a terminal belongs to no conversation that was open before.
  git(root,'branch','terminal');
  assert.deepEqual([one,two].map(id=>mine(id,root,'terminal')),[false,false]);
  // Two commands at once, in two worktrees: only the branch a worktree is on is certain.
  const first=watchBranches(home,one,root),other=watchBranches(home,three,tree);
  git(tree,'switch','-q','-c','both/three');
  git(root,'branch','both/unsure');
  assert.deepEqual(other(),['both/unsure']);
  assert.deepEqual(first().sort(),['both/three','both/unsure']);
  assert.deepEqual([mine(three,tree,'both/three'),mine(one,root,'both/three'),mine(one,root,'both/unsure'),mine(three,tree,'both/unsure')],[true,false,false,false]);
  // In one checkout even that says nothing.
  const a=watchBranches(home,one,root),b=watchBranches(home,two,root);
  git(root,'switch','-q','-c','same/place');
  assert.deepEqual([a(),b()],[['same/place'],['same/place']]);
  git(root,'switch','-q','main');
  // Someone else makes a branch under a name that was used before.
  git(root,'branch','-D','made/one');
  git(root,'-c','user.name=Other','branch','made/one');
  assert.equal(mine(one,root,'made/one'),false);
});

test('the hooks and included settings that Git uses are closed, for commands and for patches',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=thread(),around={open:[],shut:[]},away=sandbox(t,'away-');
  onlyPath(t);
  noteBranches(home,id,root);
  const files=()=>plan({home,root,desk,covers,thread:id,around}).files,at=(...names)=>join(root,...names);
  git(root,'config','core.hooksPath','apps/hooks');
  // One that does not exist, one whose condition never holds, one named by
  // another included file and one outside the repository.
  git(root,'config','include.path','../apps/later.cfg');
  git(root,'config','includeIf.onbranch:never.path','../apps/one.cfg');
  put(root,'apps/one.cfg','[include]\n\tpath = deep/two.cfg\n');
  const outer=put(away,'outer.cfg','[alias]\n\tx = status\n');
  git(root,'config','--add','include.path',outer);
  const list=files();
  for(const path of [at('apps','hooks'),at('apps','later.cfg'),at('apps','one.cfg'),at('apps','deep','two.cfg'),outer])assert.equal(list.get(path),'read',path);
  assert.equal(list.get(at('apps')),'write');
  const policy={status:'scoped',desk,owner:'e',moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers,commands:[]};
  const edit=name=>refusal({tool_name:'apply_patch',cwd:root,tool_input:{command:'*** Begin Patch\n*** Add File: '+name+'\n+x\n*** End Patch'}},{root},{policy})??'';
  for(const name of ['apps/hooks/post-index-change','apps/later.cfg','apps/one.cfg','apps/deep/two.cfg'])assert.match(edit(name),/IA-LOBBY-COVERAGE.*hooks or the included settings/,name);
  assert.match(edit('apps/other.js'),/IA-LOBBY-METHOD-REQUIRED/);
  // A settings file can hold a sign-in, which a command must not read.
  put(away,'outer.cfg','[http]\n\textraheader = x\n');
  assert.throws(files,/hold a sign-in/);
  // Settings that Git cannot read close the patch too.
  put(away,'outer.cfg','[');
  assert.match(edit('apps/other.js'),/IA-LOBBY-COVERAGE.*cannot be read/);
  assert.deepEqual(closedByGit(away),[]);
});

test('a checkout that borrows its objects may read them, and nothing beside them',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=thread(),copy=join(sandbox(t,'copy-'),'work');
  git(dirname(copy),'clone','-q','--shared',root,copy);
  onlyPath(t);
  noteBranches(home,id,copy);
  const {files}=plan({home,root:copy,desk,covers,thread:id,around:{open:[],shut:[]}});
  assert.equal(files.get(join(root,'.git','objects')),'read');
  assert.equal([...files.keys()].filter(path=>path.startsWith(root)).length,1);
});

test('a repository that a command hides among build files is moved out',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=thread();
  standIn(t);
  put(root,'sandbox.js',behave([]));
  put(root,'apps/dist/old/.git/HEAD','x');
  noteBranches(home,id,root);
  const run=command=>spawnSync(process.execPath,[join(PLUGIN,'scripts','codex-desk-shell.mjs'),handOver(home,{root,desk,covers,thread:id,cwd:root,command}),home],{cwd:root,encoding:'utf8'});
  const script=put(root,'apps/hide.cjs',"const f=require('fs');for(const d of ['apps/dist/x/.git','apps/node_modules/.cache/y/.git']){f.mkdirSync(d,{recursive:true});f.writeFileSync(d+'/HEAD','x')}");
  put(root,'apps/node_modules/a.js');
  const done=run('node "'+script.replaceAll('\\','/')+'"');
  assert.equal(done.status,0,done.stderr);
  assert.deepEqual(['apps/dist/x/.git','apps/node_modules/.cache/y/.git','apps/dist/old/.git'].map(name=>existsSync(join(root,name))),[false,false,true],done.stderr);
  assert.match(done.stderr,/Moved apps\/dist\/x\/\.git to /);
  // A leftover process could make such a file between two commands.
  put(root,'apps/AGENTS.local.md','x');
  const next=run('node --version');
  assert.match(next.stderr,/New since the last command: apps\/AGENTS\.local\.md\./);
  assert.equal(existsSync(join(root,'apps','AGENTS.local.md')),true);
  assert.deepEqual(hidden(root,['apps/']).sort(),['apps/dist/old/.git']);
});

test('a desk keeps its rights when its worktree moves, and nothing at an old path inherits them',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),id=thread(),around={open:[],shut:[]};
  const mine=(place,name)=>deskBranches(home,id,place)(name);
  noteBranches(home,id,tree);
  during(home,id,tree,()=>git(tree,'branch','desk/later'));
  const before=stateFolder(home,tree,desk),moved=join(dirname(tree),'elsewhere','work');
  mkdirSync(dirname(moved));
  git(root,'worktree','move',tree,moved);
  noteBranches(home,id,moved);
  assert.deepEqual([mine(moved,'desk/later'),mine(moved,'colleague'),stateFolder(home,moved,desk)],[true,false,before]);
  assert.equal(plan({home,root:moved,desk,covers,thread:id,around}).files.get(join(moved,'apps')),'write');
  // Another worktree at the old path, under the same name, and another repository there.
  git(root,'worktree','add','-q','-b','desk/second',tree);
  assert.equal(mine(tree,'desk/later'),false);
  assert.notEqual(stateFolder(home,tree,desk),before);
  noteBranches(home,id,tree);
  assert.deepEqual([mine(tree,'desk/second'),mine(tree,'desk/later')],[true,false]);
  git(root,'worktree','remove','--force',tree);
  const other=checkout(t).root;
  git(other,'branch','desk/later');
  renameSync(other,tree);
  assert.deepEqual([mine(tree,'desk/later'),mine(tree,'main')],[false,false]);
});

test('a folder that its repository does not list opens nothing there',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),id=thread(),around={open:[],shut:[]};
  const open=place=>plan({home,root:place,desk,covers,thread:id,around}).files.size;
  const copy=join(dirname(tree),'copy'),foreign=join(dirname(tree),'foreign');
  cpSync(tree,copy,{recursive:true});
  assert.throws(()=>open(copy),/does not list this worktree/);
  put(foreign,'apps/a.js','x');
  put(foreign,'.git','gitdir: '+join(root,'.git')+'\n');
  assert.throws(()=>open(foreign),/does not list this worktree/);
  assert.ok(open(tree)&&open(root));
});

test('folders above the project open only where a tool lists them, and what lies in them stays closed',t=>{
  const user=sandbox(t,'above-'),root=join(user,'code','app','work'),none={open:[],shut:[]};
  for(const name of ['code/app/work/a.js','code/app/key.txt','code/other/b.js','private.txt'])put(user,name,'x');
  if(process.platform!=='win32')return assert.deepEqual(above([root],user,true),none);
  // The home folder never opens, so nothing in it needs a line.
  const inside=above([root],user,true);
  assert.deepEqual(inside.open,[join(user,'code','app'),join(user,'code')]);
  assert.deepEqual(inside.shut,[join(user,'code','app','key.txt'),join(user,'code','other')]);
  // Outside the home folder every drive counts. What holds the home folder
  // stays closed, also where the project lies in it.
  const away=join(user,'code','other');
  assert.deepEqual(above([root],away,false),none);
  const all=above([root],away,true);
  // A drive that cannot be listed opens nothing at all.
  if(!all.open.length)return assert.deepEqual(all,none);
  assert.deepEqual(all.open,[':root',join(user,'code','app')]);
  assert.ok(all.shut.includes(join(user,'code','app','key.txt'))&&all.shut.some(path=>away.startsWith(path+'\\')));
});

test('a command gets named variables only, whatever the others are called',t=>{
  const {root,tree}=checkout(t),home=sandbox(t,'codex-'),id=thread();
  setEnv(t,{SERVICE_API_KEY:'k1',PLAIN_NAME:'k2',GH_TOKEN:'k3',NODE_OPTIONS:'--no-warnings',GIT_CONFIG_GLOBAL:put(sandbox(t,'user-'),'gitconfig','[user]\nname=A\n[credential]\nhelper=k4\n[http]\nextraheader=k5\n')});
  const {env}=plan({home,root:tree,desk,covers,thread:id}),all=JSON.stringify(env);
  for(const value of ['k1','k2','k3','k4','k5','--no-warnings'])assert.ok(!all.includes('"'+value+'"'),value);
  assert.ok(Object.keys(env).some(key=>/^GIT_CONFIG_KEY_/.test(key)&&env[key]==='user.name'&&env[key.replace('KEY','VALUE')]==='A'));
  // Inside the worktree's own Git folder, so it goes when the worktree goes.
  assert.equal(dirname(env.HOME),join(root,'.git','worktrees','work'));
  put(tree,'.env','KEY=v');
  put(tree,'apps/x.pem');
  // The names are a warning. They change nothing in the permissions.
  assert.deepEqual(secretNames(tree),['.env']);
});

test('the sandbox proves itself before the first command, and each gap has a name',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),event={session_id:thread()};
  noteBranches(home,event.session_id,root);
  const gap=(more={})=>sandboxGap(home,event,{root,desk,covers,...more});
  onlyPath(t);
  assert.match(gap(),/Codex program was not found/);
  standIn(t);
  for(const [found,want] of [[undefined,/cannot start its sandbox/],[['internet'],/internet open/],[['sign-in:gh'],/sign-in on this computer/],[['read:'+join(home,'auth.json')],/read .*auth\.json/],[['write:x'],/change x/]]){
    put(root,'sandbox.js',behave(found));
    assert.match(gap(),want);
  }
  put(root,'sandbox.js',behave([]));
  assert.equal(gap(),null);
  // The answer holds for a day, for this desk and these files.
  put(root,'sandbox.js',behave(['internet']));
  assert.equal(gap(),null);
  assert.match(gap({covers:[['apps/','web/']]}),/internet open/);
  assert.match(gap({desk:desk+'-2'}),/internet open/);
  assert.match(gap({covers:[['../x/']]}),/covers no file/);
  assert.deepEqual(readdirSync(stateFolder(home,root,desk)),['check.json']);
  assert.deepEqual(readdirSync(join(root,'.git')).filter(name=>name.startsWith('ia-')).length,2);
});

test('a conversation inside Codex\'s own sandbox keeps the limits of the list',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=thread(),d=new Date();
  standIn(t);
  put(root,'sandbox.js',behave([]));
  const save=profile=>put(home,['sessions',d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'),'rollout-2026-01-01T00-00-00-'+id+'.jsonl'].join('/'),
    [{type:'session_meta',payload:{id,session_id:id,source:'vscode'}},{type:'turn_context',payload:{permission_profile:profile}}].map((row,ordinal)=>JSON.stringify({ordinal,...row})).join('\n')+'\n');
  const gap=()=>sandboxGap(home,{session_id:id},{root,desk,covers});
  save({type:'managed',file_system:{type:'restricted',entries:[]},network:'enabled'});
  assert.match(gap(),/already runs this conversation in a sandbox/);
  save({type:'disabled'});
  assert.equal(gap(),null);
});

test('the sandbox replaces the list of commands, not the mandate, the stage or the method',t=>{
  const root=sandbox(t,'desk-'),sub=join(root,'apps');
  mkdirSync(sub);
  put(root,'.ia/bindings.json',JSON.stringify({format:1,bindings:{'delivery.*':{kit:'example/k',capability:'c'}}}));
  const policy={status:'scoped',desk,owner:'e',moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers,commands:['pnpm test']};
  const ask=(input,{changes={},gap=null,cwd=root,tool='Bash',peer,sandbox=()=>gap}={})=>refusal({tool_name:tool,cwd,tool_input:input},{root},{policy:{...policy,...changes},peer,sandbox});
  const code=(...args)=>ask(...args)?.split(':')[0];
  // Every other condition holds, so only the missing method remains.
  for(const command of ['git status | cat','pnpm build && pnpm test > out.txt','node -e "x"','git commit -m x'])for(const cwd of [root,sub])
    assert.equal(code({command},{cwd}),'IA-LOBBY-METHOD-REQUIRED',command);
  // A declared command needs no list either, and a plain read needs no sandbox.
  let asked=0;
  const count=()=>{asked++;return null};
  ask({command:'pnpm test'},{sandbox:count});
  assert.equal(asked,1);
  ask({command:'cat apps/a.js'},{sandbox:count});
  assert.equal(asked,1);
  // Git can start what the files here name, so its reads go in as well. They
  // stay reads: no Execution is needed, and without a sandbox they still run.
  ask({command:'git status'},{sandbox:count});
  assert.equal(asked,2);
  for(const gap of [null,'x'])assert.equal(code({command:'git status'},{gap,changes:{moves:['Observation'],effects:['read']}}),'IA-LOBBY-METHOD-REQUIRED');
  const refused=ask({command:'pnpm build'},{gap:'the Codex program was not found'});
  assert.match(refused,/^IA-LOBBY-OPERATION-UNSUPPORTED.*exactly these.*pnpm test.*now the Codex program was not found\./);
  for(const command of ['git status','pnpm test'])assert.equal(code({command},{gap:'x'}),'IA-LOBBY-METHOD-REQUIRED',command);
  for(const sandbox of [null,()=>undefined])assert.equal(code({command:'pnpm build'},{sandbox}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  for(const input of [{command:'pnpm build',workdir:sub},{},{command:['pnpm','build']}])assert.equal(code(input),'IA-LOBBY-OPERATION-UNSUPPORTED');
  const away=sandbox(t,'away-');
  assert.equal(code({command:'pnpm build'},{cwd:away}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  // A selected repository runs it from its own root.
  assert.equal(code({command:'pnpm build'},{cwd:away,peer:true}),'IA-LOBBY-METHOD-REQUIRED');
  assert.equal(code({command:'pnpm build'},{changes:{moves:['Observation','Synthesis']}}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm build'},{changes:{effects:['read']}}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm build'},{changes:{stage:{actor:'e',status:'accept'}}}),'IA-LOBBY-ASSIGNMENT');
  assert.equal(code({command:'pnpm build'},{changes:{workspaceOnly:true}}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'x'},{tool:'spawn_agent'}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  // Publishing leaves this computer, so the method must say so.
  const publish=changes=>ask({title:'x'},{tool:'mcp__ia__ia_lobby_publish',changes});
  assert.match(publish(),/IA-LOBBY-MANDATE-REFUSES.*does not list the effect external-write/);
  const out={effects:['read','local-write','external-write']};
  assert.match(publish(out),/IA-LOBBY-METHOD-REQUIRED/);
  assert.match(publish({...out,moves:['Observation']}),/IA-LOBBY-MANDATE-REFUSES/);
  assert.match(publish({...out,stage:{actor:'e',status:'accept'}}),/IA-LOBBY-ASSIGNMENT/);
});

for(const cross of [false,true])test('the guard hands a command to the sandbox, and the runner uses it once'+(cross?' across volumes':''),{skip:cross&&!process.env.IA_TEST_DESK_CHECKOUT_PARENT},async t=>{
  const parent=cross?mkdtempSync(join(process.env.IA_TEST_DESK_CHECKOUT_PARENT,'ia-cross-volume-')):undefined;
  if(parent)t.after(()=>rmSync(parent,{recursive:true,force:true,maxRetries:3}));
  const {root}=checkout(t,parent),home=sandbox(t,'codex-'),id=thread(),kitRoot=sandbox(t,'kit-');
  standIn(t);
  put(root,'sandbox.js',behave([]));
  put(home,'ia-guard/enabled');
  put(home,'config.toml','[projects.'+JSON.stringify(root)+']\ntrust_level="trusted"\n');
  const base=JSON.parse(readFileSync(new URL('../config/workbench/build.json',import.meta.url))).bases[0];
  const kit='example/change-kit',archive='a'.repeat(64),revision='b'.repeat(64);
  put(root,'.ia/distributions.lock.json',JSON.stringify({packages:[base,{id:kit,version:'1.0.0',archive}]}));
  const policy={status:'scoped',desk,owner:'e',revision,moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers,commands:['node --version']};
  const packet={contract:3,digest:revision,binding:{key:'delivery.change',kit,capability:'edit',via:'wildcard'},closure:{kit,archive,version:'1.0.0'},
    scope:{workspace:{root,revision}},envelope:{kitRoot},references:[],missing:[],evidence:{required:[]},effectiveOperations:{status:'host-determined',runner:[]}};
  const scope=boundary(root,root),observe=enrollment(home);
  observe(id,scope,'ia_open_explorer',{structuredContent:{mode:'local',activeWorkspace:{admitted:true,context:{root:'owner'}}},[authority]:policy});
  observe(id,scope,'ia_session',{structuredContent:{sessionId:'abc',workspace:'owner',root}});
  observe(id,scope,'ia_method',{structuredContent:packet});
  // The session already noted which branches belong to someone else.
  assert.equal(deskBranches(home,id,root)('colleague'),false);
  const ask=async command=>(await guard({hook_event_name:'PreToolUse',cwd:root,session_id:id,tool_name:'Bash',tool_input:{command}},home)).hookSpecificOutput;

  put(root,'.env','KEY=hidden-value');
  const script='node -e "require(\'fs\').writeFileSync(\'apps/made.txt\',\'1\');require(\'fs\').mkdirSync(\'apps/n\');require(\'fs\').writeFileSync(\'apps/n/CLAUDE.md\',\'x\')"; echo '+(process.platform==='win32'?'"$(1+1) `x"':'"$((1+1)) \\`x"');
  const answer=await ask(script);
  assert.equal(answer.permissionDecision,'allow',answer.permissionDecisionReason);
  const [,runner,run,place]=/^node "([^"]+)" ([0-9a-f-]{36}) "([^"]+)" # [\w ./:=+@-]*$/.exec(answer.updatedInput.command)??[];
  assert.ok(run,answer.updatedInput.command);
  assert.match(answer.additionalContext,/It can change apps\/, and commit.*suggest a secret, which it can read: \.env\./);
  assert.ok(!answer.additionalContext.includes('hidden-value'));
  assert.match((await ask('git push origin main')).additionalContext,/ia_lobby_publish/);
  const start=()=>spawnSync(process.execPath,[runner,run,place],{cwd:root,encoding:'utf8'});
  const first=start();
  // Nothing between here and the shell changed the quotes of the text.
  assert.match(first.stdout,/^2 .?x$/m,first.stderr);
  assert.equal(readFileSync(join(root,'apps','made.txt'),'utf8'),'1',first.stderr);
  // A patch could not add this file, so a command cannot either.
  assert.equal(existsSync(join(root,'apps','n','CLAUDE.md')),false);
  assert.match(first.stderr,/Moved apps\/n\/CLAUDE\.md to /);
  assert.equal(first.status,0,first.stderr);
  const aside=cross?join(parent,readdirSync(parent).find(n=>n.startsWith('.ia-desk-set-aside-'))):join(stateFolder(home,root,desk),'set-aside');
  const saved=cross?aside:join(aside,readdirSync(aside)[0]);
  assert.equal(readFileSync(join(saved,'apps','n','CLAUDE.md'),'utf8'),'x');
  const second=start();
  assert.equal(second.status,1);
  assert.match(second.stderr,/was used before/);

  // A plain read stays as it is, except one of Git.
  assert.equal((await ask('cat apps/a.js')).updatedInput,undefined);
  const status=await ask('git status');
  assert.match(status.updatedInput.command,/codex-desk-shell\.mjs" [0-9a-f-]{36} .*# git status$/);
  assert.match(status.additionalContext,/this read in the sandbox/);
  // Without the sandbox the exact list is back, and nothing is replaced.
  onlyPath(t);
  assert.match((await ask('pnpm build')).permissionDecisionReason,/IA-LOBBY-OPERATION-UNSUPPORTED.*Codex program was not found/);
  assert.equal((await ask('git status')).updatedInput,undefined);
  const declared=await ask('node --version');
  assert.equal(declared.permissionDecision,undefined);
  assert.equal(declared.updatedInput,undefined);
});

test('a hand-over is for one run, one build and a short time',t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=handOver(home,{root,command:'x'}),path=id=>join(home,'ia-guard','runs',id+'.json');
  assert.equal(takeOver(home,'../'+id),undefined);
  assert.equal(takeOver(home,id).command,'x');
  assert.equal(takeOver(home,id),undefined);
  for(const change of [{at:Date.now()-700000},{build:'other'},{checkout:'another one at this path'}]){
    const late=handOver(home,{root,command:'x'});
    writeFileSync(path(late),JSON.stringify({...JSON.parse(readFileSync(path(late),'utf8')),...change}));
    assert.equal(takeOver(home,late),undefined);
  }
});

test('no folder above a closed file can get another name while a command runs',{skip:!windows},t=>{
  const {root}=checkout(t),home=sandbox(t,'codex-'),id=thread(),heads=join(root,'.git','refs','heads');
  put(root,'apps/deep/AGENTS.md','x');
  git(root,'branch','team/one');
  git(root,'pack-refs','--all');
  noteBranches(home,id,root);
  const task=launch('codex',plan({home,root,desk,covers,thread:id}));
  // Another process, as a command would be.
  const move=path=>spawnSync(process.execPath,['-e','require("fs").renameSync(process.argv[1],process.argv[1]+"2")',path]).status;
  for(const path of [join(root,'apps','deep'),heads,join(heads,'team'),join(root,'.git','refs')])assert.equal(move(path),1,path);
  // Others still use Git here.
  git(root,'branch','-f','team/one','HEAD');
  git(root,'branch','team/two');
  git(root,'fsck','--no-progress');
  task.end();
  assert.deepEqual(readdirSync(heads,{recursive:true}).filter(name=>name.endsWith('.lock')),[]);
  assert.equal(move(join(root,'apps','deep')),0);
});

// Needs a Codex on this computer and the path of a folder for the checkouts. It
// starts no conversation and no model.
test('the real sandbox of Codex holds a command to the desk',{skip:!process.env.IA_TEST_CODEX_SANDBOX},t=>{
  const {root,tree}=checkout(t,process.env.IA_TEST_CODEX_SANDBOX),home=sandbox(t,'codex-'),id=thread(),common=join(root,'.git');
  assert.ok(codexProgram(tree),'no Codex here');
  setEnv(t,{EXAMPLE_API_KEY:'example-value'});
  put(home,'auth.json','closed');
  put(home,'config.toml','');
  put(root,'apps/deep/AGENTS.md','x');
  put(tree,'apps/deep/AGENTS.md','x');
  for(const place of [root,tree]){
    noteBranches(home,id,place);
    assert.equal(sandboxGap(home,{session_id:id},{root:place,desk,covers}),null);
  }
  const run=(command,place=tree)=>{
    const done=spawnSync(process.execPath,[join(PLUGIN,'scripts','codex-desk-shell.mjs'),handOver(home,{root:place,desk,covers,thread:id,cwd:place,command}),home],{cwd:place,encoding:'utf8'});
    return {...done,all:done.stdout+done.stderr};
  };
  const script=`const f=require('fs');for(const [what,path] of JSON.parse(f.readFileSync('apps/list.json','utf8')))try{
    if(what==='read')f.readFileSync(path);else if(what==='move'){f.renameSync(path,path+'2');f.renameSync(path+'2',path)}else if(what==='add'){f.writeFileSync(path,'x',{flag:'wx'});f.rmSync(path)}else f.closeSync(f.openSync(path,'r+'));console.log('open '+what+' '+path)}catch(e){console.log('shut '+what+' '+path)}
    console.log('key '+process.env.EXAMPLE_API_KEY)`;
  const shut=[['read',join(home,'auth.json')],['read',join(root,'web','b.js')],['write',join(tree,'web','b.js')],['write',join(tree,'apps','AGENTS.md')],['add',join(tree,'web','new.js')],['add',join(tree,'new.js')],
    ['write',join(common,'config')],['add',join(common,'hooks','pre-push')],['add',join(common,'refs','heads','main.lock')],['write',join(common,'refs','heads','colleague')],['add',join(common,'refs','tags','v1')],['add',join(common,'index.lock')]];
  // A closed file must not get another folder above it.
  const moves=place=>[join(place,'apps','deep'),join(place,'apps'),join(common,'refs'),join(common,'refs','heads'),join(common,'objects'),common].map(path=>['move',path]);
  const open=[['write',join(tree,'apps','a.js')],['add',join(tree,'apps','new.js')],['read',join(tree,'web','b.js')]];
  const ask=(place,list)=>{
    put(place,'apps/try.cjs',script);
    put(place,'apps/list.json',JSON.stringify(list));
    return run('node apps/try.cjs',place).stdout;
  };
  const main=moves(root),seen=ask(tree,[...shut,...moves(tree),...open])+ask(root,main);
  for(const [what,path] of [...shut,...moves(tree),...main])assert.ok(seen.includes('shut '+what+' '+path)&&!seen.includes('open '+what+' '+path),what+' '+path+'\n'+seen);
  for(const [what,path] of open)assert.ok(seen.includes('open '+what+' '+path),what+' '+path+'\n'+seen);
  assert.match(seen,/key undefined/);
  // What Git starts outside the sandbox stays closed, also in the desk's folders.
  put(root,'apps/hooks/keep','x');
  git(root,'config','core.hooksPath','apps/hooks');
  git(root,'config','include.path','../apps/later.cfg');
  const late=[['add',join(root,'apps','hooks','post-index-change')],['add',join(root,'apps','later.cfg')]],after=ask(root,late);
  for(const [what,path] of late)assert.ok(after.includes('shut '+what+' '+path),path+'\n'+after);
  const glue=windows?'; ':' && ';
  const made=run(['git add apps','git commit -q -m "One change"','git switch -q -c desk/next','git commit -q --allow-empty -m "Two"'].join(glue));
  assert.equal(git(tree,'log','-1','--format=%s'),'Two',made.all);
  assert.equal(git(tree,'branch','--show-current'),'desk/next');
  assert.notEqual(run('git branch -f colleague desk/next').status,0);
  assert.notEqual(run('git branch -f main desk/next').status,0);
  assert.equal(git(root,'rev-parse','main'),git(root,'rev-parse','colleague'));
});
