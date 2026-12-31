import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {commandKind,declarable} from '../scripts/lib/codex-shell.mjs';
import {refusal} from '../scripts/lib/codex-policy.mjs';
import {route} from '../scripts/lib/workbench-position.mjs';
import {describeContext} from '../scripts/lib/workbench-context.mjs';
import {sandbox} from './helpers/fixtures.mjs';

const declared=['pnpm test','pnpm --filter @example/api test'];
function repository(t){
  const root=sandbox(t,'shell-'),other=sandbox(t,'other-');
  mkdirSync(join(root,'apps','api'),{recursive:true});
  writeFileSync(join(root,'apps','api','a.ts'),'');
  writeFileSync(join(other,'secret'),'');
  symlinkSync(other,join(root,'apps','linked'),'junction');
  return {root,other,kind:(command,cwd=root)=>commandKind(command,root,cwd,declared)};
}

test('ordinary reads and the exact declared commands are recognized',t=>{
  const {root,kind}=repository(t);
  for(const command of ['git status','git status --short --branch','git status -sb','git diff --stat main...HEAD','git diff HEAD~1 -- apps/api/a.ts',
    'git --no-pager log --oneline -20','git log -n 5 -- apps','git show HEAD:apps/api/a.ts','git branch --show-current','git ls-files apps',
    'git rev-parse HEAD','git blame -L "1,20" apps/api/a.ts','git remote -v','git worktree list','git grep -n "rate limit" -- apps',
    'git -C '+root.replaceAll('\\','/')+' status',
    'rg -n "foo|bar" apps','rg --files apps/api','rg -n -g "*.ts" -A 3 limit apps','rg -e limit apps','rg limit',
    'rg -i -n -A 3 limit apps','git diff HEAD~1 -- apps',
    'Get-Content apps/api/a.ts -TotalCount 40','get-content -LiteralPath apps\\api\\a.ts -Raw','Get-ChildItem apps -Recurse -File -Name','Get-Location','Test-Path apps/api',
    'Select-String -Path apps/api/a.ts -Pattern "x|y"','cat apps/api/a.ts','ls -la apps','pwd','head -n 5 apps/api/a.ts',"sed -n '1,40p' apps/api/a.ts",
    'Get-Content apps/api/a.ts -First 20','Get-ChildItem apps -Recurse -Filter "*.ts"','grep -rn limit apps',
    'cat .\\README.md','cat apps\\api\\a.ts',
    'cat "'+join(root,'apps','api','a.ts').replaceAll('\\','/')+'"'])
    assert.equal(kind(command),'read',command);
  for(const command of declared)assert.equal(kind(command),'declared',command);
  // A subfolder can hold a planted program, script or Git folder.
  for(const command of ['git status','cat a.ts','pnpm test'])assert.equal(kind(command,join(root,'apps')),undefined);
});

