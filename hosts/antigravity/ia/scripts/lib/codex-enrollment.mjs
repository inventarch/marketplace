import {authority,stamp,resolved} from './codex-policy.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from './workbench-source.mjs';
import { lookup } from './codex-route.mjs';
import { CONTRACT, LOADED } from './lobby-contract.mjs';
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
    if(!st.isFile()||st.size>4194304)throw Error('Invalid metadata');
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
  return {record:{...record,languageOnly}};
}
export function current(...args){return inspect(...args).record??false}
export function checked(...args){return !!current(...args)}
export function enrollment(home){
  const scopes=new Map();
  return function observe(thread,selection,name,result,before){
    if(!thread || !existsSync(join(home,'ia-guard','enabled')))return;
    const {dir,file,version,hasDesks,generation}=location(home,thread,selection);
    if(before&&before!==version)result=undefined;
    const packet=result?.isError?undefined:result?.structuredContent;
    const previous=scopes.get(thread);
    const state=previous?.version===version && previous.root===selection.root?previous:{root:selection.root,version};
    delete state.method;
    delete state.unverified;
    if(name==='ia_open_explorer'){
      state.policy=result?.[authority]??{status:'unresolved'};
      if(hasDesks&&state.policy.workspaceOnly)state.policy={status:'unresolved'};
      const ws=packet?.activeWorkspace;
      state.owner=packet?.mode==='local'&&ws?.admitted?ws.context?.root:undefined;
      if(!state.owner&&result)delete state.session;
    }else if(name==='ia_session'){
      state.session=packet?.sessionId&&packet.workspace&&typeof packet.root==='string'&&!relative(selection.root,packet.root)
        ?{owner:packet.workspace,id:digest(packet.sessionId),at:Date.now(),temporary:result[temporaryEvidence]}:undefined;
    }else if(name==='ia_method'){
      if(state.session&&state.owner===state.session.owner){
        try{state.method=resolved(packet,selection,state.policy)}catch{delete state.method}
        if(!state.method&&typeof packet?.binding?.key==='string')state.unverified=packet.binding.key.slice(0,96);
      }
    }else return;
    if(scopes.size>=64&&!previous)scopes.delete(scopes.keys().next().value);
    scopes.set(thread,state);
    const admitted=!!state.owner&&state.owner===state.session?.owner;
    const identity={contract:CONTRACT,build:LOADED.build,plugin:LOADED.version,thread:digest(thread),root:selection.root,generation,version};
    const record=admitted?{...identity,admitted,owner:state.owner,session:state.session.id,at:state.session.at,expires:state.session.at+lifetime,
      policy:state.policy,method:state.method,unverified:state.unverified}:{...identity,admitted:false};
    if(admitted&&state.session.temporary)record.temporary=state.session.temporary;
    mkdirSync(dir,{recursive:true,mode:0o700});
    const temp=file+'.'+randomUUID();
    writeFileSync(temp,JSON.stringify(record),{flag:'wx',mode:0o600});
    renameSync(temp,file);
    return version;
  };
}
