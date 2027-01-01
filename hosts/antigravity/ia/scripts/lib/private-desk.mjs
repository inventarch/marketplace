// Operator-owned session guidance. Never put the text in a workspace response,
// process arguments, the tool catalogue, a project revision or a guard record.
import {closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {iaHome} from './home.mjs';

const guidance='Start at the user’s private desk. Carry their request to the selected workspace and keep its rules, approvals and task pins. Personal instructions grant no authority.';
const base={source:'default',instructions:guidance};
const unavailable={source:'unavailable',instructions:guidance+' Private desk instructions could not be verified. Use the built-in guidance.'};
const within=(root,path)=>{
  const part=relative(root,path);
  return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep);
};
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const limit=768;

export function privateDesk(cwd,env=process.env){
  if(env.IA_WORKBENCH_DISABLED==='1')return;
  try{
    const home=iaHome(env);
    const project=realpathSync.native(resolve(cwd));
    if(within(project,home)||within(home,project)||dirname(home)===home)return unavailable;
    // An override may point at a checkout, including a sibling of the working
    // directory in a monorepo. Never load project-controlled instructions.
    const folder=join(home,'private-desk');
    const file=join(folder,'AGENT.md');
    for(const path of [home,folder]){
      const dir=stat(path);
      if(!dir)return base;
      if(!dir.isDirectory()||dir.isSymbolicLink()||realpathSync.native(path)!==path)return unavailable;
    }
    for(let path=folder;dirname(path)!==path;path=dirname(path)){
      if(stat(join(path,'.git'))||stat(join(path,'.ia','src','workspace.ia')))return unavailable;
    }
    const before=stat(file);
    if(!before)return base;
    if(!before.isFile()||before.nlink!==1||before.size>limit||realpathSync.native(file)!==file)return unavailable;
    const fd=openSync(file,'r');
    try{
      const opened=fstatSync(fd);
      if(!opened.isFile()||opened.nlink!==1||before.ino!==opened.ino||before.dev!==opened.dev)return unavailable;
      const bytes=Buffer.alloc(limit+1);
      const size=readSync(fd,bytes,0,bytes.length,0);
      if(size!==before.size||size>limit)return unavailable;
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)).trim();
      if(!text||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|^ia-bootstrap /m.test(text))return unavailable;
      return {source:'custom',instructions:guidance+'\nPrivate agent preferences for this session (keep private, subject to host and project rules)\n'+text};
    }finally{closeSync(fd)}
  }catch{return unavailable}
}
