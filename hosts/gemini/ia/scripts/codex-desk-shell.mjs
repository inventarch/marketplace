#!/usr/bin/env node
// Starts one desk command in the sandbox. The guard puts this program in place
// of the command, so the shell that starts it never sees the command itself.
import {spawn,spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,isAbsolute,join,relative,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {codexProgram,program,windows,within} from './lib/codex-program.mjs';
import {launch,plan,takeOver} from './lib/codex-sandbox.mjs';
import {hidden,kept,reserved} from './lib/desk-files.mjs';
import {watchBranches} from './lib/desk-git.mjs';
import {strays} from './lib/codex-publish.mjs';

const say=text=>process.stderr.write('IA desk: '+text+'\n');
// A command can make a file that a patch could not, such as AGENTS.md. It is
// moved out of the repository and kept, never deleted.
const inspect=(made,covers)=>{
  const places=[...made.files].filter(([path,kind])=>kind==='write'&&path!==made.root&&within(made.root,path)&&!within(join(made.root,'.git'),path)).map(([path])=>relative(made.root,path).split(sep).join('/'));
  let deep=[];
  // Git's reads run in the sandbox as well, so this one may give up.
  try{deep=hidden(made.root,places)}catch{say('Too many build files to look for a repository among them.')}
  return [...new Set([...kept(made.root,made.entries,covers),...deep])].filter(reserved);
};
function putAside(made,covers,before){
  const known=new Set(before);
  let ok=true;
  for(const name of inspect(made,covers)){
    if(known.has(name)||!existsSync(join(made.root,name)))continue;
    let target=join(made.state,'set-aside',randomUUID().slice(0,8),...name.split('/'));
    try{
      mkdirSync(dirname(target),{recursive:true});
      try{renameSync(join(made.root,name),target)}
      catch(error){
        if(error.code!=='EXDEV')throw error;
        // The home folder and checkout may be on different volumes. Move
        // atomically to a unique sibling of the checkout; never copy then
        // delete, which could lose data on a partial copy or interrupted run.
        const parent=dirname(made.root);
        for(let folder=parent;;folder=dirname(folder)){
          if(existsSync(join(folder,'.git')))throw Error('the checkout is nested in another repository');
          if(dirname(folder)===folder)break;
        }
        const beside=mkdtempSync(join(parent,'.ia-desk-set-aside-'));
        target=join(beside,...name.split('/'));
        mkdirSync(dirname(target),{recursive:true,mode:0o700});
        renameSync(join(made.root,name),target);
      }
      say('Moved '+name+' to '+target+'. A desk may not make files with these names.');
    }catch{ok=false;say('Could not move '+name+' out of the checkout. Remove it before continuing. A desk may not make it.')}
  }
  return ok;
}
// What the last check saw. A process that a command left running can make such
// a file later. The person may have made it too, so it is named and not moved.
const seen=made=>join(made.state,'seen.json');
function appeared(made,now){
  let last;
  try{last=new Set(JSON.parse(readFileSync(seen(made),'utf8')))}catch{return}
  const late=now.filter(name=>!last.has(name));
  if(late.length)say('New since the last command: '+late.slice(0,10).join(', ')+'. A desk may not make files with these names. If the person did not make them, a process of an earlier command did.');
}
export async function main(id,home){
  const task=takeOver(home,id);
  if(!task){say('This run is unknown or was used before. Give the command itself.');return 1}
  const codex=codexProgram(task.root);
  let made,started;
  try{made=plan({home,...task});started=launch(codex,made)}
  catch(error){
    say('Not started, because the permissions for this checkout cannot be made: '+error.message);
    return 1;
  }
  const head=()=>spawnSync(program('git',task.root),['rev-parse','-q','--verify','HEAD'],{cwd:task.root,encoding:'utf8',windowsHide:true}).stdout?.trim();
  let before,was,branchesMade;
  try{
    before=inspect(made,task.covers);
    was=head();
    appeared(made,before);
    branchesMade=watchBranches(home,task.thread,task.root);
  }catch(error){
    started.end();
    say('Not started, because this checkout cannot be checked: '+error.message);
    return 1;
  }
  const child=spawn(started.command,started.args(task.cwd,made.shell.path,...made.shell.args(task.command)),{cwd:task.cwd,env:started.env,stdio:'inherit',windowsHide:true});
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.on(signal,()=>child.kill(signal));
  const code=await new Promise(done=>{
    child.once('error',()=>{say('Codex could not start its sandbox.');done(1)});
    child.once('exit',(status,signal)=>done(status??(signal?130:1)));
  });
  started.end();
  // The sandbox itself failed, so the next command proves it again.
  if(code>255)rmSync(join(made.state,'check.json'),{force:true});
  if(code&&windows)say('Exit '+code+'. On Windows a program here cannot make links or start the tools of Git Bash, and esbuild cannot follow the links that pnpm makes. If that is the cause, the checks of the pull request cover it.');
  try{
    const open=branchesMade();
    if(open.length)say('Another conversation worked here at the same time, so nobody can tell who made '+open.slice(0,10).join(', ')+'. This conversation cannot use it. Make a branch with another name, with git switch -c.');
    if(!putAside(made,task.covers,before))return code||1;
    writeFileSync(seen(made),JSON.stringify(inspect(made,task.covers)),{mode:0o600});
    const now=head();
    if(now&&now!==was){
      const outside=strays(task.root,was||undefined,now,task.covers);
      if(outside.length)say('The new commits change files outside this desk: '+outside.slice(0,10).join(', ')+'. ia_lobby_publish will refuse them.');
    }
  }catch{say('The result could not be checked. ia_lobby_publish checks it again.');return code||1;}
  return code;
}
if(process.argv[1]&&existsSync(process.argv[1])&&pathToFileURL(realpathSync.native(process.argv[1])).href===pathToFileURL(realpathSync.native(import.meta.filename)).href)
  process.exitCode=await main(process.argv[2],isAbsolute(process.argv[3]??'')?process.argv[3]:join(homedir(),'.codex'));
