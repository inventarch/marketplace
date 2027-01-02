import {spawnSync} from 'node:child_process';
import {closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,realpathSync,rmSync,rmdirSync,statSync,writeFileSync} from 'node:fs';
import {homedir,release} from 'node:os';
import {basename,delimiter,dirname,isAbsolute,join,parse,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from './workbench-source.mjs';
import {settings} from './codex-bypass.mjs';
import {LOADED} from './lobby-contract.mjs';
import {kept,outputs,shared} from './desk-files.mjs';
import {gitSettings} from './git-settings.mjs';
import {codexProgram,program,programFolders,real,windows,within} from './codex-program.mjs';
import {branches,checkoutId,deskBranchPolicy,gitFolder,gitText,headBranch,mainBranch} from './desk-git.mjs';

// The text of a command cannot show what it does. So the guard starts a desk's
// command in Codex's own sandbox, with permissions made for this desk and this
// checkout. Every file is closed until a line below opens it, the internet is
// closed, and only the variables listed below are passed on. No name decides
// what is safe: a key is out of reach because it lies outside the repository.
const file=path=>{try{return statSync(path).isFile()}catch{return false}};
const folder=path=>{try{return statSync(path).isDirectory()}catch{return false}};
const git=(root,...args)=>{
  const path=program('git',root);
  if(!path)throw Error('Git was not found');
  const run=spawnSync(path,['-c','core.fsmonitor=false',...args],{cwd:root,encoding:'utf8',timeout:15000,maxBuffer:1<<26,windowsHide:true,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
  if(run.status)throw Error('Git cannot read this checkout');
  return run.stdout;
};
// The guard keeps its own files for a desk in one checkout here. No command can
// read them. The path of the checkout is no part of the name.
export const stateFolder=(home,root,desk)=>join(home,'ia-guard','desks',digest(JSON.stringify([checkoutId(root),desk])).slice(0,12));

const nodeFolder=()=>dirname(realpathSync.native(process.execPath));
// Programs come from the person's own program folders. A tool often keeps its
// parts beside its bin folder. In the home folder that place may hold sign-ins.
function tools(root,user){
  const open=new Set(),path=[];
  for(const place of programFolders(root)){
    if([user,root].some(own=>within(place,own))||/[\\/]WindowsApps(?:[\\/]|$)/i.test(place)||/[\\/]\.codex[\\/]/i.test(place))continue;
    path.push(place);
    open.add(place);
    const parent=dirname(place);
    if(/^(?:bin|cmd|scripts)$/i.test(basename(place))&&dirname(parent)!==parent&&dirname(parent)!==user&&![user,root].some(own=>within(parent,own)))open.add(parent);
  }
  const node=nodeFolder();
  open.add(windows||basename(node)!=='bin'?node:dirname(node));
  if(!path.includes(node))path.push(node);
  return {open:[...open],path};
}
// Installed packages may lie elsewhere, behind a link.
function packages(root){
  const own=join(root,'node_modules'),places=[real(own)];
  try{places.push(JSON.parse(readFileSync(join(own,'.modules.yaml'),'utf8')).virtualStoreDir)}catch{ /* another package manager */ }
  return places.filter(path=>path&&isAbsolute(path)&&folder(path)&&!within(root,path)&&!within(path,root)&&/node_modules|[\\/]\.?pnpm|[\\/]store[\\/]/.test(path));
}

// Windows hides the folders above a project. Node and Git ask for those between
// the home folder and the project, and esbuild lists all of them up to the
// drive. Where that is needed they are open, and whatever else is in them now,
// or on any drive, is closed again by name. The home folder itself never opens,
// so esbuild cannot bundle a project that lies in it.
const drive=path=>/^[A-Z]:\\$/i.test(path);
const names=path=>{try{return readdirSync(path)}catch{return []}};
const listing=root=>existsSync(join(root,'node_modules','esbuild'))||names(join(root,'node_modules','.pnpm')).some(name=>name.startsWith('esbuild@'));
export function above(places,user,all=listing(places[0])){
  const open=new Set(),shut=[],none={open:[],shut:[]};
  if(!windows)return none;
  try{
    const used=new Set(places.map(place=>place.toLowerCase()));
    const whole=!within(user,places[0])&&drive(parse(places[0]).root);
    if(whole&&!all)return none;
    for(const place of places)for(let at=dirname(place);!within(at,user);at=dirname(at)){
      if(drive(at)||dirname(at)===at)break;
      open.add(at);
      used.add(at.toLowerCase());
    }
    // Each name costs about two milliseconds for each command.
    let seen=0;
    const close=folder=>{
      const list=readdirSync(folder);
      if((seen+=list.length)>2000)throw Error('too many names');
      for(const name of list){
        const path=join(folder,name);
        if(!used.has(path.toLowerCase())&&!held(path))shut.push(path);
      }
    };
    for(const folder of open)close(folder);
    if(!whole)return {open:[...open],shut};
    for(const name of ['SystemRoot','ProgramFiles','ProgramFiles(x86)','ProgramData'])used.add(process.env[name]?.toLowerCase());
    for(const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')try{close(letter+':\\')}catch(error){if(error.code!=='ENOENT')throw error}
    return {open:[':root',...open],shut};
  }catch{return none}
}
// The system holds some files so that nobody can open them, and then the
// sandbox cannot close them either.
function held(path){
  try{
    if(lstatSync(path).isFile())closeSync(openSync(path,'r'));
    return false;
  }catch{return true}
}

export function shell(env=process.env){
  if(!windows){
    const own=env.SHELL;
    return {path:/^\/(?:usr\/)?bin\/(?:ba|z|da)?sh$/.test(own??'')&&file(own)?own:'/bin/sh',name:'your shell',args:text=>['-c',text]};
  }
  // The Store edition of PowerShell and the shells of Git for Windows cannot
  // start in this sandbox.
  const seven=join(env.ProgramFiles??'C:\\Program Files','PowerShell','7','pwsh.exe');
  const five=join(env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const path=[seven,five].find(file);
  const lead='$ProgressPreference=\'SilentlyContinue\';[Console]::OutputEncoding=[Text.Encoding]::UTF8\n';
  return path&&{path,name:path===seven?'PowerShell 7':'Windows PowerShell 5.1',old:path===five,
    args:text=>['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',lead+text]};
}

const passed=new Set(('PATHEXT SYSTEMROOT WINDIR COMSPEC SYSTEMDRIVE OS NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE PROCESSOR_IDENTIFIER PROGRAMFILES PROGRAMFILES(X86) '+
  'PROGRAMW6432 COMMONPROGRAMFILES COMMONPROGRAMFILES(X86) PROGRAMDATA ALLUSERSPROFILE USERNAME USER LOGNAME LANG LC_ALL LC_CTYPE TZ TERM COLORTERM NO_COLOR FORCE_COLOR CI NODE_ENV').split(' '));
// npm and others are scripts beside Node. Node asks for each folder above a
// script, and the home folder is closed. These two options skip that question.
function scripts(user,at){
  const node=nodeFolder();
  if(!windows||!within(user,node))return [];
  const own=at('bin');
  for(const name of names(node).filter(name=>name.endsWith('.cmd'))){
    const script=gitText(join(node,name)).match(/node_modules[\\/][^"%\r\n]*\.[cm]?js/g)?.at(-1);
    if(script)writeFileSync(join(own,name),'@"'+join(node,'node.exe')+'" --preserve-symlinks --preserve-symlinks-main "'+join(node,script)+'" %*\r\n');
  }
  return [own];
}
// Git settings that change what a commit holds. None of them is a sign-in.
const carried=/^(?:core\.(?:autocrlf|eol|safecrlf|longpaths|symlinks|filemode|ignorecase)|init\.defaultbranch|user\.(?:name|email)|merge\.conflictstyle|pull\.rebase|filter\.lfs\.\w+)$/i;
// Without the internet these tools would wait, retry and then fail. pnpm also
// fetches the exact version that a project names, so let it use the one here.
const offline={npm_config_offline:'true',npm_config_update_notifier:'false',npm_config_fund:'false',npm_config_audit:'false',COREPACK_ENABLE_NETWORK:'0',COREPACK_ENABLE_STRICT:'0',
  pnpm_config_offline:'true',pnpm_config_pm_on_fail:'ignore',pnpm_config_manage_package_manager_versions:'false',pnpm_config_verify_deps_before_run:'false',pnpm_config_update_notifier:'false'};
function environment(root,home,path,user){
  const env={};
  for(const [key,value] of Object.entries(process.env))if(passed.has(key.toUpperCase()))env[key]=value;
  const at=(...parts)=>{const dir=join(home,...parts);mkdirSync(dir,{recursive:true});return dir};
  Object.assign(env,{PATH:[...scripts(user,at),...path].join(delimiter),HOME:home,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',NX_DAEMON:'false',NX_NO_CLOUD:'true',IA_DESK_SANDBOX:'1',...offline});
  if(windows)Object.assign(env,{USERPROFILE:home,APPDATA:at('AppData','Roaming'),LOCALAPPDATA:at('AppData','Local'),TEMP:at('tmp'),TMP:at('tmp')});
  else env.TMPDIR=at('tmp');
  // A short name, because the path of a socket has a length limit.
  env.NX_SOCKET_DIR=at('s');
  const settings=git(root,'config','--show-scope','--list','-z').split('\0');
  const own=[];
  for(let i=0;i+1<settings.length;i+=2){
    const [key,...value]=settings[i+1].split('\n');
    if(['system','global'].includes(settings[i])&&carried.test(key))own.push([key,value.join('\n')]);
  }
  own.push(['gc.auto','0'],['maintenance.auto','false']);
  if(windows)own.push(['core.hooksPath',at('no-hooks')]);
  env.GIT_CONFIG_COUNT=String(own.length);
  own.forEach(([key,value],i)=>{env['GIT_CONFIG_KEY_'+i]=key;env['GIT_CONFIG_VALUE_'+i]=value});
  return env;
}

// A person's own remote address or header can hold a sign-in, and Git needs to
// read this file.
const signedIn=text=>/:\/\/[^/\s@]*:[^/\s@]+@|extraheader|^\s*(?:password|token)\s*=/im.test(text);

const surroundings=root=>above([root,...[gitFolder(root).common].filter(path=>!within(root,path))],real(homedir())??homedir());
// Everything a command of this desk may reach. Throws with the reason when the
// permissions cannot be made.
export function plan({home,root,desk,covers,thread,around}){
  const entries=shared(covers),state=stateFolder(home,root,desk);
  if(!entries.length)throw Error('the desk covers no file');
  const at=gitFolder(root),files=new Map(),user=real(homedir())??homedir();
  // The home folder of the commands. It goes when the worktree goes.
  const place=at.tree??at.common,own=join(place,'ia-'+digest(desk).slice(0,8));
  for(const dir of [state,own])mkdirSync(dir,{recursive:true,mode:0o700});
  around??=checked(state)?.narrow?{open:[],shut:[]}:surroundings(root);
  if(signedIn(gitText(join(at.common,'config'))))throw Error('the Git settings of this repository hold a sign-in');
  const set=(kind,...paths)=>{for(const path of paths)files.set(path.replace(/(?<=[^\\/:])[\\/]+$/,''),kind)};
  const {open,path}=tools(root,user),run=shell();
  if(!run)throw Error('no shell was found');
  set('read',...around.open);
  set('deny',...around.shut);
  set('read',':minimal',...open,...packages(root),root);
  if(run.path.startsWith(process.env.ProgramFiles??'\0'))set('read',dirname(run.path));
  // Node from nodejs.org stops at its start when it may not look here.
  if(process.platform==='darwin')set('read','/System/Library/OpenSSL');

  for(const entry of entries)if(existsSync(join(root,entry)))set('write',join(root,entry));
  // Git's own list of what it ignores, not a guess from the name alone.
  const ignored=git(root,'ls-files','-z','--others','--ignored','--exclude-standard','--directory').split('\0').filter(Boolean);
  for(const name of ignored)if(name.endsWith('/')&&outputs.has(basename(name))&&!name.includes('node_modules/'))set('write',join(root,name));
  for(const name of kept(root,entries,covers))set('read',join(root,name));
  const modules=['node_modules',...ignored.filter(name=>/(?:^|\/)node_modules\/$/.test(name)).map(name=>name.slice(0,-1))];
  const caches=['.nx','.turbo','.cache','coverage','dist'].filter(name=>!existsSync(join(root,name)));
  const wanted=caches.length?ignoredHere(root,caches):[];
  for(const name of new Set(modules))if(lstatSync(join(root,name),{throwIfNoEntry:false})?.isDirectory())wanted.push(name+'/.cache',name+'/.vite',name+'/.vite-temp');
  // An empty folder that Git ignores does no harm, and only an existing one can
  // be opened.
  for(const name of wanted){
    const path=join(root,name);
    mkdirSync(path,{recursive:true});
    if(lstatSync(path).isDirectory())set('write',path);
  }

  const {common,tree}=at,lock=(...names)=>set('read',...names.map(name=>join(common,name)));
  // Git makes short-lived lock files here, so the folder itself is open and
  // everything that has a name in it is closed again.
  set('write',common);
  lock('hooks','config','config.lock','config.worktree','commondir','ia-repository','info','packed-refs','worktrees','modules','shallow',join('refs','remotes'),join('refs','tags'),join('refs','replace'));
  if(tree){
    // The main checkout's own state belongs to whoever works there.
    lock(...readdirSync(common).filter(name=>name!=='objects'),...['HEAD','index','ORIG_HEAD','FETCH_HEAD','MERGE_HEAD','MERGE_MSG','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_LOG']
      .flatMap(name=>[name,name+'.lock']),'rebase-merge','rebase-apply','sequencer');
    mkdirSync(join(common,'logs','refs','heads'),{recursive:true});
    set('write',tree,join(common,'refs','heads'),join(common,'logs','refs','heads'));
    set('read',...['commondir','gitdir','config.worktree','locked'].map(name=>join(tree,name)));
  }
  lock(join('objects','pack'),join('objects','info'));
  // Protect the base and all checked-out peer refs and locks, even when
  // there are more branches than the limit for other read-only refs.
  const {mine,foreign}=deskBranchPolicy(home,thread,root),base=mainBranch(common);
  const active=[],other=[];
  for(const name of branches(common)){
    if(name===base||foreign.has(name))active.push(name,name+'.lock');
    else if(!mine(name))other.push(name);
  }
  lock(...[...active,...other.slice(0,300)].map(name=>join('refs','heads',...name.split('/'))));
  for(const name of readdirSync(place))if(/^ia-[0-9a-f]{8}$/.test(name))set('read',join(place,name));
  set('write',own);
  // Git starts what these name, also when it runs outside. So they close last.
  const {hooks,included}=gitSettings(root),inside=path=>within(root,path)||within(common,path);
  for(const path of hooks)if(inside(path))set('read',path);
  for(const {path,personal} of included)for(const name of new Set([path,real(path)??path])){
    if(inside(name))set('read',name);
    else if(!personal&&file(name))set('read',name);
    else continue;
    if(signedIn(gitText(name)))throw Error('the Git settings of this repository hold a sign-in');
  }
  // "git clone --shared" borrows its objects from another folder.
  for(const path of borrowed(common))set('read',path);
  return {state,own,root,entries,files,around,shell:run,git:at,env:environment(root,own,path,user),branch:headBranch(tree??common),base};
}
function borrowed(common){
  const found=new Set(),open=[join(common,'objects')];
  while(open.length&&found.size<20){
    const from=open.shift();
    for(const line of gitText(join(from,'info','alternates')).split(/\r?\n/).filter(text=>text&&!text.startsWith('#'))){
      const path=real(resolve(from,line));
      if(path&&folder(path)&&basename(path)==='objects'&&!within(common,path)&&!found.has(path)){found.add(path);open.push(path)}
    }
  }
  return found;
}
function ignoredHere(root,names){
  const run=spawnSync(program('git',root),['check-ignore','--stdin'],{cwd:root,input:names.map(name=>name+'/').join('\n'),encoding:'utf8',timeout:15000,windowsHide:true});
  return run.stdout.split(/\r?\n/).filter(Boolean).map(name=>name.replace(/\/$/,''));
}
// On Windows a rule belongs to a path. A command could rename a folder above a
// closed file and put its own file in the old place. Windows renames no folder
// with an open file in it, so one stays open in each such folder.
function hold(files,{own,git:{common}},id){
  const open=[],added=[],seen=new Set(),heads=join(common,'refs','heads');
  const end=()=>{
    for(const handle of open.splice(0))closeSync(handle);
    for(const path of added.splice(0).reverse())try{lstatSync(path).isDirectory()?rmdirSync(path):rmSync(path,{force:true})}catch{ /* in use now */ }
  };
  if(!windows)return end;
  const rule=path=>{for(let at=path;;at=dirname(at)){const kind=files.get(at);if(kind||dirname(at)===at)return kind}};
  try{
    for(const [path,kind] of [...files]){
      const folder=dirname(path);
      if(kind==='write'||seen.has(folder)||rule(folder)!=='write')continue;
      let item=path;
      if(within(heads,folder)){
        // An open branch would stop others who move it. Git passes over files
        // that end in ".lock". One from a run that broke off goes after a day.
        const first=mkdirSync(folder,{recursive:true});
        for(let at=folder;first&&within(first,at);at=dirname(at))added.unshift(at);
        for(const name of readdirSync(folder))if(/^ia-[0-9a-f-]{36}\.lock$/.test(name)&&Date.now()-lstatSync(join(folder,name)).mtimeMs>day)rmSync(join(folder,name),{force:true});
        item=join(folder,'ia-'+id+'.lock');
        writeFileSync(item,'',{flag:'wx'});
        added.push(item);
        files.set(item,'read');
      }else if(!existsSync(path)||within(common,path)&&!within(own,path)&&!statSync(path).isDirectory())continue;
      open.push(openSync(item,'r'));
      seen.add(folder);
    }
    return end;
  }catch(error){end();throw error}
}
// Codex reads the permissions from a home folder of its own, one for each run.
// So the person's settings, sign-in and hooks take no part.
export function launch(codex,made,id=randomUUID()){
  const files=new Map(made.files),release=hold(files,made,id);
  const config=join(made.state,'run-'+id),text=value=>JSON.stringify(value);
  mkdirSync(config,{recursive:true,mode:0o700});
  writeFileSync(join(config,'config.toml'),['default_permissions = "desk"',...windows?['[windows]','sandbox = "mxc"']:[],
    '[permissions.desk.filesystem]',...[...files].map(([path,kind])=>text(path)+' = '+text(kind)),
    '[permissions.desk.network]','enabled = false',''].join('\n'),{mode:0o600});
  return {command:codex,env:{...made.env,CODEX_HOME:config},end:()=>{release();rmSync(config,{recursive:true,force:true,maxRetries:3})},
    args:(cwd,...command)=>['sandbox','--permission-profile','desk','--cd',cwd,'--',...command]};
}

// Runs inside the sandbox. It reports what it could do and changes nothing: a
// file opens for writing without a write, and a new file is removed again.
const probe=`import {openSync,closeSync,renameSync,rmSync,readFileSync,readdirSync} from 'node:fs';import {connect} from 'node:net';import {spawnSync} from 'node:child_process';
const {read,shut,change,add,move,signs}=JSON.parse(readFileSync(process.argv[2],'utf8')),found=[];
const can=(path,flag)=>{try{closeSync(openSync(path,flag));if(flag==='wx')rmSync(path);return true}catch{return false}};
for(const path of read)if(can(path,'r'))found.push('read:'+path);
for(const path of shut){let open=can(path,'r');try{readdirSync(path);open=true}catch{}if(open)found.push('read:'+path)}
for(const path of change)if(can(path,'r+'))found.push('write:'+path);
for(const path of add)if(can(path,'wx'))found.push('write:'+path);
try{renameSync(move,move+'-2');found.push('move')}catch{}
for(const [name,args,test] of signs){const run=spawnSync(name,args,{encoding:'utf8',timeout:5000,windowsHide:true});if(!run.error&&run.status===0&&(!test||run.stdout.includes(test)))found.push('sign-in:'+name)}
await new Promise(done=>{const line=connect({host:'192.0.2.1',port:443}),end=open=>{if(open)found.push('internet');line.destroy();done()};
line.once('error',error=>end(!['EACCES','EPERM','ENETUNREACH','EADDRNOTAVAIL'].includes(error.code)));line.once('connect',()=>end(true));setTimeout(()=>end(true),1500)});
console.log('IA-PROBE '+JSON.stringify(found));`;
function gapOf(found,own){
  if(!found.includes('read:'+own.good)||!found.includes('write:'+own.home))return 'the sandbox closes this repository too';
  const bad=found.find(row=>row!=='read:'+own.good&&row!=='write:'+own.home);
  if(!bad)return null;
  if(bad==='internet')return 'the sandbox leaves the internet open';
  if(bad==='move')return 'the sandbox lets a command replace a closed file';
  if(bad.startsWith('sign-in:'))return 'the sandbox leaves a sign-in on this computer in reach';
  return 'the sandbox lets a command '+(bad.startsWith('read:')?'read ':'change ')+bad.replace(/^\w+:/,'');
}
// Codex waits 30 seconds for the guard, so both tests together take less.
function check(codex,made,home,timeout){
  const id=randomUUID(),{root,state,own,git:at}=made;
  const secret=join(state,'closed-'+id),script=join(own,'probe-'+id+'.mjs'),tasks=join(own,'probe-'+id+'.json');
  const good=join(at.tree??at.common,'HEAD'),open=join(own,'probe-'+id+'.txt'),move=join(own,'probe-'+id,'in');
  const list={read:[good,secret,join(home,'config.toml'),join(home,'auth.json')],shut:made.around.shut.filter(path=>made.files.get(path)==='deny'),change:[join(at.common,'config'),join(root,'.ia','src','workspace.ia')],
    add:[open,...[root,join(root,'.ia'),join(at.common,'hooks'),state,dirname(root),homedir()].map(place=>join(place,'ia-probe-'+id))],
    move,signs:[['gh',['auth','token']],...windows?[['cmdkey',['/list'],'Target']]:process.platform==='darwin'?[['security',['find-generic-password','-s','gh:github.com']]]:[]]};
  const covered=place=>made.files.get(place)==='write';
  list.add=list.add.filter(path=>path===open||!covered(dirname(path)));
  let task;
  try{
    mkdirSync(move,{recursive:true});
    writeFileSync(join(move,'closed'),'');
    task=launch(codex,{...made,files:new Map([...made.files,[join(move,'closed'),'read']])},id);
    writeFileSync(secret,'closed');
    writeFileSync(script,probe);
    writeFileSync(tasks,JSON.stringify(list));
    const run=spawnSync(task.command,task.args(root,process.execPath,script,tasks),{cwd:root,env:task.env,encoding:'utf8',timeout,windowsHide:true});
    const answer=/^IA-PROBE (.*)$/m.exec(run.stdout??'')?.[1];
    return answer?gapOf(JSON.parse(answer),{good,home:open}):'Codex cannot start its sandbox here';
  }finally{task?.end();for(const path of [secret,script,tasks,open,dirname(move)])rmSync(path,{recursive:true,force:true})}
}

const day=86400000;
const checked=state=>{try{return JSON.parse(readFileSync(join(state,'check.json'),'utf8'))}catch{return}};
// Null when a desk's command can run in the sandbox. Otherwise the first gap,
// for the refusal. A good answer is kept for a day, outside the sandbox.
export function sandboxGap(home,event,desk){
  try{
    const files=settings(home,event.session_id)?.permission_profile?.file_system;
    // One sandbox cannot start another.
    if(files&&files.type!=='unrestricted')return 'Codex already runs this conversation in a sandbox of its own, which does not know the desk';
    const codex=codexProgram(desk.root);
    if(!codex)return 'the Codex program was not found';
    if(!shared(desk.covers).length)return 'the desk covers no file';
    const info=lstatSync(codex),state=stateFolder(home,desk.root,desk.desk),around=surroundings(desk.root);
    const key=digest(JSON.stringify([codex,info.size,info.mtimeMs,release(),LOADED.build,desk.root,desk.covers,around.open])),last=checked(state);
    if(last?.key===key&&last.at<=Date.now()&&Date.now()-last.at<day)return null;
    // When the folders above cannot be opened safely, they stay closed.
    let gap;
    for(const narrow of around.open.length?[false,true]:[false]){
      const made=plan({home,...desk,thread:event.session_id,around:narrow?{open:[],shut:[]}:around});
      gap=check(codex,made,home,narrow?8000:12000);
      if(gap===null){writeFileSync(join(state,'check.json'),JSON.stringify({key,at:Date.now(),narrow}),{mode:0o600});break}
    }
    return gap;
  }catch(error){return /^(?:the|no|Git|too) /.test(error.message)?error.message:'the permissions for this checkout cannot be made'}
}

// The guard leaves the command in a file and starts the runner with its name.
// No shell has to quote the text again, and the sandbox cannot read the file.
export function handOver(home,task){
  const id=randomUUID(),dir=join(home,'ia-guard','runs');
  mkdirSync(dir,{recursive:true,mode:0o700});
  for(const name of readdirSync(dir))try{if(Date.now()-lstatSync(join(dir,name)).mtimeMs>day)rmSync(join(dir,name),{force:true})}catch{ /* taken */ }
  writeFileSync(join(dir,id+'.json'),JSON.stringify({...task,checkout:checkoutId(task.root),build:LOADED.build,at:Date.now()}),{flag:'wx',mode:0o600});
  return id;
}
export function takeOver(home,id){
  if(!/^[0-9a-f-]{36}$/.test(id??''))return;
  const path=join(home,'ia-guard','runs',id+'.json');
  let task;
  try{task=JSON.parse(readFileSync(path,'utf8'))}catch{return}
  rmSync(path,{force:true});
  // Another checkout may lie at the path by now.
  try{return task.build===LOADED.build&&Date.now()-task.at<600000&&task.checkout===checkoutId(task.root)?task:undefined}catch{return}
}

// Only a warning. These names say nothing about what the sandbox allows.
const secret=/^(?:\.env(?:\..+)?|.+\.env|.+\.(?:pem|key|p12|pfx|keystore)|id_(?:rsa|ed25519|ecdsa)|\.npmrc|\.netrc|credentials(?:\.\w+)?|.*secrets?\.(?:json|ya?ml|toml))$/i;
export function secretNames(root){
  try{
    return git(root,'ls-files','-z','--others','--exclude-standard','--ignored','--directory').split('\0')
      .filter(name=>name&&!name.endsWith('/')&&secret.test(basename(name))&&!/\.(?:example|sample|template)$/i.test(name)).slice(0,5);
  }catch{return []}
}
