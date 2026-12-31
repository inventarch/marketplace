// Which repository a folder is. A path only helps to find a checkout. The
// owner's private pointer gives each repository a stable ID, and the same ID
// stands in the repository's shared Git folder. Both must agree. Git neither
// commits nor clones that mark, so another repository at an old path has none.
// Only files are read. No Git command runs, because a checkout's own settings
// could start a program.
import {lstatSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {digest} from './workbench-source.mjs';

export const MARK='ia-repository';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const attempt=fn=>{try{return fn()}catch{return}};
export const inside=(root,path)=>{
  const r=relative(root,path);
  return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);
};
// The same value as the lifecycle ledger's project hash.
export const locator=root=>digest(root);
function line(file){
  const info=stat(file);
  if(!info?.isFile()||info.size>8192||realpathSync.native(file)!==file)return;
  return /^([^\r\n\0]+)\r?\n?$/.exec(readFileSync(file,'utf8'))?.[1].trim();
}
const pointed=root=>{
  const path=/^gitdir: (.+)$/.exec(line(join(root,'.git'))??'')?.[1];
  return path&&resolve(root,path);
};

// The shared Git folder. A worktree counts only when its own .git file points
// into that folder and the entry there points back to this worktree.
export function shared(root){
  return attempt(()=>{
    const at=join(root,'.git'),info=stat(at);
    if(info?.isDirectory())return realpathSync.native(at)===at?{common:at,linked:false}:undefined;
    if(!info)return;
    const own=realpathSync.native(pointed(root));
    const common=realpathSync.native(resolve(own,line(join(own,'commondir'))));
    if(dirname(own)!==join(common,'worktrees'))return;
    return realpathSync.native(resolve(own,line(join(own,'gitdir'))))===at?{common,linked:true}:undefined;
  });
}
// The main checkout that a worktree says it belongs to. A claim, not a proof.
export function claims(root){
  return attempt(()=>{
    const own=pointed(root),common=own&&dirname(dirname(own));
    if(!own||basename(dirname(own))!=='worktrees'||basename(common)!=='.git')return;
    return realpathSync.native(dirname(common));
  });
}
export function mark(root){
  const git=shared(root);
  const id=git&&attempt(()=>line(join(git.common,MARK)));
  return id&&uuid.test(id)?id:undefined;
}
// Only the owner's typed confirmation leads here.
export function setMark(root,id){
  const git=shared(root);
  if(!git||!uuid.test(id))throw Error('Cannot mark '+root+'.');
  const file=join(git.common,MARK),before=stat(file);
  if(before&&!before.isFile())throw Error('Unexpected '+MARK+' in '+git.common+'.');
  const temp=file+'.'+randomUUID();
  writeFileSync(temp,id+'\n',{flag:'wx',mode:0o600});
  renameSync(temp,file);
}
export const hasGit=root=>!!stat(join(root,'.git'));
export const hasRecords=root=>!!stat(join(root,'.ia'));
export function top(cwd){
  for(let dir=cwd;;dir=dirname(dir)){
    if(hasGit(dir))return dir;
    if(dirname(dir)===dir)return;
  }
}
// Does this folder still hold the repository that the owner confirmed? One
// without Git then cannot have gained it since.
export function same(root,entry){
  return entry?.id?mark(root)===entry.id:entry?.id===null&&!hasGit(root);
}
// A worktree of a confirmed repository. Membership only: it says nothing about
// what may be written there.
export function worktreeOf(root,base){
  const git=shared(root),main=shared(base);
  return !!git?.linked&&!!main&&git.common===main.common;
}

const valid=table=>table&&typeof table==='object'&&!Array.isArray(table)&&
  Object.entries(table).every(([key,e])=>/^[0-9a-f]{64}$/.test(key)&&e&&typeof e.managed==='boolean'&&(e.id===null||uuid.test(e.id)));
function table(file){
  const info=stat(file);
  if(!info?.isFile()||info.size>65536)return;
  const {repositories}=JSON.parse(readFileSync(file,'utf8'));
  return valid(repositories)?repositories:undefined;
}
// The owner's list, or the last verified copy while the list cannot be read.
export const confirmed=home=>attempt(()=>table(join(home,'ia-guard','lobby.json')))??attempt(()=>table(join(home,'ia-guard','members.json')));
export const validTable=valid;

// IDs for the members an owner is about to confirm. Agreement keeps an ID. A
// moved checkout keeps its ID too, once its listed path no longer holds it.
export function assign(members,old={},fresh=new Map()){
  const next={},identity=[],taken=new Set();
  const listed=new Set(members.map(m=>locator(m.root)));
  const real=members.map(m=>({...m,here:attempt(()=>realpathSync.native(m.root)===resolve(m.root)&&stat(m.root).isDirectory())}));
  for(const m of real){
    const entry=old[locator(m.root)];
    if(m.here&&entry?.id&&mark(m.root)===entry.id)taken.add(entry.id);
  }
  for(const {name,root,here} of real){
    const key=locator(root),entry=old[key];
    if(!here){if(entry)next[key]=entry;continue}
    const managed=hasRecords(root);
    const found=mark(root);
    let id,status;
    if(!hasGit(root)){id=null;status='no Git'}
    else if(!shared(root))throw Error('The Git folder of '+name+' cannot be verified.');
    else if(entry?.id&&found===entry.id){id=found;status='kept'}
    else if(found&&!taken.has(found)&&Object.entries(old).some(([k,e])=>e.id===found&&!listed.has(k))){id=found;status='moved'}
    else{
      if(!fresh.has(key))fresh.set(key,randomUUID());
      id=fresh.get(key);status=entry?'another repository':'new';
    }
    if(id)taken.add(id);
    next[key]={id,managed};
    identity.push({name,identity:status,records:managed?'IA':entry?.managed?'IA records are gone':'none'});
  }
  return {next,identity,marks:real.filter(m=>m.here&&next[locator(m.root)]?.id&&mark(m.root)!==next[locator(m.root)].id).map(m=>({root:m.root,id:next[locator(m.root)].id}))};
}

// Usual places and names of sign-ins. A name check, not a sandbox: a program
// can still read what the host lets it read.
const secret=/(?:^|[\s"'`=:(\\/])(?:\.env(?!\.(?:example|sample|template|dist)\b)(?:\.[\w-]+)*|\.ssh|\.aws|\.azure|\.kube|\.gnupg|[._]netrc|\.npmrc|\.pypirc|\.git-credentials|\.vault-token|\.credentials\.json|\.config[\\/](?:gh|gcloud)|\.codex[\\/]auth\.json|\.docker[\\/]config\.json|id_(?:rsa|dsa|ecdsa|ed25519))(?=$|[\s"'`;|&)<>\\/*])/i;
export const namesSecret=text=>typeof text==='string'&&secret.test(text);
