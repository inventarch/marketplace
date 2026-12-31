#!/usr/bin/env node
// A local owner operation, separate from the workbench and the agent tool set.
// There is deliberately no non-interactive approval or arbitrary target path.
import {closeSync,lstatSync,mkdirSync,openSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {pathToFileURL} from 'node:url';
import {automaticSelection,projectTrust,upstream} from './workbench-server.mjs';
import {admitted} from './lib/workbench-source.mjs';
import {deskFile} from './lib/workbench-context.mjs';
import {discover} from './lib/desk-discovery.mjs';
import {deskSetup,deskSuggestions,proposal} from './lib/desk-setup.mjs';
import {engineeringDraft} from './lib/desk-engineering.mjs';

function sources(root){
  const src=join(root,'.ia','src');
  if(realpathSync.native(src)!==src||!lstatSync(src).isDirectory())throw Error('Unverified source directory.');
}
// A failure removes both files. A killed process can leave them, and the next run
// then names the file. "verify" reads the workspace again with them in place.
export async function addEngineering(root,workspace,ask,verify){
  const draft=engineeringDraft(root,workspace),accept='approve '+workspace+'/engineering';
  const preview=['Method '+draft.method,...draft.files.map(([file,text])=>'Create '+file+' in '+root+'\n'+text),
    'Check every path under covers and every command. To use fewer, decline and write the files yourself.',
    'Only the authorized workspace owner may approve. Type "'+accept+'" to save, or press Enter to decline. '];
  if(await ask(preview.join('\n'))!==accept)return false;
  if(JSON.stringify(engineeringDraft(root,workspace))!==JSON.stringify(draft))throw Error('Stale proposal. Review this workspace again.');
  sources(root);
  const made=[];
  try{
    for(const [file,text] of draft.files){
      const path=join(root,file);
      mkdirSync(dirname(path),{recursive:true});
      if(realpathSync.native(dirname(path))!==dirname(path))throw Error('Unverified source directory.');
      const fd=openSync(path,'wx',0o600);
      made.push(path);
      try{writeFileSync(fd,text)}finally{closeSync(fd)}
    }
    await verify();
  }catch(error){
    for(const path of made)rmSync(path,{force:true});
    throw Error('Nothing was saved. '+error.message);
  }
  return true;
}
export async function reviewDesk(root,id,read,ask){
  const data=await read();
  const setup=deskSetup(data,{id});
  if(setup.missingKey)throw Error(setup.message);
  const [draft]=setup.drafts;
  if(!draft||draft.issue||data.deskDocument)throw Error('Review the current suggestions. Only a new, unambiguous declaration can be created.');
  const answers={};
  for(const gap of draft.gaps){
    answers[gap]=await ask('Supply '+gap+' for '+id+' (blank cancels) ');
    if(!answers[gap])return false;
  }
  const body=proposal(data,id,answers);
  const accept='approve '+data.workspace.name+'/'+id;
  const preview=['Create '+deskFile+' in '+root,'Revision '+data.revision,...draft.sources,body,
    'Only the authorized workspace owner may approve. Type "'+accept+'" to save, or press Enter to decline. '];
  if(await ask(preview.join('\n'))!==accept)return false;
  const fresh=await read();
  if(fresh.revision!==data.revision||fresh.owner!==data.owner||proposal(fresh,id,answers)!==body)
    throw Error('Stale proposal. Review this workspace again.');
  sources(root);
  writeFileSync(join(root,deskFile),body,{flag:'wx',mode:0o600});
  return true;
}

async function main(args){
  const root=realpathSync.native(process.cwd());
  const home=resolve(process.env.CODEX_HOME||join(homedir(),'.codex'));
  const select=()=>{
    const selected=automaticSelection(root,cwd=>projectTrust(home,cwd));
    if(!selected||selected.root!==root||selected.kind!=='installed')throw Error('Open a trusted, installed workspace at its root.');
    return selected;
  };
  const engineering=args.length===1&&args[0]==='--engineering';
  if(args.length&&(!engineering&&(args.length!==2||args[0]!=='--review')||!process.stdin.isTTY||!process.stdout.isTTY))
    throw Error('Use desk.mjs for a preview, or desk.mjs --review <key> or desk.mjs --engineering in the owner’s terminal.');
  const selection=select();
  const door=upstream(selection,home);
  const call=async(name,input)=>{
    const answer=await door.invoke(name,input);
    if(answer.isError||!answer.structuredContent?.ok)throw Error('The selected IA release could not verify the workspace.');
    return answer.structuredContent.result;
  };
  const read=async()=>{
    if(select().version!==selection.version)throw Error('The selected release changed.');
    const data=await admitted(call,root);
    if(select().version!==selection.version)throw Error('The selected release changed.');
    discover(root,data);
    return data;
  };
  try{
    const data=await read();
    console.log(JSON.stringify(deskSuggestions(data,deskSetup(data,{id:args[1]})),null,2));
    if(!args.length)return;
    const tty=createInterface({input:process.stdin,output:process.stdout});
    try{
      const question=prompt=>tty.question(prompt);
      const check=async(id,message)=>{
        const current=await read(),desk=current.desks.get('desk/'+current.workspace.name+'/'+id);
        if(!desk||desk.issue||current.invalidDesk)throw Error(message+' '+(desk?.issue??current.invalidDesk??''));
        return desk;
      };
      const saved=engineering?await addEngineering(root,data.workspace.name,question,()=>check('engineering','The new desk does not verify.')):
        await reviewDesk(root,args[1],read,question);
      if(!saved){console.log('Declined. No changes.');return}
      const desk=await check(engineering?'engineering':args[1],'Declaration saved. Reopen Suggestions to check the new desk.');
      console.log('Verified '+desk.desk.id+'. No assignment or run started.');
    }finally{tty.close()}
  }finally{door.stop()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1});
