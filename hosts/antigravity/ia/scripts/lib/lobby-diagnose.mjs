// Read-only. Opens no door, runs no project code and writes nothing, so it can
// answer when a session, a door or the whole installation cannot.
import {existsSync,lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {boundary,SelectionError} from './workbench-source.mjs';
import {lookup,pinnedDoor,unresolved,verifyOrdinary,verifyRoute} from './codex-route.mjs';
import {temporaryDoor} from './temporary-door.mjs';
import {inspect} from './codex-enrollment.mjs';
import {readBindings} from './binding.mjs';
import {unbound,fingerprint,localShell,shellRestrictions} from './codex-policy.mjs';
import {hasCoverage} from './desk-evidence.mjs';
import {registry} from './personal-lobby.mjs';
import {readHandoff} from './codex-handoff.mjs';
import {buildAt,CODES,CONTRACT,enrolled,LOADED,LobbyError,PLUGIN,versionAt} from './lobby-contract.mjs';
import {DOOR_VERSION} from './cli.mjs';

const GUARD=/(?:^|[\\/"'\s])codex-pre-tool\.mjs(?=["'\s]|$)/;
const RELEASE=/[\\/]inventarch[\\/]ia[\\/](\d+\.\d+\.\d+)[\\/]scripts[\\/]codex-pre-tool\.mjs$/;
export const cacheOf=home=>join(home,'plugins','cache','inventarch','ia');
const order=(a,b)=>{const [x,y]=[a,b].map(v=>v.split('.').map(Number));return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]};
export function installedVersions(home){
  const dir=cacheOf(home);
  return existsSync(dir)?readdirSync(dir).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&versionAt(join(dir,v))===v).sort(order):[];
}
const attempt=fn=>{try{return fn()}catch{return}};
export const describe=plugin=>{
  const version=versionAt(plugin),build=attempt(()=>buildAt(plugin));
  return version||build?{version,build:build?.slice(0,12)}:undefined;
};
// The operator's hook file names an exact script. Report which release it runs.
export function guardHooks(home){
  const file=join(home,'hooks.json');
  if(!existsSync(file))return [];
  const st=lstatSync(file);
  if(!st.isFile()||st.size>1048576)throw Error('Unverifiable hook file');
  const data=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const plain=v=>v===undefined||!!v&&typeof v==='object'&&!Array.isArray(v);
  if(data===undefined||data===null||!plain(data)||!plain(data.hooks)||
    data.hooks?.PreToolUse!==undefined&&!Array.isArray(data.hooks.PreToolUse))throw Error('Unexpected hook file');
  return (data.hooks?.PreToolUse??[]).flatMap(g=>Array.isArray(g?.hooks)?g.hooks.map(h=>({...h,matcher:g.matcher})):[])
    .filter(h=>h?.type==='command'&&typeof h.command==='string'&&GUARD.test(h.command));
}
// Exactly one Node program and one guard script inside this home's plugin cache.
// Flags, a second command or another location are the operator's own.
export function guardCommand(home,command){
  const parts=/^\s*(?:"([^"]+)"|([^\s"]+))\s+(?:"([^"]+)"|([^\s"]+))\s*$/.exec(command);
  if(!parts)return;
  const program=parts[1]??parts[2],script=parts[3]??parts[4];
  if(!/(?:^|[\\/])node(?:\.exe)?$/i.test(program))return;
  const version=RELEASE.exec(script)?.[1],folder=version&&join(cacheOf(home),version);
  const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  return folder&&same(resolve(script),join(folder,'scripts','codex-pre-tool.mjs'))?{program,folder}:undefined;
}
// The folder it runs from, when it can run and no matcher skips tools.
export function guardFolder(home,{command,matcher}){
  const found=guardCommand(home,command);
  if(!found||matcher!==undefined&&!['','*','.*'].includes(matcher))return;
  return isAbsolute(found.program)&&!existsSync(found.program)?undefined:found.folder;
}
export function diagnoseInstallation(home,plugin=PLUGIN){
  const problems=[];
  const add=(code,message)=>problems.push({code,message,next:CODES[code]});
  const versions=attempt(()=>installedVersions(home))??[];
  const latest=versions.at(-1);
  const inCache=versions.some(v=>attempt(()=>realpathSync.native(join(cacheOf(home),v)))===attempt(()=>realpathSync.native(plugin)));
  const disk=describe(plugin);
  if(disk?.build!==LOADED.build.slice(0,12))
    add('IA-LOBBY-SERVER-RESTART','The plugin files changed after this server started. It still runs the earlier code.');
  else if(inCache&&latest!==LOADED.version)
    add('IA-LOBBY-SERVER-RESTART','Release '+latest+' is installed, and this server runs '+LOADED.version+'.');
  // Same version, different bytes: a local edit, or a catalogue checkout that is
  // already ahead of its last release. The two look alike, so report and go on.
  const snapshot=join(home,'.tmp','marketplaces','inventarch','plugins','ia');
  const published=attempt(()=>describe(snapshot));
  const installed=latest?describe(join(cacheOf(home),latest)):undefined;
  if(installed&&published&&installed.version===published.version&&installed.build!==published.build)
    add('IA-LOBBY-INSTALL-UNCONFIRMED','The installed '+installed.version+' differs from the catalogue copy with the same version. It was edited, or the catalogue holds unreleased changes.');
  const hooks=attempt(()=>guardHooks(home));
  const enabled=existsSync(join(home,'ia-guard','enabled'));
  let guard={registered:0,enabled};
  if(!hooks)add('IA-LOBBY-GUARD-MISMATCH','The Codex hook file cannot be read.');
  else{
    const folder=hooks.length===1?guardFolder(home,hooks[0]):undefined;
    guard={registered:hooks.length,enabled,...(folder?describe(folder):undefined)};
    if(hooks.length&&!enrolled(home))add('IA-LOBBY-GUARD-SETUP','The guard is registered, but session records are not switched on.');
    if(!hooks.length)add('IA-LOBBY-GUARD-ABSENT','No IA tool guard is registered in Codex.');
    else if(hooks.length===1&&folder&&!existsSync(join(folder,'scripts','codex-pre-tool.mjs')))
      add('IA-LOBBY-GUARD-GONE','The registered guard belongs to a release that is no longer installed. No IA guard runs now.');
    else if(hooks.length>1||!folder||!guard.build)add('IA-LOBBY-GUARD-MISMATCH','The registered guard is not one plain command for one installed release, or it skips some tools.');
    else if(guard.version!==latest||guard.build!==installed?.build)
      add('IA-LOBBY-GUARD-MISMATCH','The registered guard runs '+guard.version+', and '+latest+' is installed.');
  }
  return {problems,release:{installed:installed??null,available:versions,published:published??null,
    loaded:{version:LOADED.version,build:LOADED.build.slice(0,12)},onDisk:disk??null,guard,
    protocol:{contract:CONTRACT,compatible:guard.build===undefined||guard.build===LOADED.build.slice(0,12)}},
    server:{pid:process.pid,version:LOADED.version,started:new Date(Date.now()-process.uptime()*1000).toISOString()}};
}
function runtime(home,selection){
  if(!selection||selection.kind==='preview')return null;
  const version=selection.version??DOOR_VERSION;
  const from=pinnedDoor(home,{...selection,version})?'operator-pinned copy':
    temporaryDoor(home,{...selection,version})?'registry, with a verified temporary copy':'registry';
  return {package:'@inventarch/mcp-door@'+version,selectedBy:selection.kind==='source'?'language source release':'workspace pin or plugin default',from};
}
const binding=(root,key)=>{
  if(unbound(root,key))return 'missing';
  try{return readBindings(root)?'answered':'missing'}catch{return 'unreadable'}
};
const bindings=root=>Object.fromEntries(['knowledge.structure','knowledge.find','delivery.change'].map(key=>[key,binding(root,key)]));

