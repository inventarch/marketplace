#!/usr/bin/env node
// The operator's repair path, run outside a guarded conversation. Previews by
// default. --apply changes one thing: the release that the registered Codex
// tool guard runs. Installing a release stays with Codex, and restarting it
// stays with the person. --register adds the guard where there is none.
// --confirm-registry pins the owner's changed private registry again. It asks
// for a typed answer, so no agent, pipe or script can give it.
// --release-handoff <id> records that the person saw no thread for a handoff.
import {copyFileSync,chmodSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cacheOf,describe,diagnoseInstallation,guardCommand,guardFolder,guardHooks,installedVersions} from './lib/lobby-diagnose.mjs';
import {release} from './lib/codex-handoff.mjs';
import {setMark} from './lib/repository.mjs';
import {registry,renewal} from './lib/personal-lobby.mjs';
import {projectTrust} from './workbench-server.mjs';
import {createInterface} from 'node:readline/promises';
import {PLUGIN} from './lib/lobby-contract.mjs';

const quote=s=>/[^\w:\\/.-]/.test(s)?'"'+s+'"':s;
export function plan(home,{register=false}={}){
  const report=diagnoseInstallation(home);
  const latest=installedVersions(home).at(-1);
  const steps=[];
  const refuse=message=>({ok:false,home,message,steps:[],report});
  if(!latest)return refuse('No ia release is installed in this Codex home. Install it with: codex plugin add ia@inventarch');
  const folder=join(cacheOf(home),latest);
  if(realpathSync.native(folder)!==folder)return refuse('The installed release is reached through a link.');
  const unconfirmed=report.problems.some(p=>p.code==='IA-LOBBY-INSTALL-UNCONFIRMED');
  let hooks;
  try{hooks=guardHooks(home)}catch{return refuse('hooks.json is not a readable Codex hook file. Repair it first.')}
  const script=join(folder,'scripts','codex-pre-tool.mjs');
  if(hooks.length>1)return refuse('More than one IA guard is registered. Remove the extra entry in Codex first.');
  const [hook]=hooks;
  if(hook&&hook.matcher!==undefined&&!['','*','.*'].includes(hook.matcher))return refuse('The registered guard has a matcher that skips tools. Remove the matcher first.');
  if(hook&&(hook.commandWindows!==undefined||hook.async||hook.timeout!==undefined&&!(hook.timeout>=30)))
    return refuse('The registered guard has a second command, runs in the background or has a timeout under 30 seconds. Correct it in Codex first.');
  // Replacing any other command could drop what the operator added to it.
  if(hook&&!guardCommand(home,hook.command))return refuse('The registered guard is not one plain command for this plugin cache. Edit or remove it in Codex first.');
  // Version managers hand each shell a temporary path. Persist the real one.
  const command=quote(realpathSync.native(process.execPath))+' '+quote(script);
  const current=!!hook&&guardFolder(home,hook)===folder;
  if((hook||register)&&!existsSync(script))return refuse('Release '+latest+' has no guard. Install a release that has one first.');
  if(hook?!current:register)
    steps.push({by:'this command',apply:'guard',from:hook?.command??null,to:command,release:describe(folder),why:'Run the guard from the installed release. Codex may ask you to trust the changed hook. Until you do, the guard does not run.'});
  if(unconfirmed&&(hook||register))
    steps.push({by:'operator',run:['Check that nobody edited '+folder],why:'The installed files differ from the catalogue copy with the same version. Reinstall the plugin if you did not expect that.'});
  if((hook||register)&&!existsSync(join(home,'ia-guard','enabled')))
    steps.push({by:'this command',apply:'records',to:join(home,'ia-guard','enabled'),why:'Switch on the session records that the guard checks.'});
  if(steps.some(s=>s.apply))steps.push({by:'operator',run:['Restart Codex and its editor extensions'],why:'A running server keeps the code it loaded.'});
  return {ok:true,home,unconfirmed,steps,report};
}
export function apply(home,options){
  const planned=plan(home,options);
  const step=planned.steps.find(s=>s.apply==='guard');
  const records=planned.steps.find(s=>s.apply==='records');
  if(!planned.ok||!step&&!records)return {...planned,applied:false};
  // Records before the guard. A guard without them would refuse every tool.
  const enable=()=>{if(records){mkdirSync(join(home,'ia-guard'),{recursive:true,mode:0o700});writeFileSync(records.to,'',{flag:'wx',mode:0o600})}};
  if(!step){enable();return {...planned,applied:true}}
  const file=join(home,'hooks.json'),stat=lstatSync(file,{throwIfNoEntry:false});
  if(stat&&!stat.isFile())throw Error('hooks.json is not a regular file');
  const before=existsSync(file)?readFileSync(file,'utf8'):undefined;
  const data=before===undefined?{hooks:{}}:JSON.parse(before.replace(/^\uFEFF/,''));
  data.hooks??={};
  if(step.from){
    for(const group of data.hooks.PreToolUse)for(const hook of group?.hooks??[])if(hook?.command===step.from)hook.command=step.to;
  }else (data.hooks.PreToolUse??=[]).push({hooks:[{type:'command',command:step.to,timeout:35,statusMessage:'Checking IA workspace and session'}]});
  let backup;
  if(before!==undefined){backup=file+'.'+new Date().toISOString().replace(/[:.]/g,'-')+'.bak';copyFileSync(file,backup)}
  if((existsSync(file)?readFileSync(file,'utf8'):undefined)!==before)throw Error('hooks.json changed. Run the preview again.');
  const temp=file+'.'+randomUUID();
  writeFileSync(temp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
  if(stat)chmodSync(temp,stat.mode&0o777);
  enable();
  renameSync(temp,file);
  return {...planned,applied:true,backup};
}
// A matching pin alone does not tell us whether the guard accepts it.
function acceptedRegistry(home,members){
  const seen=members.filter(m=>existsSync(m.root)).map(m=>{try{return registry(home,realpathSync.native(m.root),dir=>projectTrust(home,dir))}catch{return {broken:true}}});
  return seen.some(r=>r.state)&&!seen.some(r=>r.broken);
}
export async function confirmRegistry(home,ask){
  const fresh=new Map(),now=renewal(home,fresh);
  const shown={folder:now.folder,changed:now.changed,projects:now.projects,repositories:now.repositories};
  if(!now.changed.length){
    if(!acceptedRegistry(home,now.members))throw Error('The guard does not accept this registry. Check the selected lobby folder and its entries.');
    return {ok:true,applied:false,...shown,message:'The registry is already confirmed.'};
  }
  const accept='confirm '+now.members.length+' members';
  const answer=await ask(JSON.stringify(shown,null,2)+'\nReview the changes first. They decide which repositories a conversation can reach.'+
    (now.marks.length?' This also writes the private file ia-repository into the Git folder of '+now.marks.length+' of them. Git does not commit or clone it.':'')+' Type "'+accept+'" to pin them, or press Enter to decline. ');
  if(answer!==accept)return {ok:true,applied:false,...shown,message:'Declined. No changes.'};
  const again=renewal(home,fresh);
  if(again.before!==now.before||JSON.stringify(again.next)!==JSON.stringify(now.next))throw Error('The registry changed during the review. Run it again.');
  const backup=now.file+'.'+new Date().toISOString().replace(/[:.]/g,'-')+'.bak';
  copyFileSync(now.file,backup);
  const put=text=>{const temp=now.file+'.'+randomUUID();writeFileSync(temp,text,{flag:'wx',mode:0o600});renameSync(temp,now.file)};
  for(const {root,id} of now.marks)setMark(root,id);
  put(JSON.stringify(now.next));
  // Use the guard's own check. A pin that it does not accept helps nobody.
  // A missing or untrusted folder is no fault of the registry. A broken entry is.
  if(!acceptedRegistry(home,now.members)){put(now.before);throw Error('The guard still does not accept this registry. The earlier pin is restored.')}
  return {ok:true,applied:true,...shown,backup};
}
if(process.argv[1]&&pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2);
  const home=process.env.CODEX_HOME||join(homedir(),'.codex');
  if(args[0]==='--release-handoff'&&args.length===2&&isAbsolute(home)){
    const released=release(realpathSync.native(home),args[1]);
    process.stdout.write(JSON.stringify({ok:released,handoffId:args[1],message:released?'The handoff can be prepared again.':'No open handoff has this id.'},null,2)+'\n');
    process.exit(released?0:1);
  }
  if(args[0]==='--confirm-registry'&&args.length===1&&isAbsolute(home)){
    let code=0;
    try{
      const real=realpathSync.native(home);
      if(!process.stdin.isTTY||!process.stdout.isTTY){
        const {folder,changed,projects,repositories}=renewal(real);
        process.stdout.write(JSON.stringify({ok:true,applied:false,folder,changed,projects,repositories,message:'Preview only. The owner runs this in their own terminal to confirm.'},null,2)+'\n');
      }else{
        const tty=createInterface({input:process.stdin,output:process.stdout});
        try{process.stdout.write(JSON.stringify(await confirmRegistry(real,q=>tty.question(q)),null,2)+'\n')}finally{tty.close()}
      }
    }catch(error){process.stderr.write(error.message+'\n');code=1}
    process.exit(code);
  }
  if(args.some(a=>!['--apply','--register'].includes(a))||!isAbsolute(home)){
    process.stderr.write('usage: node lobby-repair.mjs [--register] [--apply] | --confirm-registry | --release-handoff <id>\n');process.exit(2);
  }
  const options={register:args.includes('--register')};
  const real=realpathSync.native(home);
  const result=args.includes('--apply')?apply(real,options):plan(real,options);
  process.stdout.write(JSON.stringify({...result,from:PLUGIN},null,2)+'\n');
  process.exit(result.ok?0:1);
}
