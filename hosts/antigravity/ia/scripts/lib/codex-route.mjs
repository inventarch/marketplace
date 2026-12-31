import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,relative} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {digest,SelectionError} from './workbench-source.mjs';
import {fingerprint} from './codex-policy.mjs';
import {checkoutOf,membership,ordinaryFolder,remember,sends,sendsTo,settle,stampOf} from './personal-lobby.mjs';
import {said} from './codex-bypass.mjs';
import {CONTRACT,enrolled,LOADED,LobbyError} from './lobby-contract.mjs';

// The operator can stage an exact private cohort before the registry has it.
// Never execute the checkout, an unpinned version, or a path supplied by a tool.
export function pinnedDoor(home,selection){
  if(!home||selection.kind!=='source'||!/^\d+\.\d+\.\d+$/.test(selection.version))return;
  const folder=join(realpathSync.native(home),'ia-guard','doors',selection.version);
  const pin=folder+'.json';
  if(!existsSync(pin))return;
  const fail=()=>{throw new SelectionError('Local IA door pin failed. Restore the reviewed cohort or its exact registry release, then reopen the workbench.')};
  try{
    const data=JSON.parse(readFileSync(pin,'utf8'));
    if(data.root!==selection.root)return;
    if(realpathSync.native(folder)!==folder||!lstatSync(pin).isFile()||data.material!==fingerprint(folder))fail();
    const pkg=join(folder,'node_modules','@inventarch','mcp-door');
    const manifest=JSON.parse(readFileSync(join(pkg,'package.json'),'utf8'));
    if(manifest.name!=='@inventarch/mcp-door'||manifest.version!==selection.version)fail();
    return join(pkg,'dist','main.js');
  }catch{fail()}
}

