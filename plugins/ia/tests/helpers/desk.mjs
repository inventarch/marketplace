// A small repository with a linked worktree, and a stand-in for the Codex
// program. Both are made at runtime. No network and no real Codex.
import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,join} from 'node:path';
import {program,windows} from '../../scripts/lib/codex-program.mjs';
import {watchBranches} from '../../scripts/lib/desk-git.mjs';
import {sandbox} from './fixtures.mjs';

export function put(root,name,text=''){
  const path=join(root,name);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,text);
  return path;
}
export function git(cwd,...args){
  const run=spawnSync('git',['-c','user.name=Test','-c','user.email=test@example.com','-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','core.hooksPath=none',...args],{cwd,encoding:'utf8'});
  if(run.status)throw Error('git '+args.join(' ')+': '+run.stderr);
  return run.stdout.trim();
}
export function checkout(t,within){
  const place=name=>{
    if(!within)return sandbox(t,name);
    const dir=realpathSync.native(mkdtempSync(join(within,name)));
    t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
    return dir;
  };
  const root=place('main-'),tree=join(place('tree-'),'work');
  git(root,'init','-q','-b','main');
  put(root,'.gitignore','dist/\nnode_modules/\n.env\n/temp/\n');
  for(const name of ['apps/a.js','apps/AGENTS.md','web/b.js','.ia/src/workspace.ia','.ia/src/desks.json'])put(root,name,'x\n');
  put(root,'.ia/bindings.json',JSON.stringify({format:1,bindings:{'delivery.*':{kit:'example/change-kit',capability:'edit'}}}));
  // Node, started under the name of Codex, takes "sandbox" for this script.
  put(root,'sandbox.js','');
  git(root,'add','.');
  git(root,'commit','-qm','first');
  git(root,'branch','colleague');
  git(root,'worktree','add','-q','-b','desk/work',tree);
  return {root,tree};
}
// What the runner does around a command of this conversation.
export function during(home,thread,root,work){
  // Two runs in one millisecond count as at the same time.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,3);
  const end=watchBranches(home,thread,root);
  work();
  return end();
}
// Each variable gets its first value back after the test.
const first={...process.env},value=name=>first[Object.keys(first).find(key=>key.toUpperCase()===name.toUpperCase())];
export function setEnv(t,values){
  const before=Object.fromEntries(Object.keys(values).map(name=>[name,value(name)]));
  const apply=list=>{for(const [name,value] of Object.entries(list))if(value===undefined)delete process.env[name];else process.env[name]=value};
  apply(values);
  t.after(()=>apply(before));
}
// Only Git, Node and the given folders are on the path, so a Codex on this
// computer takes no part.
export function onlyPath(t,...folders){
  setEnv(t,{PATH:[...folders,dirname(program('git',sandbox(t,'none-'))),dirname(process.execPath)].join(delimiter),LOCALAPPDATA:sandbox(t,'local-')});
}
export function standIn(t){
  const folder=sandbox(t,'codex-program-');
  if(windows)copyFileSync(process.execPath,join(folder,'codex.exe'));else symlinkSync(process.execPath,join(folder,'codex'));
  onlyPath(t,folder);
}
// It has no walls. "found" is what its self-check reports besides the two files
// that must be open, and undefined makes it fail.
export const behave=found=>`const {spawnSync}=require('node:child_process'),{readFileSync}=require('node:fs');
const args=process.argv.slice(2),command=args.slice(args.indexOf('--')+1),found=${JSON.stringify(found)??'undefined'};
if(!/probe-/.test(command[1]??''))process.exit(spawnSync(command[0],command.slice(1),{stdio:'inherit'}).status??1);
if(!found)process.exit(1);
const {read,add}=JSON.parse(readFileSync(command[2],'utf8'));
console.log('IA-PROBE '+JSON.stringify(['read:'+read[0],'write:'+add[0],...found]));`;
