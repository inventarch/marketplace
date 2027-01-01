import {authority,stamp,resolved} from './codex-policy.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from './workbench-source.mjs';
import { lookup } from './codex-route.mjs';
import { CONTRACT,enrolled, LOADED, LobbyError } from './lobby-contract.mjs';
import { noteBranches } from './desk-git.mjs';
import { temporaryDoor,temporaryEvidence } from './temporary-door.mjs';

// Local coordination evidence, never an authorization credential. The operator
// owns the Codex home. Never persist tool arguments, objectives or session text.
function location(home,thread,selection){
  if(!thread || thread.length>256)throw Error('Missing thread identity');
  const dir=join(home,'ia-guard','sessions');
  const file=join(dir,digest(JSON.stringify([selection.root,thread]))+'.json');
  const inputs=['.ia/src/workspace.ia','.ia/distributions.lock.json','.ia/bindings.json','.ia/governance.json'];
  const source=stamp(selection.root);
  let languageOnly=!source.desks;
  const metadata=inputs.map(name=>{
    const path=join(selection.root,name);
    if(!existsSync(path))return null;
    const st=lstatSync(path);
    if(!st.isFile()||st.size>4194304)throw new LobbyError('IA-LOBBY-SOURCE',name+' is not an ordinary file.');
    const bytes=readFileSync(path);
    if(name==='.ia/bindings.json')languageOnly=false;
    if(name==='.ia/distributions.lock.json'){
      const packages=JSON.parse(bytes).packages;
      if(!Array.isArray(packages)||packages.length!==1||packages[0]?.id!=='inventarch/language')languageOnly=false;
    }
    return digest(bytes);
  });
  const route=lookup(home,thread);
  const identity=[selection.kind,selection.version,source.value,...metadata];
  if(route)identity.push(route.nonce);
  const version=digest(JSON.stringify(identity));
  return {file,version,dir,languageOnly,hasDesks:source.desks,generation:route?.nonce??null};
}
const lifetime=8*3600000;
// A session ends with the server that opened it. Its door and tokens are gone
// then, so the record names a lease that only a running server keeps.
const leaseOf=(home,id)=>join(home,'ia-guard','servers',id);
function leased(home,id){
  if(typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))return false;
  try{
    const file=leaseOf(home,id);
    if(!lstatSync(file).isFile())return false;
    const pid=Number(readFileSync(file,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=0)return false;
    try{process.kill(pid,0);return true}catch(error){return error.code==='EPERM'}
  }catch{return false}
}
// Return the verified record, or the one prerequisite that is missing.
export function inspect(home,thread,selection,now=Date.now()){
  const {file,version,languageOnly,generation}=location(home,thread,selection);
  const missing=code=>({code});
  if(!existsSync(file))return missing('IA-LOBBY-SESSION-REQUIRED');
  const st=lstatSync(file);
  if(!st.isFile()||st.size>65536)return missing('IA-LOBBY-SESSION-STALE');
  let record;
  try{record=JSON.parse(readFileSync(file,'utf8'))}catch{return missing('IA-LOBBY-SESSION-STALE')}
  if(record?.contract!==CONTRACT||record.build!==LOADED.build)return missing('IA-LOBBY-SERVER-STALE');
  // The record names its own conversation, folder and selection. A copy under
  // another name, or one from an earlier selection, is a replay.
  if(record.thread!==digest(thread)||record.root!==selection.root||record.generation!==generation)return missing('IA-LOBBY-SESSION-STALE');
  if(record.admitted!==true)return missing('IA-LOBBY-SESSION-REQUIRED');
  if(record.temporary){
    try{
      const fresh=temporaryDoor(home,selection,now);
      if(!fresh||fresh.expires!==record.temporary.expires||fresh.material!==record.temporary.material)return missing('IA-LOBBY-SESSION-EXPIRED');
    }catch{return missing('IA-LOBBY-SESSION-EXPIRED')}
  }
  if(typeof record.session!=='string'||record.session.length!==64||!Number.isSafeInteger(record.at)||now<record.at)return missing('IA-LOBBY-SESSION-STALE');
  if(now-record.at>=lifetime)return missing('IA-LOBBY-SESSION-EXPIRED');
  if(record.version!==version)return missing('IA-LOBBY-SESSION-STALE');
  if(!leased(home,record.server))return missing('IA-LOBBY-SESSION-REQUIRED');
  // The chat seat can expire before the session. Drop only that overlay.
  const seat=record.policy?.seat;
  if(Number.isFinite(seat?.expires)&&now>=seat.expires)delete record.policy.seat;
  return {record:{...record,languageOnly}};
}
export function current(...args){return inspect(...args).record??false}
export function checked(...args){return !!current(...args)}
export function enrollment(home){
  const scopes=new Map(),server=randomUUID();
  let open=false;
  const lease=()=>{
    if(open)return;
    mkdirSync(join(home,'ia-guard','servers'),{recursive:true,mode:0o700});
    writeFileSync(leaseOf(home,server),String(process.pid),{flag:'wx',mode:0o600});
    open=true;
  };
  observe.end=()=>{if(open)rmSync(leaseOf(home,server),{force:true});open=false};
  return observe;
  function observe(thread,selection,name,result,before){
    if(!thread || !enrolled(home))return;
    const {dir,file,version,hasDesks,generation}=location(home,thread,selection);
    if(before&&before!==version)result=undefined;
    const packet=result?.isError?undefined:result?.structuredContent;
    const previous=scopes.get(thread);
    const state=previous?.version===version && previous.root===selection.root?previous:{root:selection.root,version};
    if(name==='ia_explorer_assign'){
      // Observe only a successful, revision-pinned local seat change. Retain
      // the enrolled objective, session and method even on a stale UI click.
      if(!packet?.activity||!state.policy||!result?.[authority])return version;
      state.policy.seat=result[authority].seat;
    }else{
      delete state.method;
      delete state.unverified;
    }
    if(name==='ia_open_explorer'){
      state.policy=result?.[authority]??{status:'unresolved'};
      if(hasDesks&&state.policy.workspaceOnly)state.policy={status:'unresolved'};
      const ws=packet?.activeWorkspace;
      state.owner=packet?.mode==='local'&&ws?.admitted?ws.context?.root:undefined;
      if(!state.owner&&result)delete state.session;
    }else if(name==='ia_session'){
      state.session=packet?.sessionId&&packet.workspace&&typeof packet.root==='string'&&!relative(selection.root,packet.root)
        ?{owner:packet.workspace,id:digest(packet.sessionId),at:Date.now(),temporary:result[temporaryEvidence]}:undefined;
      // Without this note a desk can change files and no branch.
      if(state.session)try{noteBranches(home,thread,selection.root)}catch{ /* no Git checkout */ }
    }else if(name==='ia_method'){
      if(state.session&&state.owner===state.session.owner){
        try{state.method=resolved(packet,selection,state.policy)}catch{delete state.method}
        if(!state.method&&typeof packet?.binding?.key==='string')state.unverified=packet.binding.key.slice(0,96);
      }
    }else if(name!=='ia_explorer_assign')return;
    if(scopes.size>=64&&!previous)scopes.delete(scopes.keys().next().value);
    scopes.set(thread,state);
    const admitted=!!state.owner&&state.owner===state.session?.owner;
    lease();
    const identity={server,contract:CONTRACT,build:LOADED.build,plugin:LOADED.version,thread:digest(thread),root:selection.root,generation,version};
    const record=admitted?{...identity,admitted,owner:state.owner,session:state.session.id,at:state.session.at,expires:state.session.at+lifetime,
      policy:state.policy,method:state.method,unverified:state.unverified}:{...identity,admitted:false};
    if(admitted&&state.session.temporary)record.temporary=state.session.temporary;
    mkdirSync(dir,{recursive:true,mode:0o700});
    const temp=file+'.'+randomUUID();
    writeFileSync(temp,JSON.stringify(record),{flag:'wx',mode:0o600});
    renameSync(temp,file);
    return version;
  }
}