export function unresolved(route){
  const names=(route.candidates??[]).filter(n=>/^[a-z0-9][a-z0-9 -]{0,64}$/i.test(n)).join(', ');
  return {'IA-LOBBY-DESTINATION-AMBIGUOUS':(route.candidates??[]).length>1?'The objective names more than one destination ('+names+').':'The objective mentions '+names+' without settling that the work belongs there.',
    'IA-LOBBY-DESTINATION-CONFLICT':'The chosen destination does not fit the objective ('+names+').',
    'IA-LOBBY-DESTINATION-UNKNOWN':'The named destination is not attached to this project.',
    'IA-LOBBY-DESTINATION-UNAVAILABLE':names+' is not trusted in Codex or its folder cannot be verified.',
    'IA-LOBBY-DESTINATION-PREVIEW':names+' is preview only. It has no IA installation.',
    'IA-LOBBY-WORKSPACE-RESTORE':names+' was selected, but its IA lock changed and the locked release has not been restored in that checkout.',
    'IA-LOBBY-DESTINATION-UNASKED':'The person has not named '+names+' in this conversation.',
    'IA-LOBBY-REPOSITORY-CHANGED':'The folder of '+names+' does not hold the repository that its owner confirmed.',
    'IA-LOBBY-RECORDS-BROKEN':'The IA records of '+names+' are missing or cannot be verified. It stays a managed repository.',
    'IA-LOBBY-CHECKOUT':'The folder is not a verified checkout of '+names+'.',
    'IA-LOBBY-DESTINATION-LISTED':'The folder belongs to a managed or attached repository.',
    'IA-LOBBY-DESTINATION-ORDINARY':names+' is an ordinary repository without an IA session.',
    'IA-LOBBY-DESTINATION-UNADMITTED':names+' was selected but its workspace has not been admitted.'}[route.code]??'No destination is selected.';
}
const pathFor=(home,thread)=>join(home,'ia-guard','routes',digest(thread)+'.json');
function save(home,thread,data){
  const file=pathFor(home,thread);
  mkdirSync(join(home,'ia-guard','routes'),{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
  renameSync(tmp,file);
}
export function lookup(home,thread){
  if(!thread)return;
  const file=pathFor(home,thread);
  if(!existsSync(file))return;
  const st=lstatSync(file);
  const stale=message=>{throw new LobbyError('IA-LOBBY-ROUTE-STALE',message)};
  if(!st.isFile()||st.size>16384)stale('The routing record cannot be verified.');
  let record;
  try{record=JSON.parse(readFileSync(file,'utf8'))}catch{stale('The routing record cannot be verified.')}
  if(typeof record?.origin!=='string'||typeof record.nonce!=='string'||!record.nonce)stale('The routing record cannot be verified.');
  // Written by a server that loaded other code than this process did.
  if(record.contract!==CONTRACT||record.build!==LOADED.build)
    throw new LobbyError('IA-LOBBY-SERVER-STALE','The IA server and the installed plugin are different builds.');
  if(record.thread!==digest(thread))stale('The routing record belongs to another conversation.');
  return record;
}
export function verifyRoute(home,route,authorize){
  if(route.ordinary)throw new LobbyError('IA-LOBBY-DESTINATION-ORDINARY','The selected repository is ordinary. It has no IA session, desk or method.');
  const state=membership(home,route.origin,authorize);
  let member=state?.members.find(m=>route.checkout?m.name===route.name:m.root===route.target);
  if(!state||route.version!==state.version)throw new LobbyError('IA-LOBBY-ROUTE-STALE','The lobby registry, trust or a workspace release changed after selection.');
  if(!member)throw new LobbyError('IA-LOBBY-DESTINATION-UNAVAILABLE','The selected repository is not trusted or not attached.');
  // Verified anew at every step, so a worktree that was removed or replaced ends here.
  if(route.checkout)member=checkoutOf(state,member,route.target,authorize);
  if(member.root!==route.target)throw new LobbyError('IA-LOBBY-CHECKOUT','The selected checkout moved. Select it again at its new place.');
  if(member.selection.kind==='preview')throw new LobbyError('IA-LOBBY-DESTINATION-PREVIEW',member.name+' has no IA installation.');
  return member.selection;
}

// An ordinary repository again at every step: still not managed, and still the
// folder that the person chose. Returns its root.
export function verifyOrdinary(home,route,authorize){
  const state=membership(home,route.origin,authorize);
  if(!state||route.version!==state.version)throw new LobbyError('IA-LOBBY-ROUTE-STALE','The lobby registry, trust or a workspace release changed after selection.');
  if(route.member){
    const member=state.members.find(m=>m.name===route.member);
    if(member?.root!==route.target||!ordinaryMember(state,member))throw new LobbyError('IA-LOBBY-ROUTE-STALE','The selected repository is no longer an ordinary one.');
  }else ordinaryFolder(home,state,route.target,authorize);
  if(stampOf(route.target)!==route.stamp)throw new LobbyError('IA-LOBBY-REPOSITORY-CHANGED','Another folder stands at the selected path. Select it again.');
  return route.target;
}
// verified() already refused a member that the owner confirmed as managed.
const ordinaryMember=(state,member)=>!!state.repositories&&!member.lobby&&member.selection.kind==='preview';
// Only the person's own words choose a repository. The newest message that
// mentions it decides.
function asked(home,thread,test){
  try{for(const text of said(home,thread)){const answer=test(text);if(answer!==undefined)return answer}}
  catch{ /* an unreadable conversation shows no choice */ }
  return false;
}
function writtenPaths(path,root){
  const from=relative(homedir(),root).replaceAll('\\','/');
  return [path,root,...(isAbsolute(from)||from.startsWith('..')?[]:['~/'+from])];
}

// A workbench redirect revokes the previous target before the first async read.
// Browsing a card never changes the active route.
export function routing(home,cwd,lobby,authorize){
  const active=new Map();
  function begin(thread,objective,destination,{checkout,folder}={}){
    if(!thread||!lobby||!enrolled(home))return;
    const state=lobby.snapshot();
    // A new objective can replace corrupt JSON, but browsing cannot repair
    // or silently redirect a route. Never follow a link when replacing it.
    const previous=lstatSync(pathFor(home,thread),{throwIfNoEntry:false});
    if(!objective?.trim()&&[destination,checkout,folder].every(v=>v===undefined)&&previous)return;
    if(previous&&!previous.isFile())throw new SelectionError('Invalid IA route registration.');
    if(!state&&!previous)return;
    const nonce=randomUUID();
    // Once a conversation selects another repository it stays a lobby
    // conversation. An unreadable earlier record counts as one.
    let crossed=false;
    if(previous)try{crossed=JSON.parse(readFileSync(pathFor(home,thread),'utf8')).crossed===true}catch{crossed=true}
    const pending={origin:cwd,nonce,thread:digest(thread),build:LOADED.build,contract:CONTRACT,crossed};
    // Revoke first. Every early return below leaves a reason and no target.
    const blocked=(code,candidates=[])=>{save(home,thread,{...pending,code,candidates})};
    active.delete(thread);
    blocked('IA-LOBBY-DESTINATION-UNRESOLVED');
    if(!state)return;
    remember(home,state);
    // Saves the reason for the guard, then tells the caller.
    const refuse=(code,name,why)=>{blocked(code,name?[name]:[]);throw new LobbyError(code,why??unresolved({code,candidates:name?[name]:[]}))};
    const ordinary=(root,name,records,member)=>{
      const route={...pending,crossed:true,ordinary:true,name,target:root,version:state.version,stamp:stampOf(root),...(member?{member}:{})};
      save(home,thread,route);
      return {ordinary:root,records};
    };
    if(folder!==undefined){
      if(destination!==undefined||checkout!==undefined)refuse('IA-LOBBY-ARGUMENTS',undefined,'Pass folder alone. It names a repository that is not attached.');
      if(!state.repositories)refuse('IA-LOBBY-IDENTITY',undefined,'The lobby list has no repository identities yet, so a managed repository could not be told from an ordinary one.');
      let found;
      try{found=ordinaryFolder(home,state,folder,authorize)}
      catch(error){if(error instanceof LobbyError)refuse(error.code,undefined,error.message);throw error}
      if(!asked(home,thread,text=>sendsTo(text,writtenPaths(folder,found.root))))
        refuse('IA-LOBBY-DESTINATION-UNASKED',undefined,'The person has not written the full path of that folder in this conversation.');
      return ordinary(found.root,found.name,found.records);
    }
    const intent=settle(state,objective,destination);
    if(intent.code)return blocked(intent.code,intent.targets);
    const [name]=intent.targets;
    let member=state.members.find(m=>m.name===name);
    const gone=state.unavailable[name];
    if(gone)refuse(gone.code,name,gone.why);
    if(!member)return blocked('IA-LOBBY-DESTINATION-UNAVAILABLE',[name]);
    // Another repository needs the person's own word. The agent writes the
    // objective and the label, and it may have read them in a file.
    if(state.repositories&&member.root!==state.root&&!asked(home,thread,text=>sends(state.project,text,name)))refuse('IA-LOBBY-DESTINATION-UNASKED',name);
    if(checkout!==undefined){
      try{member=checkoutOf(state,member,checkout,authorize)}
      catch(error){if(error instanceof LobbyError)refuse(error.code,name,error.message);throw error}
    }
    if(ordinaryMember(state,member)&&(member.root!==state.root||pending.crossed))return ordinary(member.root,name,false,member.name);
    if(member.root!==state.root)pending.crossed=true;
    // A preview repository may name itself. It still gets no session.
    else if(member.selection.kind==='preview'&&!member.lobby)pending.home=true;
    if(member.selection.kind==='preview')return blocked('IA-LOBBY-DESTINATION-PREVIEW',[name]);
    const route={...pending,name,target:member.root,version:state.version,...(checkout!==undefined?{checkout:true}:{})};
    const selection=verifyRoute(home,route,authorize);
    // A unique verified member can answer repository diagnostics while
    // admission is pending. It is never a native execution target.
    save(home,thread,{...pending,name,recovery:member.root,version:state.version,code:'IA-LOBBY-DESTINATION-UNADMITTED',candidates:[name]});
    return {selection,member,refused(code){
      if(lookup(home,thread)?.nonce===nonce&&code==='IA-LOBBY-WORKSPACE-RESTORE')
        save(home,thread,{...pending,name,recovery:member.root,version:state.version,code,candidates:[name]});
    },commit(result){
      if(lookup(home,thread)?.nonce!==nonce||!result?.structuredContent?.activeWorkspace?.admitted)return;
      verifyRoute(home,route,authorize);
      if(active.size>=64)active.delete(active.keys().next().value);
      active.set(thread,nonce);
      save(home,thread,route);
    }};
  }
  function current(thread){
    const route=lobby&&lookup(home,thread);
    if(!route)return;
    if(route.origin!==cwd)throw new LobbyError('IA-LOBBY-ROUTE-STALE','The selection belongs to another project folder.');
    if(route.ordinary)verifyRoute(home,route,authorize);
    if(!route.target)throw new LobbyError(route.code??'IA-LOBBY-DESTINATION-UNRESOLVED',unresolved(route));
    if(route.nonce!==active.get(thread))throw new LobbyError('IA-LOBBY-ROUTE-STALE','This server has not verified the selected destination.');
    return verifyRoute(home,route,authorize);
  }
  // After a host restart the selection is still on disk and this server holds
  // nothing. Return its label so the caller can admit it again from the start.
  function resumable(thread){
    let route;
    try{route=lobby&&lookup(home,thread)}catch{return}
    if(route?.target&&!route.ordinary&&route.origin===cwd&&route.name&&!active.has(thread))
      return {destination:route.name,...(route.checkout?{checkout:route.target}:{})};
  }
  const held=thread=>active.has(thread);
  return {begin,current,resumable,held};
}