export function diagnose({home,cwd,authorize,thread,lobby,unknown,held}){
  const {problems,release,server}=diagnoseInstallation(home);
  const add=(code,message)=>problems.unshift({code,message,next:CODES[code]});
  const trusted=attempt(()=>authorize(cwd));
  if(unknown)add('IA-LOBBY-TRUST','Project trust in the Codex config.toml cannot be read, so no folder counts as trusted.');
  const launch={root:trusted||null,trusted:!!trusted,admission:'untrusted'};
  let selection;
  if(trusted)try{
    selection=boundary(cwd,trusted);
    launch.root=selection.root;
    launch.admission=selection.kind==='preview'?'preview':'installed';
  }catch(error){
    launch.admission='repair';
    add('IA-LOBBY-INSTALLATION',error instanceof SelectionError?error.message:'The launch workspace metadata cannot be verified.');
  }
  const state=attempt(()=>lobby?.snapshot());
  const lobbied=trusted?registry(home,cwd,authorize):{};
  if(lobbied.broken)add(lobbied.code??'IA-LOBBY-REGISTRY',lobbied.why??'A lobby is configured, but its registry does not verify.');
  if(state&&!state.repositories)problems.push({code:'IA-LOBBY-IDENTITY',message:'The lobby list has no repository identities, so worktrees and ordinary repositories cannot be selected.',next:CODES['IA-LOBBY-IDENTITY']});
  let destination=null,target,status='UNRESOLVED',route,unread=false;
  if(thread)try{
    route=lookup(home,thread);
    if(route){
      destination={name:route.name??null,candidates:route.candidates??[],root:null,admission:'unresolved'};
      if(!route.target){
        status=route.recovery?'DESTINATION_SELECTED':'BLOCKED';
        add(route.code??'IA-LOBBY-DESTINATION-UNRESOLVED',unresolved(route));
      }else{
        if(route.origin!==cwd)throw new LobbyError('IA-LOBBY-ROUTE-STALE','The selection belongs to another project folder.');
        if(route.ordinary){
          destination={...destination,root:verifyOrdinary(home,route,authorize),admission:'ordinary'};
          status='ORDINARY';
        }else{
          target=verifyRoute(home,route,authorize);
          destination={...destination,root:target.root,admission:'installed'};
          status='VERIFYING';
        }
      }
    }else if(state&&!state.start)add('IA-LOBBY-DESTINATION-UNRESOLVED','No destination is selected in this conversation.');
  }catch(error){
    // Never describe the launch workspace in place of an unverified selection.
    unread=true;
    status='BLOCKED';
    const code=error instanceof LobbyError?error.code:'IA-LOBBY-ROUTE-STALE';
    add(code,error instanceof LobbyError?error.message:'The selection cannot be verified.');
  }
  const active=target??(route||state&&!state.start||unread?undefined:selection?.kind==='preview'?undefined:selection);
  const session={established:false,record:null};
  let execution=null,authorization=null;
  if(active&&thread){
    let evidence;
    try{evidence=inspect(home,thread,active)}
    catch(error){evidence={code:error instanceof LobbyError?error.code:'IA-LOBBY-SESSION-STALE',why:error instanceof LobbyError?error.message:undefined}}
    // The record outlives the server that wrote it. The door and tokens do not.
    if(evidence.record&&target&&!held)evidence={code:'IA-LOBBY-SESSION-REQUIRED',why:'The saved session belongs to an earlier server process.'};
    if(evidence.record){
      const {record}=evidence,{policy:p,method:m}=record;
      execution={root:active.root,workspace:record.owner};
      session.established=true;
      session.record=record.session.slice(0,12);
      session.expires=new Date(record.expires).toISOString();
      status=m?'METHOD_RESOLVED':'SESSION_ESTABLISHED';
      if(p?.status==='scoped'||p?.shellOnly){
        authorization={conversation:record.thread.slice(0,12),workspace:record.owner,root:active.root,session:session.record,
          desk:p.workspaceOnly||p.shellOnly?null:p.desk,mandates:p.mandates,capability:p.capability??null,moves:p.moves,effects:p.effects,covers:p.covers,
          localShell:localShell({...record,peer:!!route&&route.origin!==active.root,crossed:route?.crossed}),
          shellRestrictions:shellRestrictions(p),
          method:m?{key:m.key,kit:m.kit,version:m.version,capability:m.capability,digest:m.digest}:null,
          revision:p.revision,generation:record.generation,expires:session.expires,
          invalidatedBy:['redirect','workspace revision','release or binding change','trust change','expiry']};
      }
      if(p?.status==='scoped'){
        // This summarizes one resolved method. Every operation is still checked on its own.
        if(m&&!m.required.length&&p.moves.includes(m.key==='delivery.change'?'Synthesis':'Observation')&&
          (m.key!=='delivery.change'||p.effects.includes('local-write')&&p.covers.length&&p.covers.every(g=>g.length))&&
          (!p.stage||p.stage.actor===p.owner&&(p.stage.status==='start'||m.key!=='delivery.change'&&p.stage.status==='accept'))&&
          attempt(()=>fingerprint(m.kitRoot))===m.material)status='AUTHORIZED';
        if(!hasCoverage(p.covers))add('IA-LOBBY-COVERAGE',
          (p.workspaceOnly?'No desk declared. Review Suggestions for setup. ':'')+'No writable paths for this workspace participant.');
      }else add({mandate:'IA-LOBBY-MANDATE-MISSING',steward:'IA-LOBBY-MANDATE-MISSING',observation:'IA-LOBBY-MANDATE-REFUSES',
        declaration:'IA-LOBBY-CAPABILITY-MISSING',capability:'IA-LOBBY-CAPABILITY-MISSING'}[p?.cause]??'IA-LOBBY-DESK-UNRESOLVED',
        'The session is established, and no participant is authorized for this objective.');
    }else add(evidence.code,evidence.why??'The selected workspace has no current session in this conversation.');
  }
  let methods=null,doorway=null;
  if(active){
    methods=attempt(()=>bindings(active.root))??null;
    for(const [key,standing] of Object.entries(methods??{}))if(standing==='missing')add('IA-LOBBY-BINDING-MISSING',key+' is not bound in the active workspace.');
    if(Object.values(methods??{}).includes('unreadable'))add('IA-LOBBY-BINDINGS-UNREADABLE','The active workspace\'s bindings cannot be read.');
    try{doorway=runtime(home,active)}catch(error){add('IA-LOBBY-DESTINATION-UNADMITTED',error instanceof SelectionError?error.message:'The selected release cannot be verified.')}
  }
  let handoff=null;
  if(thread)try{const h=readHandoff(home,thread);if(h)handoff={handoffId:h.id,destination:h.personalRoot?'Personal Lobby':h.name,state:h.state,threadId:h.threadId??null}}catch{add('IA-LOBBY-HANDOFF-MISMATCH','The handoff record cannot be verified.')}
  const seen=new Set();
  const listed=problems.filter(p=>{const key=p.code+p.message;return !seen.has(key)&&seen.add(key)});
  return {schema:'ia.lobby-diagnostic/1',state:status,ok:!listed.some(p=>!['IA-LOBBY-IDENTITY','IA-LOBBY-BINDING-MISSING','IA-LOBBY-COVERAGE','IA-LOBBY-INSTALL-UNCONFIRMED','IA-LOBBY-GUARD-ABSENT'].includes(p.code)),
    launch,lobby:{active:!!state,attached:state?.members.map(m=>({name:m.name,admission:m.selection.kind==='preview'?'preview':'installed'}))??[],
      unavailable:Object.entries(state?.unavailable??{}).map(([name,{code}])=>({name,code}))},
    destination,execution,session,authorization,bindings:methods,door:doorway,handoff,release,server,problems:listed};
}
