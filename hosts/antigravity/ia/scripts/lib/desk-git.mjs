import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {digest} from './workbench-source.mjs';

// Reads Git's own files. Starts no program.
export const gitText=path=>{try{return readFileSync(path,'utf8')}catch{return ''}};
const same=(a,b)=>{try{return realpathSync.native(a)===realpathSync.native(b)}catch{return false}};
// A linked worktree keeps most of its Git folder in the main checkout. It can
// lie anywhere, but it must point to that folder and be listed there. A copy or
// a planted .git file would otherwise open another repository's Git folder.
export function gitFolder(root){
  const at=join(root,'.git'),info=lstatSync(at);
  if(info.isDirectory())return {common:at};
  const target=/^gitdir: (.+)$/m.exec(readFileSync(at,'utf8'))?.[1];
  if(!info.isFile()||!target)throw Error('the Git folder cannot be read');
  const own=resolve(root,target.trim()),link=join(own,'commondir');
  if(!existsSync(link)){
    // A submodule, for example. Its settings name the folder it belongs to.
    const back=/^\s*worktree\s*=\s*"?([^"\r\n]+?)"?\s*$/m.exec(gitText(join(own,'config')))?.[1];
    if(!back||!same(resolve(own,back),root))throw Error('the repository does not list this worktree');
    return {common:own};
  }
  const common=resolve(own,readFileSync(link,'utf8').trim());
  if(dirname(own)!==join(common,'worktrees'))throw Error('the Git folder cannot be read');
  const back=gitText(join(own,'gitdir')).trim();
  if(!back||!same(resolve(own,back),at))throw Error('the repository does not list this worktree');
  return {common,tree:own};
}
// Which checkout this is. Its Git folder stays when the worktree moves, and
// another repository or worktree at the same path has a different one.
export function checkoutId(root){
  const {common,tree}=gitFolder(root);
  return digest([common,tree??common].map(path=>{const {dev,ino,birthtimeNs}=lstatSync(path,{bigint:true});return [dev,ino,birthtimeNs].join(':')}).join('|'));
}
export const headBranch=folder=>/^ref: refs\/heads\/(.+)$/m.exec(gitText(join(folder,'HEAD')))?.[1].trim();
export function branches(common){
  const found=new Set([...gitText(join(common,'packed-refs')).matchAll(/^[0-9a-f]{40,64} refs\/heads\/(.+)$/gm)].map(match=>match[1].trim()));
  const walk=(dir,name)=>{
    for(const item of readdirSync(dir,{withFileTypes:true})){
      if(item.isDirectory())walk(join(dir,item.name),name+item.name+'/');
      else if(!item.name.endsWith('.lock'))found.add(name+item.name);
    }
  };
  try{walk(join(common,'refs','heads'),'')}catch{ /* no loose branch */ }
  return [...found];
}
// The branch that others build on. GitHub's own answer decides for publishing.
export function mainBranch(common){
  const named=/^ref: refs\/remotes\/origin\/(.+)$/m.exec(gitText(join(common,'refs','remotes','origin','HEAD')))?.[1].trim();
  if(named)return named;
  const all=branches(common);
  return ['main','master','trunk'].find(name=>all.includes(name))??'main';
}

// A conversation works on the branch that it found, and on branches made after
// that. Every other branch belongs to someone else. The first look counts, so
// a switch to another branch changes nothing.
const place=(home,thread,root)=>join(home,'ia-guard','branches',digest(JSON.stringify([checkoutId(root),thread]))+'.json');
const saved=(home,thread,root)=>{try{return JSON.parse(readFileSync(place(home,thread,root),'utf8'))}catch{return}};
export function noteBranches(home,thread,root){
  if(!existsSync(join(root,'.git')))return;
  const path=place(home,thread,root);
  if(existsSync(path))return;
  const {common,tree}=gitFolder(root);
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  writeFileSync(path,JSON.stringify({start:headBranch(tree??common)??null,others:branches(common),published:[]}),{flag:'wx',mode:0o600});
}
// A peer can check out a new branch after the initial snapshot. Read the
// current inventory for each permission plan and publish request.
export function deskBranchPolicy(home,thread,root){
  const note=saved(home,thread,root);
  const {common,tree}=gitFolder(root),foreign=new Set();
  if(tree)foreign.add(headBranch(common));
  const peers=join(common,'worktrees');
  if(existsSync(peers))for(const entry of readdirSync(peers)){
    const other=join(peers,entry);
    if(other!==tree)foreign.add(headBranch(other));
  }
  foreign.delete(undefined);
  const mine=name=>!!note&&!foreign.has(name)&&(name===note.start||!note.others.includes(name));
  return {foreign,mine};
}
export const deskBranches=(home,thread,root)=>deskBranchPolicy(home,thread,root).mine;
export const startedOn=(home,thread,root,name)=>saved(home,thread,root)?.start===name;
export const published=(home,thread,root,name)=>!!saved(home,thread,root)?.published.includes(name);
export function notePublished(home,thread,root,name){
  const note=saved(home,thread,root);
  if(note&&!note.published.includes(name))writeFileSync(place(home,thread,root),JSON.stringify({...note,published:[...note.published,name]}),{mode:0o600});
}
