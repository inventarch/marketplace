import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {digest} from './workbench-source.mjs';

// Reads Git's own files. Starts no program.
export const gitText=path=>{try{return readFileSync(path,'utf8')}catch{return ''}};
// A linked worktree keeps most of its Git folder in the main checkout.
export function gitFolder(root){
  const at=join(root,'.git'),info=lstatSync(at);
  if(info.isDirectory())return {common:at};
  const target=/^gitdir: (.+)$/m.exec(readFileSync(at,'utf8'))?.[1];
  if(!info.isFile()||!target)throw Error('the Git folder cannot be read');
  const own=resolve(root,target.trim()),link=join(own,'commondir');
  if(!existsSync(link))return {common:own};
  const common=resolve(own,readFileSync(link,'utf8').trim());
  if(dirname(own)!==join(common,'worktrees'))throw Error('the Git folder cannot be read');
  return {common,tree:own};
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
const place=(home,thread,root)=>join(home,'ia-guard','branches',digest(JSON.stringify([root,thread]))+'.json');
const saved=(home,thread,root)=>{try{return JSON.parse(readFileSync(place(home,thread,root),'utf8'))}catch{return}};
export function noteBranches(home,thread,root){
  const path=place(home,thread,root);
  if(existsSync(path)||!existsSync(join(root,'.git')))return;
  const {common,tree}=gitFolder(root);
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  writeFileSync(path,JSON.stringify({start:headBranch(tree??common)??null,others:branches(common),published:[]}),{flag:'wx',mode:0o600});
}
export function deskBranches(home,thread,root){
  const note=saved(home,thread,root);
  return name=>!!note&&(name===note.start||!note.others.includes(name));
}
export const startedOn=(home,thread,root,name)=>saved(home,thread,root)?.start===name;
export const published=(home,thread,root,name)=>!!saved(home,thread,root)?.published.includes(name);
export function notePublished(home,thread,root,name){
  const note=saved(home,thread,root);
  if(note&&!note.published.includes(name))writeFileSync(place(home,thread,root),JSON.stringify({...note,published:[...note.published,name]}),{mode:0o600});
}
