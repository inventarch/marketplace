import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,isAbsolute,join,parse,relative,resolve,sep} from 'node:path';
import {settings} from './codex-bypass.mjs';

// The text of a shell command cannot show what the command does. So a desk may
// run any command only while Codex's own sandbox keeps every command away from
// keys, other folders and the rules. Codex records the sandbox of each turn in
// the conversation file. This reads the record and names the first gap.
const escape=path=>isAbsolute(path)||path==='..'||path.startsWith('..'+sep);
const within=(folder,path)=>!escape(relative(folder,path));
const stat=path=>lstatSync(path,{throwIfNoEntry:false});

// Codex denies files by pattern as well as by path: ** for folders, * and ?.
function matches(pattern,path){
  const slash=text=>text.replaceAll('\\','/');
  const source=slash(pattern).replace(/\*\*\/|\*|\?|[\^$.|+()[\]{}]/g,found=>({'**/':'(?:.*/)?','*':'[^/]*','?':'[^/]'})[found]??'\\'+found);
  return new RegExp('^'+source+'$',process.platform==='win32'?'i':'').test(slash(path));
}
const strength={read:1,write:2,deny:3};
// The entry with the longest path decides. Between equals, deny wins.
function access(entries,path){
  let length=-1,result;
  for(const {path:at,access:kind} of entries){
    if(at?.type==='glob_pattern'){
      if(kind==='deny'&&matches(at.pattern,path))return 'deny';
      continue;
    }
    const folder=at?.type==='path'?at.path:at?.value?.kind==='root'?parse(path).root:undefined;
    if(typeof folder!=='string'||!isAbsolute(folder)||!within(folder,path))continue;
    const size=resolve(folder).length;
    if(size>length||size===length&&strength[kind]>strength[result]){length=size;result=kind}
  }
  return result??'deny';
}

// Usual places of sign-ins under the home folder. Only existing ones count.
const keys=['.ssh','.aws','.azure','.kube','.gnupg','.docker/config.json','.netrc','_netrc','.npmrc','.pypirc','.git-credentials','.vault-token',
  '.config/gcloud','.config/gh',join('AppData','Roaming','gcloud'),join('AppData','Roaming','GitHub CLI'),'.terraform.d/credentials.tfrc.json',
  '.claude/.credentials.json','.claude.json','.gemini'];
function actual(path){
  try{return realpathSync.native(path)}catch{return path}
}

// The repository's Git folder. A linked worktree keeps it elsewhere.
function gitFolder(root){
  const at=join(root,'.git');
  if(!stat(at)?.isFile())return {folder:at};
  const own=resolve(root,/^gitdir: (.+)$/m.exec(readFileSync(at,'utf8'))[1].trim());
  const common=join(own,'commondir');
  return stat(common)?{folder:resolve(own,readFileSync(common,'utf8').trim()),common}:{folder:own};
}

// Codex can drop variables whose names hold KEY, SECRET or TOKEN, but only when
// its config says so. Another spelling of the setting counts as not set.
function dropsSecrets(home){
  let table;
  for(const line of readFileSync(join(home,'config.toml'),'utf8').split(/\r?\n/)){
    const head=/^\s*\[+\s*([^\]]+?)\s*\]+\s*(?:#.*)?$/.exec(line);
    if(head)table=head[1];
    else if(table==='shell_environment_policy'&&/^\s*ignore_default_excludes\s*=\s*false\s*(?:#.*)?$/.test(line))return true;
  }
  return false;
}

// Null when the sandbox holds. Otherwise the first gap, for the refusal.
export function sandboxGap(home,event,root,{env=process.env,user=homedir()}={}){
  try{
    if(event.agent_id)return 'a subagent runs this command';
    const now=settings(home,event.session_id);
    if(!now)return 'Codex has not recorded the sandbox of this conversation';
    const profile=now.permission_profile,files=profile?.file_system,entries=files?.entries;
    if(profile?.type!=='managed'||files?.type!=='restricted'||!Array.isArray(entries))return 'this conversation runs without a sandbox (full access)';
    // The hook is not told when a command asks to run outside the sandbox.
    if(now.approval_policy!=='never'&&now.approvals_reviewer!=='user')return 'a command can leave the sandbox without a person approving it';
    if(entries.some(e=>!Object.hasOwn(strength,e?.access)))return 'the recorded sandbox cannot be read';

    const git=gitFolder(root);
    for(const {path:at,access:kind} of entries){
      if(kind!=='write'||['tmpdir','slash_tmp'].includes(at?.value?.kind))continue;
      const path=at?.type==='path'&&isAbsolute(at.path)?at.path:undefined;
      if(!path)return 'the sandbox can write outside this repository';
      if(!within(root,path)&&!within(git.folder,path))return 'the sandbox can write to '+path;
    }
    const rules=['.ia','.codex','.claude','.agents'].map(name=>join(root,name));
    // A hook or a Git setting would run later, outside the sandbox.
    rules.push(join(git.folder,'hooks'),join(git.folder,'config'),...git.common?[git.common]:[]);
    for(const rule of rules)
      if(access(entries,rule)==='write'||entries.some(e=>e.access==='write'&&e.path?.type==='path'&&within(rule,e.path.path)))
        return 'the sandbox can write to '+rule;

    for(const name of ['.env','.env.local','a/.env','a/.env.local'])
      if(access(entries,join(root,name))!=='deny')return 'the sandbox can read '+name.replace('a/','')+' files in this repository';
    for(const place of [join(home,'auth.json'),...keys.map(name=>join(user,name))])
      if(stat(place)&&[place,actual(place)].some(path=>access(entries,path)!=='deny'||entries.some(e=>e.access!=='deny'&&e.path?.type==='path'&&within(path,e.path.path))))
        return 'the sandbox can read '+place;
    const name=Object.keys(env).find(name=>env[name]&&/KEY|SECRET|TOKEN/i.test(name));
    if(name&&!dropsSecrets(home))return 'commands can read '+name+' from the environment';
    return null;
  }catch{return 'the recorded sandbox cannot be read'}
}