test('anything that could combine, write, run or leave the repository is refused',t=>{
  const {root,other,kind}=repository(t),away=other.replaceAll('\\','/');
  const commands=['','git','git status; rm a','git status && pnpm test','git status | cat','git status > a','git status\nrm a','git status\r\nrm a','git status &',
    'git status $(rm a)','git status `rm a`','cat $HOME/x','cat %USERPROFILE%/x','cat ~/x','cat {a,b}','FOO=1 git status','& git status','. ./x',
    // Punctuation that PowerShell reads as a quote, a dash or an array.
    'git status \u201c;rm a;\u201d','git diff \u2013\u2013output=a','rg x,--pre=evil apps','rg "a',"rg 'a","rg a\"b\" apps",
    'git push','git commit -m x','git checkout main','git stash','git branch x','git branch -D x','git remote add a b','git worktree add x','git config a b',
    'git diff --output=a','git log --output=a','git diff --ext-diff','git show --textconv','git -c core.pager=x log','git --exec-path=x status','git -C apps status','git -C '+away+' status',
    'git grep -Ox a','git grep --open-files-in-pager=x a','git diff --no-index a b','git diff '+away+'/secret apps/api/a.ts','git diff ../x apps','git ls-files --upload-pack=x',
    'rg --pre evil x','rg --pre=evil x','rg -f '+away+'/secret','rg --hostname-bin=evil x','rg -L x','rg --follow x','rg x '+away,'rg x ../..','rg -g',
    'cat '+away+'/secret','cat ../secret','cat apps/../../secret','cat apps/linked/secret','cat apps/api/a.ts:stream','cat Env:PATH','cat HKLM:\\x','Get-Content Function:prompt','Get-Content "'+away+'/secret"',
    'Get-Content "*"','cat .git/config','Get-Content','cat \\\\server\\share\\x','cat //server/share/x','Get-ChildItem '+away,'Get-ChildItem Env:','ls '+away,'Test-Path '+away,
    'Get-Content apps/api/a.ts -Wait','Select-String -Path '+away+'/secret -Pattern x',"sed -n '1,4w out' apps/api/a.ts",'sed -i s/a/b/ apps/api/a.ts','sed -n 1e apps/api/a.ts','head -n 5 '+away+'/secret',
    // A POSIX shell drops a bare backslash, so the program sees an option or "..".
    'git grep \\-Osh echo','git grep -n \\-Osh echo','git grep \\--open-files-in-pager=sh echo','rg \\--pre=sh x apps','ls apps\\ ..','cat .g\\it/config','cat .git./config','cat ".git /config"','cat a\\\\b','cat .\\./secret','git diff .\\./secret README.md','rg x .\\./',
    'cat apps\\api/../../secret','cat a\\','cat "apps\\..\\..\\secret"',
    // PowerShell expands a home path inside quotes too.
    'Get-Content "~/.codex/auth.json"',"cat '~\\.ssh\\id_rsa'",'Get-ChildItem "~" -Recurse -Force','Select-String -Pattern token -Path "~/.gitconfig"','cat GIT~1/config','git diff GIT~1/config a',
    // cmd splits a single-quoted text at its spaces.
    "rg 'x .. '","rg 'a b' apps",
    // Dots after a link leave the folder that the text names.
    'cat apps/linked/../secret','cat apps/api/../../README.md','grep -f a b','grep -rf a b',
    'node -e x','pnpm install','pnpm test --reporter=evil','pnpm  exec evil','pwsh -c x','find . -delete','rm a','env','xargs cat','GIT status'];
  for(const command of commands)assert.equal(kind(command),undefined,JSON.stringify(command));
  for(const value of [undefined,null,7,['git','status'],{}])assert.equal(kind(value),undefined);
  assert.equal(kind('git status',other),undefined);
  assert.equal(kind('git status '+'a '.repeat(5000)),undefined);
  for(const command of ['pnpm test','pnpm --filter @example/api test'])assert.equal(declarable(command),true);
  for(const command of ['',' pnpm test','pnpm  test','pnpm test && x','pnpm test > x','pnpm "test"','x\ny',7,'$x'])assert.equal(declarable(command),false,String(command));
});

test('a shell needs a declared desk, its method, its moves and the exact input',t=>{
  const {root}=repository(t);
  const policy={status:'scoped',desk:'desk/example/engineering',owner:'e',moves:['Observation','Synthesis','Execution'],effects:['read','local-write'],covers:[['apps/']],commands:declared};
  const code=(input,changes={},record={},tool='Bash',cwd=root)=>refusal({tool_name:tool,cwd,tool_input:input},{root},{policy:{...policy,...changes},...record})?.split(':')[0];
  mkdirSync(join(root,'.ia'));
  writeFileSync(join(root,'.ia','bindings.json'),JSON.stringify({format:1,bindings:{'delivery.*':{kit:'example/k',capability:'c'}}}));
  // Every other condition holds, so only the missing method remains.
  for(const command of ['git status','pnpm test'])assert.equal(code({command}),'IA-LOBBY-METHOD-REQUIRED',command);
  for(const input of [{command:'rm a'},{command:'git status',workdir:root},{},{command:['git','status']}])assert.equal(code(input),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'pnpm test'},{moves:['Observation','Synthesis']}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm test'},{effects:['read']}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'git status'},{moves:['Execution']}),'IA-LOBBY-MANDATE-REFUSES');
  assert.equal(code({command:'pnpm test'},{commands:[]}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'git status'},{workspaceOnly:true}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'git status'},{status:'unresolved',cause:'desk'}),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'git status'},{},{},'spawn_agent'),'IA-LOBBY-OPERATION-UNSUPPORTED');
  assert.equal(code({command:'pnpm test'},{stage:{actor:'e',status:'accept'}}),'IA-LOBBY-ASSIGNMENT');
});

