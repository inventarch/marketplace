import {lstatSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import { dirname, isAbsolute,join,relative,resolve,sep } from 'node:path';
import {namesSecret} from './repository.mjs';
import {digest,readSmall} from './workbench-source.mjs';
import {readBindings,selectBinding} from './binding.mjs';
import {ledger} from './lifecycle.mjs';
import {LobbyError,say} from './lobby-contract.mjs';
import {one,refs,texts,participant,methodFor,workspaceSteward,shellPolicy,matchesStageDesk,refusalCause} from './desk-evidence.mjs';
import {commandKind} from './codex-shell.mjs';
import {owned} from './desk-files.mjs';
import {lockedKitId,lockedKitRows} from './kit.mjs';

// A declaration narrows what the host may do. Only admitted record references
// participate. Never interpret prose, the display title or a profile as a grant.
export const authority=Symbol('local guard evidence');
export function constraints(data,position){
  const rows=data.rows??[];
  const desks=[...data.extra.values()].filter(d=>d.word==='desk');
  const focus=position.focus;
  const item=position.items.find(i=>i.id===focus.item);
  const stage=item?.stages.find(s=>s.id===focus.stage);
  const denied=cause=>({status:'unresolved',cause});
  if(position.version===undefined)return denied('lifecycle');
  if(focus.item&&!stage)return denied('stage');
  if(data.invalidDesk)return denied('declaration');
  const home=one(rows.filter(r=>r.identity===data.owner&&r.discriminator==='workspace'));
  const steward=workspaceSteward(rows,home);
  const shellOnly=(person,cause)=>({...denied(cause),shellOnly:true,mandates:person.mandates.map(m=>m.identity),
    ...shellPolicy(steward,person),covers:[],moves:[],effects:[],revision:data.context.sourceRevision});
  // An unavailable binding prevents IA focus. A unique, verified participant
  // can still restrict host commands. Never infer that participant on a tie.
  if(focus.pendingDesk&&!stage){
    const candidate=data.desks?.get(focus.pendingDesk);
    const person=candidate?.person;
    if(person?.mandates.length&&methodFor(rows,person.agent.name,data.primary.get(focus.pendingDesk)))
      return shellOnly(person,'desk');
  }
  if(focus[refusalCause])return denied(focus[refusalCause]);
  const desk=one(desks.filter(d=>d.id===focus.deskId&&(!stage||matchesStageDesk(d,stage.desk))));
  if(!desk){
    if(!desks.length&&data.deskWarnings?.length)return denied('declaration');
    if(desks.length&&focus.idle&&!position.total&&steward?.mandates.length)return shellOnly(steward,'desk');
    if(desks.length||stage||position.total)return denied('desk');
    const owner=one(refs(home,'composition','steward','agent'));
    if(!steward)return denied('steward');
    if(!steward.mandates.length)return denied('mandate');
    if(!steward.moves.includes('Observation'))return {...shellOnly(steward,'observation'),workspaceOnly:true};
    return {status:'scoped',desk:data.owner,workspaceOnly:true,owner,...shellPolicy(undefined,steward),mandates:steward.mandates.map(m=>m.identity),
      moves:['Observation'],effects:['read'],covers:[],revision:data.context.sourceRevision};
  }
  const [,workspace]=desk.id.split('/');
  const owner=one(data.edges.filter(e=>e.from===desk.id&&e.predicate==='owner'));
  const agent=one(rows.filter(r=>r.identity===owner?.to&&r.discriminator==='agent'));
  const primary=data.primary?.get(desk.id);
  const person=agent&&participant(rows,workspace,agent.name);
  if(!person||!primary)return denied('declaration');
  if(!person.mandates.length)return denied('mandate');
  const capability=methodFor(rows,agent.name,primary);
  if(!capability)return denied('capability');
  return {status:'scoped',desk:desk.id,owner:agent.name,...shellPolicy(steward,person),capability:capability.name,
    mandates:person.mandates.map(r=>r.identity),moves:person.moves,effects:texts(capability,'execution','effects'),
    covers:person.covers,commands:data.commands?.get(desk.id)??[],revision:data.context.sourceRevision,
    ...(stage?{stage:{id:stage.id,kit:stage.kit,actor:stage.actor,status:stage.status,item:item.id,revision:item.revision}}:{})};
}

// A chat seat can add limits. It cannot replace the objective's desk, resolve
// an ambiguous stage, or confer a capability, file coverage or a method.
export function seatLimits(data,{assignment,position,expires}){
  if(!assignment)return;
  const {hostShell,shellRestrictions}=constraints(data,{...position,focus:{deskId:assignment.deskId}});
  return {hostShell:hostShell===true,shellRestrictions,expires:Date.parse(expires)};
}

// Bind reads to actual source bytes. Never traverse a link or assume an mtime proves freshness.
export function fingerprint(dir,project){
  const parts=[];
  const unverifiable=()=>{throw new LobbyError('IA-LOBBY-SOURCE','A record or kit folder holds a link, or a file that cannot be verified.')};
  let size=0;
  function walk(path){
    const stat=lstatSync(path);
    if(stat.isSymbolicLink()||parts.length>10000)unverifiable();
    if(stat.isDirectory()){
      for(const name of readdirSync(path).sort()){
        if(project&&name.toLowerCase()==='node_modules')continue;
        if(project&&name.toLowerCase()==='desks.json')project.desks=true;
        walk(join(path,name));
      }
    }else{
      if(!stat.isFile()||(size+=stat.size)>67108864)unverifiable();
      parts.push([relative(dir,path),digest(readFileSync(path))]);
    }
  }
  walk(dir);
  return digest(JSON.stringify(parts));
}
export function stamp(root){
  const project={desks:false};
  const sources=fingerprint(join(root,'.ia','src'),project);
  const state=ledger(root);
  return {value:digest(JSON.stringify([sources,state])),desks:project.desks||!!state.floors.length||!!state.items.length};
}

const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function installations(root){
  const source=readSmall(root,join('.ia','distributions.lock.json'));
  return source?lockedKitRows(JSON.parse(source)):[];
}
export function resolved(packet,selection,scope){
  if(!packet||!scope?.revision)return;
  const {binding:b,closure:c,envelope,missing,evidence,effectiveOperations:ops}=packet;
  if(![1,3].includes(packet.contract)||!hex(packet.digest)||!b?.key||!b.capability||!c?.version||
    !hex(c.archive)||!b.kit||!c.kit||packet.scope?.workspace?.revision!==scope.revision||
    !isAbsolute(packet.scope.workspace.root)||relative(selection.root,packet.scope.workspace.root)||
    !Array.isArray(missing)||missing.length||!Array.isArray(evidence?.required)||!Array.isArray(packet.references)||
    ops?.status!=='host-determined'||!Array.isArray(ops.runner)||!isAbsolute(envelope?.kitRoot??''))return;
  const [entry,activity]=b.key.split('.');
  const target=selectBinding(readBindings(selection.root),entry,activity);
  const rows=installations(selection.root);
  const kit=lockedKitId(rows,b.kit);
  if(!kit||lockedKitId(rows,c.kit)!==kit||lockedKitId(rows,target.kit)!==kit||
    target.key!==b.key||target.via!==b.via||target.capability!==b.capability||
    target.profile&&target.profile!==packet.role?.profile)return;
  const kitRoot=realpathSync.native(envelope.kitRoot);
  return {key:b.key,kit,version:c.version,archive:c.archive,capability:b.capability,
    digest:packet.digest,kitRoot,material:fingerprint(kitRoot),runner:ops.runner,required:evidence.required,
    conditional:packet.references.filter(r=>r.when==='activation').map(r=>String(r.identity).split('/').at(-1).slice(0,120))};
}
const graph=new Set('ia_context ia_select ia_get ia_records ia_resolve ia_search ia_traverse ia_read ia_next ia_position ia_vocabulary'.split(' '));
const knowledge=new Set('ia_kb_check ia_kb_search ia_kb_read ia_kb_resolve ia_kb_traverse'.split(' '));
const control=new Set(['ia_method','ia_catalogue','ia_scope']);
// Codex reports every shell call as Bash.
const terminals=new Set(['Bash','exec_command','shell_command']);
const escape=p=>isAbsolute(p)||p==='..'||p.startsWith('..'+sep);
function covered(root,cwd,path,groups){
  if(!path||path.trim()!==path||/[\x00-\x1f*?"<>|]/.test(path)||path.includes('\\')||path.includes(':')||isAbsolute(path)||path.split('/').some(x=>!x||x==='..'||x==='.'||/[. ]$/.test(x)))return false;
  const abs=resolve(cwd,path);
  const name=relative(root,abs).split(sep).join('/');
  if(escape(relative(root,abs))||groups!==whole&&!owned(name,groups))return false;
  let next=root;
  for(const part of name.split('/')){
    next=join(next,part);
    const st=lstatSync(next,{throwIfNoEntry:false});
    if(st&&(st.isSymbolicLink()||st.isFile()&&st.nlink!==1||realpathSync.native(next)!==next))return false;
  }
  return true;
}
const unresolved={
  desk:['IA-LOBBY-DESK-UNRESOLVED','The objective does not match one declared desk or work item.'],
  stage:['IA-LOBBY-ASSIGNMENT','The named work item has no available stage.'],
  lifecycle:['IA-LOBBY-ASSIGNMENT','The local lifecycle ledger cannot be verified.'],
  steward:['IA-LOBBY-MANDATE-MISSING','The workspace declares no desk and no single admitted steward.'],
  declaration:['IA-LOBBY-CAPABILITY-MISSING','The desk has no single admitted owner and method.'],
  mandate:['IA-LOBBY-MANDATE-MISSING','No admitted mandate covers this participant and workspace.'],
  observation:['IA-LOBBY-MANDATE-REFUSES','The workspace mandate does not include Observation.'],
  capability:['IA-LOBBY-CAPABILITY-MISSING','The desk names no single admitted capability.'],
};
// True only when the sidecar is readable and has no answer. A conflict or an
// unsafe file is a different problem and must not be reported as missing.
export function unbound(root,key){
  try{selectBinding(readBindings(root),...key.split('.'));return false}
  catch(error){return error.code==='IA-CORE-NO-METHOD'}
}
// A patch parser may trim more than JavaScript does. Any line that shows ***
// after blanks, controls or non-ASCII characters must be one exact header.
export function patchTargets(input){
  if(typeof input?.command!=='string'||Object.keys(input).some(k=>k!=='command'))return;
  const lines=input.command.trimEnd().split(/\r?\n/);
  if(lines.shift()!=='*** Begin Patch'||lines.pop()!=='*** End Patch')return;
  const targets=[];
  for(const line of lines){
    if(/[\r\u0085\u2028\u2029]/.test(line))return;
    if(!/^[^\x21-\x7e]*\*\*\*/.test(line)||line==='*** End of File')continue;
    const path=/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/.exec(line)?.[1];
    if(!path)return;
    targets.push(path);
  }
  return targets.length?targets:undefined;
}
// Not a value that a workspace record can hold.
const whole=Symbol('own repository');
// A lobby repository without its own method keeps the host's behavior, inside
// its own folder. This is not a sandbox: a shell command is bounded only by the
// host's own sandbox. The exemption ends when the conversation goes elsewhere.
// Text a shell runs is not checked. Every other tool names its paths.
const shells=/^(?:exec_command|shell|shell_command|local_shell|unified_exec|write_stdin|view_image|apply_patch|Write|Edit)$/;
// Return the name of the first argument that may lead outside.
const paths=/(?:path|file|filename|dir|directory|folder|root|uri)s?$|^(?:source|target|destination)s?$/i;
function strays(root,cwd,value,key='',depth=0){
  if(depth>8)return key||'input';
  if(typeof value==='string'){
    if(!paths.test(key))return;
    let path=value;
    if(/^file:/i.test(value))try{path=fileURLToPath(value)}catch{return key}
    else if(/^[a-z][a-z0-9+.-]+:\/\//i.test(value))return;
    const target=resolve(cwd,path);
    // Follow links in the part that exists. The rest cannot hold one yet.
    let real=target;
    // Text that cannot be a path makes the file system throw.
    try{
      while(!lstatSync(real,{throwIfNoEntry:false})&&dirname(real)!==real)real=dirname(real);
      real=resolve(realpathSync.native(real),relative(real,target));
      return escape(relative(root,real))||nested(root,real)?key:undefined;
    }catch{return key}
  }
  if(!value||typeof value!=='object')return;
  for(const [name,item] of Object.entries(value)){
    const stray=strays(root,cwd,item,Array.isArray(value)?key:name,depth+1);
    if(stray)return stray;
  }
}
// Another repository inside this one keeps its own rules.
function nested(root,target,directory=false){
  for(let dir=directory?target:dirname(target);!escape(relative(root,dir))&&relative(root,dir);dir=dirname(dir))
    if(lstatSync(join(dir,'.git'),{throwIfNoEntry:false}))return true;
  return false;
}
// A shell call, in the folder where Codex starts it.
const starts=new Set([...terminals,'shell','local_shell','unified_exec']);
export const startsOutside=(event,root)=>starts.has(event.tool_name)&&escape(relative(root,event.cwd));
// A patch may write about a key file. It may not name one as its target.
export function secretIn({tool_name:tool,tool_input:input}){
  if(['apply_patch','Write','Edit'].includes(tool))return (patchTargets(input)??[]).some(namesSecret);
  const look=(value,depth=0)=>depth>8||(typeof value==='string'?namesSecret(value):!!value&&typeof value==='object'&&Object.values(value).some(v=>look(v,depth+1)));
  return look(input);
}
export function confined(event,root){
  const {tool_name:tool,tool_input:input={}}=event;
  const outside=()=>say('IA-LOBBY-COVERAGE','This conversation may change only its own repository here.');
  if(/^mcp__codex_app__.*(?:create|send|fork|start|handoff|automation)/.test(tool))return say('IA-LOBBY-HANDOFF-REQUIRED','Another conversation needs a prepared handoff.');
  for(const key of ['workdir','cwd'])if(input?.[key]!==undefined){
    try{
      if(typeof input[key]!=='string')return outside();
      const dir=realpathSync.native(resolve(event.cwd,input[key]));
      if(escape(relative(root,dir))||nested(root,dir,true))return outside();
    }
    catch{return outside()}
  }
  const stray=shells.test(tool)?undefined:strays(root,event.cwd,input);
  if(stray)return say('IA-LOBBY-COVERAGE','The argument '+JSON.stringify(stray.slice(0,64))+' is read as a path, and it is not one inside this repository.');
  if(!['apply_patch','Write','Edit'].includes(tool))return;
  const targets=patchTargets(input);
  if(!targets)return say('IA-LOBBY-ARGUMENTS','Unverified patch format.');
  const prefix=root.split(sep).join('/')+'/';
  // The host reads .codex and Git runs .git, so neither is ordinary content.
  if(!targets.every(target=>{
    const path=target.split(sep).join('/');
    const [base,name]=path.startsWith(prefix)?[root,path.slice(prefix.length)]:[event.cwd,path];
    return covered(root,base,name,whole)&&!/(?:^|\/)\.(?:codex|git)(?:\/|$)/i.test(relative(root,resolve(base,name)).split(sep).join('/'))&&!nested(root,resolve(base,name));
  }))return outside();
}
const terminal=new Set(['exec_command','shell','shell_command','local_shell','unified_exec','write_stdin','Bash']);
const assigned=p=>!p?.stage||(['accept','start'].includes(p.stage.status)&&p.stage.actor===p.owner);
export const shellRestrictions=p=>[...new Set([...(p?.shellRestrictions??[]),...(p?.seat?.shellRestrictions??[])])];
// No mandate excludes Execution. This is display evidence and allows nothing.
export const shellUnlimited=p=>assigned(p)&&!shellRestrictions(p).length&&p?.seat?.hostShell!==false&&
  p?.hostShell===true&&(p.status==='scoped'||p.shellOnly===true);
// What refusal() leaves of the shell. 'verified' is one plain read or an exact
// declared command. Only a language-only checkout keeps the host's own shell.
export function localShell(record){
  const p=record?.policy;
  if(record?.peer||record?.crossed)return 'restricted';
  if(record?.languageOnly===true)return 'host';
  return p?.status==='scoped'&&!p.workspaceOnly&&assigned(p)?'verified':'restricted';
}

// Command names select advice only. Never treat a match as evidence
// that a shell is read-only or echo the command into the conversation.
export function readAdvice(event,root){
  const tool=event.tool_name;
  const command=event.tool_input?.cmd??event.tool_input?.command;
  const first=Array.isArray(command)?command[0]:command;
  if(!['Read','Grep','Glob','read_file'].includes(tool)&&!(terminal.has(tool)&&typeof first==='string'&&
    /^\s*(?:rg|grep|git\s+grep|cat|head|tail|get-content|select-string)(?:\s|$)/i.test(first)))return '';
  let bindings;
  try{bindings=readBindings(root)}catch{return ''}
  const tips=[];
  for(const [activity,usage] of [['find','recorded decisions and documents, use ia_kb_search or ia_kb_read'],
    ['structure','workspace relationships, use ia_search or ia_traverse']]){
    try{selectBinding(bindings,'knowledge',activity)}catch{continue}
    tips.push('Resolve knowledge.'+activity+' with ia_method (packetContract 3) first. For '+usage+' if permitted.');
  }
  return tips.join(' ');
}

// The guard cannot decide when a conditional rule applies, so it assumes that
// it does and says so. The agent never gets to treat one as switched off.
export const inForce=record=>record?.method?.conditional?.length?
  ' These rules of the method are in force for this step: '+record.method.conditional.join(', ')+'.':'';
export function refusal(event,selection,record){
  const {root}=selection;
  const tool=event.tool_name;
  const input=event.tool_input??{};
  const ia=tool.startsWith('mcp__ia__')?tool.slice(9):'';
  if(ia&&input.root!==undefined)return say('IA-LOBBY-ROOT-OVERRIDE','Use only the current workspace.');
  if(control.has(ia)||ia==='ia_explorer_assign'&&!record.peer&&!record.crossed&&['take','release'].includes(input.action))return;
  const {policy:p,method:m}=record;
  // A language-only checkout has no desk or kit to select. Keep the
  // session and normal governance checks, including for pre-upgrade clients.
  if(record.languageOnly&&!record.peer&&!record.crossed)return record.lobby?confined(event,root):undefined;
  const read=graph.has(ia)||knowledge.has(ia);
  const patch=['apply_patch','Write','Edit'].includes(tool);
  const shell=terminals.has(tool);
  const publish=ia==='ia_lobby_publish';
  const key=patch||shell||publish?'delivery.change':graph.has(ia)?'knowledge.structure':'knowledge.find';
  // No record can allow these, so do not send the owner to change one.
  if(!read&&!patch&&!shell&&!publish)return say('IA-LOBBY-OPERATION-UNSUPPORTED','Operation unavailable in this host. The guard never allows this tool in a repository with IA records, whatever its mandate says.');
  if(shell&&(p?.status!=='scoped'||p.workspaceOnly))return say('IA-LOBBY-OPERATION-UNSUPPORTED','Operation unavailable in this host. A shell needs a declared desk, and this conversation has none.');
  let command;
  if(shell){
    const plain=typeof input.command==='string'&&Object.keys(input).length===1;
    command=plain?commandKind(input.command,root,event.cwd,p.commands):undefined;
    // Its text cannot show what a command does, so everything but a plain read
    // runs in a sandbox made for this desk. The list counts only without one.
    const gap=command==='read'?'':!plain?'the guard cannot read this call':!record.peer&&escape(relative(root,event.cwd))?'it starts outside this repository':
      record.sandbox?record.sandbox():'its state is unknown here';
    if(gap===null)command='sandboxed';
    if(!command)return say('IA-LOBBY-OPERATION-UNSUPPORTED','The guard cannot verify this command. For '+p.desk+' it allows one plain read from its root, inside the repository (git status, git diff, rg, Get-Content, cat and similar), without pipes, chaining, redirection or variables'+
      (p.commands?.length?', and exactly these from its root: '+p.commands.join('; ')+'.':'.')+' Any other command needs the desk\'s own sandbox, and now '+gap+'. CODEX.md explains it.');
    // The steward and the chat seat can only take a declared command away.
    if(command!=='read'){
      const limits=shellRestrictions(p);
      if(limits.length)return say('IA-LOBBY-MANDATE-REFUSES','Execution is excluded by '+limits.join(', ')+'.');
      if(p.seat?.hostShell===false)return say('IA-LOBBY-DESK-UNRESOLVED','Cannot verify the mandate for this seat.');
    }
  }
  if(p?.status!=='scoped'){
    const [code,why]=unresolved[p?.cause]??unresolved.desk;
    const absent=(read||patch)&&!(record.languageOnly&&graph.has(ia))&&unbound(root,key);
    return say(code,why+(absent?' Separately, '+key+' is not bound in this workspace.':''));
  }
  const move=read||command==='read'?'Observation':command||publish?'Execution':'Synthesis';
  const effect=publish?'external-write':read||command==='read'?'read':'local-write';
  if(!p.moves.includes(move)||!p.effects.includes(effect))return say('IA-LOBBY-MANDATE-REFUSES',p.workspaceOnly?'This workspace declares no desk, so the guard allows only reading for '+p.desk+'.':
    p.moves.includes(move)?'The method of '+p.desk+' does not list the effect '+effect+'.':'Desk mandate refuses '+move+' for '+p.desk+'.');
  if(!assigned(p))return say('IA-LOBBY-ASSIGNMENT','No current matching stage assignment.');
  if(patch||publish||command&&command!=='read'){
    if(p.stage&&p.stage.status!=='start')return say('IA-LOBBY-ASSIGNMENT','The stage has not started.');
  }
  if(patch){
    const targets=patchTargets(input);
    if(!targets)return say('IA-LOBBY-ARGUMENTS','Unverified patch format.');
    // It names the desk's own commands and the default desk.
    if(targets.some(target=>/(?:^|[\\/])desks\.json$/i.test(target)))return say('IA-LOBBY-COVERAGE','A desk cannot change a desk declaration. The workspace owner does that.');
    if(!targets.every(target=>{
      if(!record.peer)return covered(root,event.cwd,target,p.covers);
      const absolute=target.split(sep).join('/');
      const prefix=root.split(sep).join('/')+'/';
      return absolute.startsWith(prefix)&&covered(root,root,absolute.slice(prefix.length),p.covers);
    }))return say('IA-LOBBY-COVERAGE',p.covers.some(group=>!group.length)?'A mandate for '+p.desk+' declares no coverage, so no file is writable.':'Patch outside desk coverage or unverified target.');
  }
  if(record.languageOnly&&record.peer&&read&&p.workspaceOnly&&graph.has(ia))return;
  if(!m&&record.unverified===key)return say('IA-LOBBY-EVIDENCE-REQUIRED','The '+key+' packet has missing operations or does not match this desk, revision and binding.');
  if(!m||m.key!==key)return unbound(root,key)?say('IA-LOBBY-BINDING-MISSING',key+' is not bound in .ia/bindings.json of this workspace.'):
    say('IA-LOBBY-METHOD-REQUIRED','Resolve '+key+' with ia_method (packetContract 3) for the current desk and revision first.');
  const rows=!read||p.stage?.kit?installations(root):[];
  const required=lockedKitId(rows,p.stage?.kit);
  if(p.stage?.kit&&required!==m.kit){
    const match=one(rows.filter(({row})=>typeof row?.id==='string'&&row.id.split('/').pop().replace(/-kit$/,'')===required));
    if(match?.row.id!==m.kit)return say('IA-LOBBY-ASSIGNMENT','Stage kit mismatch.');
  }
  if(m.required.length)return say('IA-LOBBY-EVIDENCE-REQUIRED','The method requires check evidence, and this guard has no way to record it.');
  if(!read){
    const pkg=one(rows.filter(({row})=>row?.id===m.kit))?.row;
    if(pkg?.archive!==m.archive||pkg.version!==m.version)return say('IA-LOBBY-METHOD-STALE','Effective kit differs from project lock: '+m.kit+' '+m.version+' was served and '+(pkg?.version??'none')+' is locked.');
  }
  if(fingerprint(m.kitRoot)!==m.material)return say('IA-LOBBY-METHOD-STALE','Kit changed. Resolve the method again.');
  // The runner lists every check a kit offers. Only required ones count.
  // A rule that may apply is in force, like one that always does. See inForce.
}
