#!/usr/bin/env node
// The operator's repair path, run outside a guarded conversation. Previews by
// default. --apply changes one thing: the release that the registered Codex
// tool guard runs. Installing a release stays with Codex, and restarting it
// stays with the person. --register adds the guard where there is none.
import {copyFileSync,existsSync,lstatSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cacheOf,describe,diagnoseInstallation,guardHooks,installedVersions} from './lib/lobby-diagnose.mjs';
import {PLUGIN} from './lib/lobby-contract.mjs';

const quote=s=>/\s/.test(s)?'"'+s+'"':s;
export function plan(home,{register=false}={}){
  const report=diagnoseInstallation(home);
  const latest=installedVersions(home).at(-1);
  const steps=[];
  const refuse=message=>({ok:false,home,message,steps:[],report});
  if(!latest)return refuse('No ia release is installed in this Codex home. Install it with: codex plugin add ia@inventarch');
  const folder=join(cacheOf(home),latest);
  if(realpathSync.native(folder)!==folder)return refuse('The installed release is reached through a link.');
  const modified=report.problems.some(p=>p.code==='IA-LOBBY-INSTALL-MODIFIED');
  if(modified)steps.push({by:'operator',run:['codex plugin marketplace upgrade inventarch','codex plugin add ia@inventarch'],why:'Replace the modified copy with the published release.'});
  const hooks=guardHooks(home);
  const script=join(folder,'scripts','codex-pre-tool.mjs');
  if(hooks.length>1)return refuse('More than one IA guard is registered. Remove the extra entry in Codex first.');
  // Version managers hand each shell a temporary path. Persist the real one.
  const command=quote(realpathSync.native(process.execPath))+' '+quote(script);
  const current=hooks.length===1&&hooks[0].command.replace(/["']\s*$/,'').endsWith(script);
  if(!existsSync(script)){if(hooks.length)return refuse('Release '+latest+' has no guard. Install a release that has one before changing the hook.')}
  else if(hooks.length?!current:register)
    steps.push({by:'this command',apply:'guard',from:hooks[0]?.command??null,to:command,release:describe(folder),why:'Run the guard from the installed release.'});
  if(steps.length||report.problems.some(p=>p.code==='IA-LOBBY-SERVER-RESTART'))
    steps.push({by:'operator',run:['Restart Codex and its editor extensions'],why:'A running server keeps the code it loaded.'});
  return {ok:true,home,modified,steps,report};
}
export function apply(home,options){
  const planned=plan(home,options);
  const step=planned.steps.find(s=>s.apply==='guard');
  if(!planned.ok||!step)return {...planned,applied:false};
  // A hook that points at unpublished bytes would make them look repaired.
  if(planned.modified)return {...planned,ok:false,applied:false,message:'Reinstall the published release first. The hook was not changed.'};
  const file=join(home,'hooks.json');
  const before=existsSync(file)?readFileSync(file,'utf8'):undefined;
  if(before!==undefined&&!lstatSync(file).isFile())throw Error('hooks.json is not a regular file');
  const data=before===undefined?{hooks:{}}:JSON.parse(before);
  data.hooks??={};
  if(step.from){
    for(const group of data.hooks.PreToolUse)for(const hook of group.hooks??[])if(hook.command===step.from)hook.command=step.to;
  }else (data.hooks.PreToolUse??=[]).push({hooks:[{type:'command',command:step.to,timeout:35,statusMessage:'Checking IA workspace and session'}]});
  let backup;
  if(before!==undefined){backup=file+'.'+new Date().toISOString().replace(/[:.]/g,'-')+'.bak';copyFileSync(file,backup)}
  if((existsSync(file)?readFileSync(file,'utf8'):undefined)!==before)throw Error('hooks.json changed. Run the preview again.');
  const temp=file+'.'+randomUUID();
  writeFileSync(temp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
  renameSync(temp,file);
  return {...planned,applied:true,backup};
}
if(process.argv[1]&&pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2);
  const home=process.env.CODEX_HOME||join(homedir(),'.codex');
  if(args.some(a=>!['--apply','--register'].includes(a))||!isAbsolute(home)){
    process.stderr.write('usage: node lobby-repair.mjs [--register] [--apply]\n');process.exit(2);
  }
  const options={register:args.includes('--register')};
  const real=realpathSync.native(home);
  const result=args.includes('--apply')?apply(real,options):plan(real,options);
  process.stdout.write(JSON.stringify({...result,from:PLUGIN},null,2)+'\n');
  process.exit(result.ok?0:1);
}