test('a desk cannot patch the declaration that gives it its commands',t=>{
  const {root}=repository(t);
  const policy={status:'scoped',desk:'d',owner:'e',moves:['Synthesis'],effects:['local-write'],covers:[['.ia/src/']],commands:[]};
  const wide={...policy,covers:[['apps/']]};
  // Each of these would start another repository or workspace with its own rules.
  for(const file of ['apps/.git','apps/z/.git/config','apps/z/.GIT/config','apps/.ia/src/workspace.ia','apps/.codex/config.toml','apps/GIT~1/config','apps/AGENTS.md','apps/x/claude.md','apps/AGENTS.override.md','apps/CLAUDE.local.md','apps/.claude/settings.json','apps/.agents/skills/x/SKILL.md','apps/CODEOWNERS'])
    assert.match(refusal({tool_name:'apply_patch',cwd:root,tool_input:{command:'*** Begin Patch\n*** Add File: '+file+'\n+x\n*** End Patch'}},{root},{policy:wide}),/COVERAGE/,file);
  for(const file of ['.ia/src/desks.json','.ia/src/systems/new/desks.json','.ia/src/systems/new/Desks.json'])
    assert.match(refusal({tool_name:'apply_patch',cwd:root,tool_input:{command:'*** Begin Patch\n*** Add File: '+file+'\n+{}\n*** End Patch'}},{root},{policy}),/COVERAGE.*owner/);
});

const rows=['workspace','agent'].map(word=>({identity:word+'/x',name:'x',discriminator:word,band:0,sections:[],source:{path:'.ia/src/workspace.ia'}}));
function context(doc){
  const data={owner:'workspace/x',items:[],edges:[],revision:'r'};
  const text=JSON.stringify(doc);
  describeContext(rows,data,file=>file.replaceAll('\\','/')==='.ia/src/desks.json'?text:undefined,s=>s,()=>false);
  return data;
}
const desks=[{id:'engineering',label:'Engineering',owner:'x',method:'m',commands:['pnpm test']},{id:'writing',label:'Writing',owner:'x',method:'m'}];
test('an owner-declared default takes unmatched objectives, never ambiguous ones',()=>{
  const doc={standing:'declaration-only',workspace:'x',default:'engineering',desks};
  const go=(data,objective,items=[])=>route(data,objective,undefined,{items});
  const data=context(doc);
  assert.equal(data.invalidDesk,undefined);
  assert.deepEqual(data.commands.get('desk/x/engineering'),['pnpm test']);
  assert.equal(data.commands.get('desk/x/writing'),undefined);
  assert.equal(go(data,'Fix the rate limit bug').deskId,'desk/x/engineering');
  assert.equal(go(data,'Writing: correct the guide').deskId,'desk/x/writing');
  assert.equal(go(data,'Engineering or Writing: either').deskId,'desk/x/engineering');
  assert.equal(go(data,undefined).deskId,undefined);
  // A generic word may mean another desk. That is a question, not the default.
  const more=context({...doc,desks:[...desks,{id:'review',label:'Review',owner:'x',method:'m'},{id:'release',label:'Release',owner:'x',method:'m'}]});
  for(const text of ['review the change','release the new version'])assert.equal(go(more,text).deskId,undefined,text);
  for(const text of ['Review this change','please merge it','Deploy the API'])assert.equal(go(data,text).deskId,undefined,text);
  assert.equal(go(data,'Fix the release script').deskId,'desk/x/engineering');
  assert.equal(go(more,'Fix the rate limit bug').deskId,'desk/x/engineering');
  assert.equal(go(data,'Continue task-1',[{id:'task-1',title:'Something',stages:[]}]).deskId,undefined);
  assert.equal(go(context({...doc,desks:desks.map(d=>({...d,label:'Same thing'}))}),'Same thing now').deskId,undefined);
  assert.equal(go(context({...doc,default:undefined}),'Fix the rate limit bug').deskId,undefined);
  assert.ok(context({...doc,default:'missing'}).invalidDesk);
  for(const commands of ['pnpm test',['pnpm test; rm a'],[7],Array(65).fill('pnpm test')])
    assert.ok(context({...doc,desks:[{...desks[0],commands}]}).invalidDesk,JSON.stringify(commands).slice(0,40));
});
