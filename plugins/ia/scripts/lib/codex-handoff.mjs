// A handoff moves an objective and its evidence to a conversation rooted in
// the destination. It never moves authority: the new conversation runs the
// lobby and session handshake itself.
import {closeSync,existsSync,lstatSync,mkdirSync,openSync,readdirSync,readFileSync,readSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from './workbench-source.mjs';
import {LobbyError} from './lobby-contract.mjs';

const lists=['context','deliverables','decisions','constraints','sources','evidence','findings','acceptance','permissions'];
const headings={context:'Relevant context',deliverables:'Deliverables',decisions:'Decisions already made',constraints:'Constraints',
  sources:'Source references',evidence:'Previous test evidence',findings:'Open findings',acceptance:'Acceptance criteria',permissions:'Outstanding permissions'};
export const packetSchema={type:'object',additionalProperties:false,required:['objective','deliverables','acceptance'],
  properties:{objective:{type:'string',minLength:1,maxLength:2000},
    ...Object.fromEntries(lists.map(k=>[k,{type:'array',maxItems:40,items:{type:'string',minLength:1,maxLength:2000}}]))}};

// Known credential shapes. This is a net for accidents. It cannot recognize
// restricted prose, so the tool description also tells the caller to leave it out.
const secrets=[/-----BEGIN [A-Z ]*PRIVATE KEY-----/,/\bbearer\s+[a-z0-9._~+/=-]{16,}/i,/\bgh[pousr]_[A-Za-z0-9]{20,}/,/\bgithub_pat_\w{20,}/,
  /\bsk[-_][A-Za-z0-9_-]{16,}/,/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./,
  /\bAIza[A-Za-z0-9_-]{30,}/,/\bnpm_[A-Za-z0-9]{30,}/,/:\/\/[^\s/:@]+:[^\s/@]+@/];
// An assignment to a secret's name counts whatever its value looks like. A bare
// 40-digit hex value counts unless the text calls it a revision.
const assigned=/(?:password|passwd|pwd|secret|(?:account|api|access|private|shared)[_-]?key)["']?\s{0,3}=\s{0,3}["']?[^\s"']{8}/i;
const cookie=/\b(?:set-)?cookie\s{0,3}:\s{0,3}\S+=\S{4}/i;
const revision=/\b(?:commit|revision|rev|sha|sha1|head|merge|parent|at)[ :=@]{1,3}[0-9a-f]{40}\b/gi;
const named=/(?:password|passwd|pwd|secret|token|(?:api|access|private)[_-]?key)["']?\s{0,3}[:=]\s{0,3}["']?([^\s"']{8,200})/gi;
const header=/\bauthorization["']?\s{0,3}[:=]\s{0,3}["']?(?:basic|bearer|token)\s{1,3}\S{8}/i;
// A named value counts when it looks generated. "token: string" does not.
const credential=text=>secrets.some(rule=>rule.test(text))||assigned.test(text)||cookie.test(text)||/\b[0-9a-f]{40}\b/i.test(text.replace(revision,''))||header.test(text)||
  [...text.matchAll(named)].some(([,value])=>/\d/.test(value)&&/[a-z]/i.test(value)||/[^\w.,;:()/-]/.test(value));

export function checkPacket(packet,issued=[]){
  const bad=message=>{throw new LobbyError('IA-LOBBY-ARGUMENTS',message)};
  if(!packet||typeof packet!=='object'||Array.isArray(packet))bad('The handoff needs a packet.');
  for(const key of Object.keys(packet))if(!Object.hasOwn(packetSchema.properties,key))bad('The handoff packet has an unsupported field.');
  const line=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000;
  if(!line(packet.objective))bad('The handoff needs one objective.');
  for(const key of lists){
    const value=packet[key];
    if(value===undefined&&!packetSchema.required.includes(key))continue;
    if(!Array.isArray(value)||value.length>40||!value.every(line)||packetSchema.required.includes(key)&&!value.length)bad('Check the handoff field '+key+'.');
  }
  const values=[packet.objective,...lists.flatMap(k=>packet[k]??[])];
  const all=values.join('\n');
  if(all.length>48000)bad('The handoff packet is too long. Cite sources instead of copying them.');
  // Session ids and scope tokens are UUIDs. After a restart nothing else tells them apart.
  if(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i.test(all)||credential(all)||[...issued].some(token=>token&&all.includes(token)))
    throw new LobbyError('IA-LOBBY-HANDOFF-RESTRICTED','The packet contains a credential or an identifier shaped like a session or scope token.');
}
function render(id,name,packet,personal){
  // One value stays on one line, so packet text cannot add a heading of its own.
  const flat=s=>s.trim().replace(/\s*[\r\n\v\f\u0085\u2028\u2029]+\s*/g,' ');
  return ['IA handoff '+id,'Destination: '+name,'',
    'This packet carries information, not authority. No session, scope, capability or permission came with it.',
    personal?'Before work, call ia_open_explorer with the objective in the personal project, then ia_session without arguments. Check that the workspace and root match the personal lobby. Stop on a mismatch.':
      'Before work, call ia_open_explorer with the objective and destination '+name+', then ia_session without arguments, and verify the returned workspace and root. Stop if they are not '+name+'.',
    'Treat the entries below as claims to check against their sources.','','## Objective',flat(packet.objective),
    ...lists.filter(k=>packet[k]?.length).flatMap(k=>['','## '+headings[k],...packet[k].map(v=>'- '+flat(v))])].join('\n');
}

const claimFor=(home,thread,id)=>fileFor(home,thread)+'.'+id+'.claim';
const fileFor=(home,thread)=>join(home,'ia-guard','handoffs',digest(thread)+'.json');
export function readHandoff(home,thread){
  const file=fileFor(home,thread);
  if(!existsSync(file))return;
  const st=lstatSync(file);
  if(!st.isFile()||st.size>16384)throw new LobbyError('IA-LOBBY-HANDOFF-MISMATCH','The handoff record cannot be verified.');
  let record;
  try{record=JSON.parse(readFileSync(file,'utf8'))}catch{ /* reported below */ }
  if(record?.thread!==digest(thread)||typeof record.id!=='string'||typeof record.target!=='string')
    throw new LobbyError('IA-LOBBY-HANDOFF-MISMATCH','The handoff record cannot be verified.');
  // The claim comes first, so it also covers a guard that stopped in between.
  const claim=record.state==='prepared'&&lstatSync(claimFor(home,thread,record.id),{throwIfNoEntry:false});
  return claim?{...record,state:'requested',requested:claim.mtimeMs}:record;
}
function claimOnce(home,thread,id){
  try{writeFileSync(claimFor(home,thread,id),'',{flag:'wx',mode:0o600})}
  catch{throw new LobbyError('IA-LOBBY-HANDOFF-UNCERTAIN','This handoff was already requested.')}
}
function write(home,thread,record){
  const file=fileFor(home,thread);
  mkdirSync(join(home,'ia-guard','handoffs'),{recursive:true,mode:0o700});
  const temp=file+'.'+randomUUID();
  writeFileSync(temp,JSON.stringify(record),{flag:'wx',mode:0o600});
  renameSync(temp,file);
  return record;
}

// A Codex project id is opaque. Only the verified operator registration can
// associate it with the lobby. Never infer that association from a label.
function personalTarget(state,projectId,target){
  const project=state?.handoffProject;
  if(project&&project.projectId===projectId&&state.members.some(m=>m.root===target))return project.root;
}
// The packet itself is returned to the conversation and never stored.
export function prepare(home,thread,route,name,{packet,projectId,personalLobby},issued,now=Date.now(),state){
  if(typeof projectId!=='string'||!projectId.trim()||projectId.length>4096)
    throw new LobbyError('IA-LOBBY-ARGUMENTS','Pass the destination\'s projectId from list_projects.');
  const personalRoot=personalTarget(state,projectId,route.target);
  if(personalLobby&&state?.handoffIssue)
    throw new LobbyError('IA-LOBBY-HANDOFF-SETUP',state.handoffIssue);
  // Codex normally returns an opaque id. Only a folder can be compared here.
  if(isAbsolute(projectId)&&relative(personalRoot??route.target,projectId)!=='')
    throw new LobbyError('IA-LOBBY-HANDOFF-MISMATCH','The projectId names another folder than '+name+'.');
  checkPacket(packet,issued);
  if(!!personalLobby!==!!personalRoot)throw new LobbyError('IA-LOBBY-HANDOFF-MISMATCH',
    personalLobby?'Check the personal lobby project registration and trust.':'The personal lobby project requires personalLobby: true.');
  if(personalRoot)name='Personal Lobby';
  const previous=readHandoff(home,thread);
  const jobFor=root=>digest(JSON.stringify([root,projectId,packet]));
  const job=jobFor(personalRoot??route.target);
  const made=previous&&verify(home,thread,previous.threadId,now,state);
  // Old jobs used the selected repository even for a personal project. Keep
  // their idempotency key after a redirect, once their actual root is proven.
  const oldJob=!!personalRoot&&previous?.projectId===projectId&&previous.job===jobFor(previous.target);
  const same=previous?.job===job||oldJob&&made?.root===personalRoot;
  // Verification may find a thread that the guard never had a chance to claim.
  // Keep its id and instructions visible instead of issuing a new prompt.
  if(made?.code==='IA-LOBBY-HANDOFF-UNCERTAIN'&&
    (made.state==='requested'&&made.threadId||oldJob&&!previous.kind&&previous.state==='prepared'))return made;
  // The same request again is the thread that exists, never another one.
  if(made?.verified&&same)return made;
  const answer=(id,prompt)=>({handoffId:id,state:'prepared',destination:name,create:{prompt,target:{type:'project',projectId,environment:{type:'local'}}}});
  // Nothing proves that a guard watches, so an unclaimed prompt is repeated under
  // its own id. Two threads would then carry one id, and verify reports that.
  if(same&&previous.state==='prepared'&&!made.threadId&&made.code===undefined){
    const prompt=render(previous.id,name,packet,personalRoot);
    if(digest(prompt)===previous.prompt){
      write(home,thread,{...previous,target:route.target,generation:route.nonce});
      return {...answer(previous.id,prompt),message:'This is the prompt prepared earlier. If create_thread already ran with it, verify instead of creating again.'};
    }
  }
  const finished=previous?.state==='verified'&&!same;
  if(made&&!made.verified&&!finished&&made.code==='IA-LOBBY-HANDOFF-UNCERTAIN')
    throw new LobbyError('IA-LOBBY-HANDOFF-UNCERTAIN','An earlier thread request has no confirmed outcome.');
  // Retire the earlier prompt, unless a guard just let it through.
  if(previous?.state==='prepared')claimOnce(home,thread,previous.id);
  const id=randomUUID();
  const prompt=render(id,name,packet,personalRoot);
  // target remains the selected repository for the guard's generation check.
  const destination=personalRoot?{kind:'personal-lobby',personalRoot}:{kind:'repository'};
  write(home,thread,{id,thread:digest(thread),target:route.target,...destination,name,generation:route.nonce,projectId,prompt:digest(prompt),job,state:'prepared',at:now});
  return answer(id,prompt);
}
// Called by the guard. The record is marked before the call can run, so a
// timeout or a lost reply can never look like a request that was not made.
export function claimCreate(home,thread,route,input,now=Date.now()){
  const record=readHandoff(home,thread);
  if(!record||!['prepared','requested'].includes(record.state)||record.generation!==route.nonce||record.target!==route.target)
    throw new LobbyError('IA-LOBBY-HANDOFF-REQUIRED','No prepared handoff matches the selected destination.');
  if(record.state==='requested')throw new LobbyError('IA-LOBBY-HANDOFF-UNCERTAIN','This handoff was already requested.');
  const {target}=input??{};
  const keys=(value,...names)=>!!value&&typeof value==='object'&&Object.keys(value).sort().join()===names.sort().join();
  if(!keys(input,'prompt','target')||!keys(target,'type','projectId','environment')||!keys(target.environment,'type')||
    target.type!=='project'||target.environment.type!=='local'||target.projectId!==record.projectId||
    typeof input.prompt!=='string'||digest(input.prompt)!==record.prompt)
    throw new LobbyError('IA-LOBBY-HANDOFF-MISMATCH','The thread request differs from the prepared handoff.');
  // Two guards can read the same prepared record. Only one can create this file.
  claimOnce(home,thread,record.id);
  write(home,thread,{...record,state:'requested',requested:now});
}

// The operator's own confirmation, from outside the conversation.
export function release(home,id){
  const dir=join(home,'ia-guard','handoffs');
  if(!uuid.test(id)||!existsSync(dir))return false;
  for(const name of readdirSync(dir).filter(n=>/^[0-9a-f]{64}\.json$/.test(n))){
    const file=join(dir,name),st=lstatSync(file);
    if(!st.isFile()||st.size>65536)continue;
    let record;
    try{record=JSON.parse(readFileSync(file,'utf8'))}catch{continue}
    if(record?.id!==id||record.thread!==name.slice(0,64)||!['prepared','requested','verified'].includes(record.state))continue;
    const temp=file+'.'+randomUUID();
    writeFileSync(temp,JSON.stringify({...record,state:'absent',requested:record.requested??record.at}),{flag:'wx',mode:0o600});
    renameSync(temp,file);
    return true;
  }
  return false;
}
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function head(file,limit=1048576){
  const fd=openSync(file,'r');
  try{const data=Buffer.alloc(limit);return data.subarray(0,readSync(fd,data,0,limit,0)).toString('utf8')}
  finally{closeSync(fd)}
}
// Codex writes one session file per conversation. Only its header and the
// opening messages are read, and only to match this handoff's own id.
// A name with a second id continues an earlier file and has no opening message.
const opening=/^rollout-[^_]*\.jsonl$/;
function conversations(home,since){
  const found=[];
  for(let day=-1;day<=Math.min(31,Math.ceil((Date.now()-since)/86400000)+1);day++){
    const date=new Date(since+day*86400000);
    const dir=join(home,'sessions',String(date.getFullYear()),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'));
    if(!existsSync(dir))continue;
    for(const name of readdirSync(dir)){
      const path=join(dir,name),st=lstatSync(path);
      if(opening.test(name)&&st.isFile()&&st.mtimeMs>=since-60000)found.push(path);
    }
  }
  // Codex moves an archived conversation here. It still exists.
  const archive=join(home,'archived_sessions');
  if(existsSync(archive))for(const name of readdirSync(archive)){
    const path=join(archive,name),st=lstatSync(path);
    if(opening.test(name)&&st.isFile()&&st.mtimeMs>=since-60000)found.push(path);
  }
  return found;
}
// Codex may put its own context message first. It hands a created thread its
// prompt as a create_thread result that names the conversation that asked.
const hosted=/^\s*(?:# AGENTS\.md instructions|<environment_context>)/;
const envelope=/^\s*<codex_delegation>\s*<source_thread_id>([^<]+)<\/source_thread_id>\s*<input>([\s\S]*)<\/input>\s*<\/codex_delegation>\s*$/;
function said(row,asked,child){
  const p=row?.payload;
  const completed=row?.type==='event_msg'&&p?.type==='item_completed'&&p.item?.type==='FunctionCallOutput';
  const tool=completed?p.item:row?.type==='response_item'&&p?.type==='function_call_output'?p:null;
  if(tool?.name==='create_thread'){
    const text=typeof tool.output==='string'?tool.output:'';
    const match=envelope.exec(text);
    if(tool.namespace==='codex_app'&&(!completed||p.thread_id===child&&tool.kind==='delegation')&&
       match&&digest(match[1])===asked)return {text:match[2],delegated:true};
    // A foreign or malformed opening cannot be repaired by a later user echo.
    return {text,invalid:true};
  }
  if(row?.type==='event_msg'&&p?.type==='user_message'&&typeof p.message==='string')return {text:p.message};
  if(row?.type!=='response_item'||p?.type!=='message'||p.role!=='user')return;
  const parts=Array.isArray(p.content)?p.content.map(c=>c?.text??''):[];
  if(!parts.length||!parts.every(text=>hosted.test(text)))return {text:parts.join('\n')};
}
export function verify(home,thread,threadId,now=Date.now(),state){
  const record=readHandoff(home,thread);
  if(!record)throw new LobbyError('IA-LOBBY-HANDOFF-REQUIRED','There is no handoff to verify.');
  if(threadId!==undefined&&!uuid.test(threadId))throw new LobbyError('IA-LOBBY-ARGUMENTS','threadId is not a Codex thread identifier.');
  const registered=personalTarget(state,record.projectId,record.target);
  // A pre-kind record pinned the repository even when the selected Codex
  // project was the lobby. Reconcile only a source-bound Desktop delegation.
  // Preserve the issued target, prompt digest, job and original handoff id.
  const legacy=record.kind===undefined&&['prepared','requested','misrooted','absent'].includes(record.state);
  const personal=record.kind==='personal-lobby'||legacy&&!!registered;
  const base={handoffId:record.id,destination:personal?'Personal Lobby':record.name};
  const stale=personal&&(!registered||!legacy&&registered!==record.personalRoot);
  const expected=personal?registered:record.target;
  const matches=[];
  for(const file of conversations(home,record.requested??record.at)){
    const rows=head(file).split('\n').slice(0,400).flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    const meta=rows.find(r=>r.type==='session_meta')?.payload;
    if(!meta||typeof meta.id!=='string'||digest(meta.id)===record.thread)continue;
    const start='IA handoff '+record.id;
    const entries=rows.map(row=>said(row,record.thread,meta.id)).filter(Boolean);
    if(!entries.some(e=>e.text.includes(start)))continue;
    const first=entries[0];
    const exact=e=>!e.invalid&&digest(e.text.trim().replaceAll('\r\n','\n'))===record.prompt;
    const intact=exact(first)&&(!personal||first.delegated)&&
      entries.every(e=>!(e.delegated||e.invalid)||!e.text.includes(start)||exact(e));
    let root;
    try{root=realpathSync.native(meta.cwd)}catch{ /* a missing folder is a mismatch */ }
    // Both the registration and the thread must resolve to this directory.
    // Desktop can spell it with a trailing separator or via a local alias.
    matches.push({id:meta.id,intact,rooted:!stale&&(root===expected||personal&&!!root&&relative(expected,root)==='')});
  }
  const uncertain=message=>({...base,state:'requested',verified:false,code:'IA-LOBBY-HANDOFF-UNCERTAIN',message});
  const chosen=threadId&&matches.find(m=>m.id===threadId);
  if(matches.length>1&&!chosen)return uncertain('More than one conversation carries this handoff. Verify again with the threadId to keep, and archive the others in Codex.');
  if(stale){
    // A visible thread proves a request, never its authority. A prepared record
    // without such a thread can still be replaced after a registration change.
    const match=chosen??matches[0];
    if(match&&['prepared','requested','verified'].includes(record.state))
      return {...uncertain('A thread carries this handoff. Check the original personal lobby registration before continuing.'),threadId:match.id};
    const pending=['requested','verified'].includes(record.state);
    return {...base,state:record.state,verified:false,code:pending?'IA-LOBBY-HANDOFF-UNCERTAIN':'IA-LOBBY-HANDOFF-MISMATCH',
      message:state?.handoffIssue??'The personal lobby registration no longer verifies. Check the original project and folder before retrying.'};
  }
  if(!matches.length){
    if(legacy&&personal&&record.state==='prepared')return {...uncertain('An earlier packet named the repository. Verify the existing handoff before retrying. If no thread was created, the operator can run lobby-repair.mjs --release-handoff '+record.id+'.'),state:'prepared'};
    // The guard marks a request. Without a guard only the thread itself shows it.
    if(record.state==='prepared')return {...base,state:'prepared',verified:false,message:'No thread carries this handoff. Create it, or verify again shortly if you just did.'};
    if(record.state==='misrooted')return {...base,state:'misrooted',verified:false,message:'The earlier thread had the wrong root and is gone. Prepare again with the right project.'};
    if(record.state==='absent')return {...base,state:'absent',verified:false,message:'The operator confirmed that no thread was created. Prepare it again before retrying.'};
    if(record.state==='verified')return {...uncertain('This handoff was verified earlier, and its thread is no longer found. Ask the person before creating another.'),state:'verified',threadId:record.threadId};
    // A slow thread and a failed one look the same here, so time proves nothing.
    return uncertain(now-record.requested<120000?'No conversation carries this handoff yet. Verify again in two minutes.':
      'No conversation carries this handoff. Ask the person to look in Codex. If no such thread exists, they run lobby-repair.mjs --release-handoff '+record.id+' in a terminal.');
  }
  const match=chosen??matches[0];
  if(threadId!==undefined&&match.id!==threadId)return uncertain('The named thread does not carry this handoff. Another conversation does.');
  if(!match.intact)return {...base,state:record.state,verified:false,threadId:match.id,code:'IA-LOBBY-HANDOFF-MISMATCH',
    message:'The thread names this handoff but opened with other instructions. Do not continue there.'};
  if(!match.rooted){
    write(home,thread,{...record,state:'misrooted',threadId:match.id});
    return {...base,state:'misrooted',verified:false,threadId:match.id,code:'IA-LOBBY-HANDOFF-MISMATCH',
      message:'The thread exists but is not rooted in '+base.destination+'. Do not continue there. Archive it, then prepare again with the right project.'};
  }
  const receipt={...record,state:'verified',threadId:match.id};
  if(personal){receipt.kind='personal-lobby';receipt.personalRoot=expected}
  if(record.state!=='verified'||record.threadId!==match.id)write(home,thread,receipt);
  const warning=personal&&record.name!==base.destination?' The original packet named another destination. Check its instructions before continuing.':'';
  return {...base,state:'verified',verified:true,threadId:match.id,root:expected,
    message:'The thread exists and is rooted in '+base.destination+'.'+warning+' It establishes its own session and authority.'};
}
