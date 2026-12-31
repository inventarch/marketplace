import {doorRefusal} from './lobby-contract.mjs';
import {lstatSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {homedir} from 'node:os';
import {boundary,digest} from './workbench-source.mjs';
import {createWorkbench} from './workbench.mjs';

const exact=path=>isAbsolute(path)&&realpathSync.native(path)===resolve(path);
function bytes(file){
  const stat=lstatSync(file);
  if(!stat.isFile()||stat.size>65536||!exact(file))throw Error('Invalid personal index');
  return readFileSync(file);
}
const read=file=>JSON.parse(bytes(file).toString('utf8'));

// Only the owner-reviewed intake profile participates. Do not inject private
// prose into model instructions or expose the lobby's work ledger to peers.
function assistant(folder,pointer){
  const sources=['workspace.ia','desks/personal-assistant.ia'].map(f=>bytes(join(folder,'.ia','src',f)));
  if(!sources.every((data,i)=>digest(data)===pointer.identity?.[i]))return false;
  const [workspace,profile]=sources.map(data=>data.toString('utf8'));
  return workspace.includes('private-agent @agent personal-assistant')&&
    ['@agent-profile personal-assistant-profile','@harness personal-lobby-harness',
     'implementation lobby-intake-router','target @agent-profile personal-assistant-profile',
     'moves [Observation, Verification, Delegation]'].every(line=>profile.includes(line));
}
const inside=(root,dir)=>{
  const r=relative(root,dir);
  return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);
};
const label=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9 -]{0,64}$/i.test(s);
const normalize=s=>String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ')??'';

// The private pointer pins the selected Office folder. Neither a checkout nor
// a tool argument can add a member. Office removal invalidates existing cards.
export const membership=(home,cwd,authorize)=>registry(home,cwd,authorize).state;
// broken: a lobby is configured and cannot be verified. That is different from
// a project that no verified registry lists.
// Called by the server after a selection from a verified registry.
export function remember(home,state){
  const file=join(home,'ia-guard','members.json'),data=JSON.stringify({roots:state.listed});
  try{if(bytes(file).toString('utf8')===data)return}catch{ /* written below */ }
  const temp=file+'.'+randomUUID();
  writeFileSync(temp,data,{flag:'wx',mode:0o600});
  renameSync(temp,file);
}
export function registry(home,cwd,authorize){
  if(!lstatSync(join(home,'ia-guard','lobby.json'),{throwIfNoEntry:false}))return {};
  try{const state=verified(home,cwd,authorize);if(state)return {state};if(state===false)return {}}
  catch{ /* told apart below */ }
  // A project is unaffected only when neither the unverified registry nor the
  // last verified one lists it. An edit cannot lift a restriction.
  try{
    const root=authorize(cwd);
    if(!root)return {};
    const remembered=join(home,'ia-guard','members.json');
    const known=lstatSync(remembered,{throwIfNoEntry:false})?read(remembered).roots:undefined;
    if(known&&(!Array.isArray(known)||known.includes(root)))return {broken:true};
    let index;
    try{
      const pointer=read(join(home,'ia-guard','lobby.json'));
      if(root===resolve(pointer.folder))return {};
      index=read(join(resolve(pointer.folder),'.ia','office','projects.json'));
    }catch(error){
      // The folder is gone or damaged. The last verified list still decides.
      if(known)return {};
      throw error;
    }
    if(!index.projects.some(p=>p.members.some(m=>m.root===root)))return {};
  }catch{ /* unreadable, so nothing shows that it is not affected */ }
  return {broken:true};
}
// What the owner would confirm: the same private folder and members as now,
// with the current bytes of the three pinned files. Never another folder.
export function renewal(home){
  const file=join(home,'ia-guard','lobby.json');
  const pointer=read(file);
  if(pointer.version!==1||!isAbsolute(pointer.folder??'')||!exact(pointer.folder))throw Error('The pointer does not name one ordinary private folder.');
  const folder=resolve(pointer.folder);
  const names=['workspace.ia','desks/personal-assistant.ia'];
  const identity=names.map(f=>digest(bytes(join(folder,'.ia','src',f))));
  const index=read(join(folder,'.ia','office','projects.json'));
  const next={...pointer,digest:digest(JSON.stringify(index)),identity};
  if(!assistant(folder,next))throw Error('The private folder no longer holds the reviewed intake profile.');
  const changed=names.filter((_,i)=>identity[i]!==pointer.identity?.[i]).map(f=>'.ia/src/'+f);
  if(next.digest!==pointer.digest)changed.push('.ia/office/projects.json');
  // Grouping and terms decide what a conversation can reach, so show both.
  const projects=(index.projects??[]).map(p=>({name:p.name,members:(p.members??[]).map(m=>({name:m.name,root:m.root,terms:m.terms}))}));
  const members=projects.flatMap(p=>p.members);
  if(!members.length||!members.every(m=>label(m.name)&&typeof m.root==='string'&&isAbsolute(m.root)))throw Error('The project registry lists no valid member.');
  return {file,folder,before:bytes(file).toString('utf8'),next,changed,projects,members};
}
function verified(home,cwd,authorize){
    const pointer=read(join(home,'ia-guard','lobby.json'));
    if(pointer.version!==1||!exact(pointer.folder))return;
    const folder=resolve(pointer.folder);
    const prefs=read(pointer.preferences);
    if(!isAbsolute(prefs.personal_lobby_folder)||resolve(prefs.personal_lobby_folder)!==folder)return;
    for(const base of [home,join(homedir(),'.ia'),process.env.IA_HOME].filter(Boolean)){
      if(inside(resolve(base),folder))return;
    }
    const root=authorize(cwd);
    if(!root||!inside(root,cwd))return false;
    try{if(boundary(cwd,root).root!==root)return false}catch{return false}
    if(!assistant(folder,pointer))return;
    const file=join(folder,'.ia','office','projects.json');
    const index=read(file);
    if(index.version!==1||digest(JSON.stringify(index))!==pointer.digest)return;
    const matches=index.projects.filter(p=>p.members.some(m=>m.root===root));
    if(!matches.length)return false;
    if(matches.length!==1)return;
    const [project]=matches;
    if(!label(project.name)||project.members.length>32)return;
    const roots=new Set(),names=new Set();
    const members=[];
    for(const member of project.members){
      const {root:path,name,terms}=member;
      if(!label(name)||!isAbsolute(path)||roots.has(path)||names.has(normalize(name))||
        !Array.isArray(terms)||terms.length>64||!terms.every(label))return;
      roots.add(path);names.add(normalize(name));
      try{
        if(!exact(path)||authorize(path)!==path||inside(folder,path)||inside(path,folder))continue;
        if([home,join(homedir(),'.ia'),process.env.IA_HOME].filter(Boolean).some(base=>inside(resolve(base),path)))continue;
        const selection=boundary(path,path);
        members.push({...member,selection});
      }catch{ /* unavailable member never becomes a different workspace */ }
    }
    if(!members.some(m=>m.root===root))return;
    // The private folder may receive a thread. It is never a peer repository,
    // a selectable execution root or a source of authority for this session.
    let handoffProject,handoffIssue;
    if(typeof pointer.codexProjectId==='string'&&pointer.codexProjectId.trim()&&
       pointer.codexProjectId===pointer.codexProjectId.trim()&&pointer.codexProjectId.length<=4096&&
       (!isAbsolute(pointer.codexProjectId)||pointer.codexProjectId===folder)){
      try{
        if(authorize(folder)!==folder)handoffIssue='The personal lobby folder is not trusted as its own Codex project.';
        else if(index.projects.some(p=>p.members.some(m=>inside(folder,m.root)||inside(m.root,folder))))
          handoffIssue='The personal lobby folder overlaps an attached repository.';
        else{
          handoffIssue='Check .ia/distributions.lock.json in the personal lobby for a supported IA language and package.json for compatible exact CLI and door versions.';
          if(boundary(folder,folder).kind==='installed'){
            handoffProject={projectId:pointer.codexProjectId,root:folder};
            handoffIssue=undefined;
          }
        }
      }catch{handoffIssue??='Codex trust for the personal lobby folder could not be verified.'}
    }else if(typeof pointer.codexProjectId!=='string'||!isAbsolute(pointer.codexProjectId)){
      handoffIssue='Set codexProjectId to the exact personal lobby project ID from list_projects, without surrounding spaces.';
    }
    const version=digest(JSON.stringify(handoffProject?[pointer,root,members,handoffProject]:[pointer,root,members]));
    return {project,root,members,listed:index.projects.flatMap(p=>p.members.map(m=>m.root)),version,handoffProject,handoffIssue};
}

// These rules only read a sentence. They pick no authority: the destination's own
// records still decide what is allowed there.
// A consulted source is not a destination. Only an explicit phrase makes it one,
// and only inside its own clause. Anything less certain stays a destination.
const consulted=/(?:^| )(?:using|per|consulting|referencing|based on|according to|guided by|informed by)((?: \S+){0,2}) $/;
const breaks=/ (?:rewrite|add|remove|move|copy|build|create|make|write|integrate|replace|delete|and|or|then|also|plus|but|while|in|into|to|for|within|inside|on|update|change|fix|edit) /;
// A comparison or an origin says where something comes from, not where work goes.
const compared=/ (?:like|call|calls|calling|use|uses|that|which|matching|mirroring|from|as in|same as|similar to|compared (?:to|with)|modell?ed on|copied from)(?: \S+){0,2} $/;
// A repository named by kind that is no member. The work may belong there.
const kinds=/(?<= )(\S+)(?= (?:repo|repository|codebase|service|project|workspace|website|client|storefront) )/g;
const plain=new Set('the this that a an our my your its their each every any new same other one whole current own single in to of for and or'.split(' '));
// A name is certain only right after a work verb or a place word, or as the
// subject that needs the work. Anything else is a question for the person.
const aims=new Set('add adjust audit build change check clean continue correct create debug describe diagnose deploy document edit explain explore extend finish fix implement improve inspect install integrate investigate make migrate modify open optimize package plan polish publish read rebuild redesign refactor release remove rename repair replace resume review rework rewrite ship simplify start summarize test tidy update upgrade validate write in into inside within to on at'.split(' '));
const stops=new Set('a an the our my your its this that these those new native existing current whole main own'.split(' '));
const joins=new Set('using per with of from and or by like than which for about as is are out off via between match against'.split(' '));
const subject=/^ (?:needs?|requires?|must|should|has to) (?!(?:to )?(?:not|never|no|nothing|stay|remain|keep|wait|continue|be (?:left|kept|ignored|excluded|skipped)) )/;
function aimed(before,after){
  const words=before.trim().split(' ').filter(Boolean),count=words.length;
  while(stops.has(words.at(-1)))words.pop();
  if(!words.length)return !after.trim()||subject.test(after);
  // Or a short topic, such as "canvas guide".
  return aims.has(words.at(-1))||count===1&&!joins.has(words[0])&&!after.trim();
}
// A negation in a bug description warrants asking. Only a restriction on the
// named repository or the requested work can overrule an explicit destination.
const negative=/ (?:not|don t|dont|never|no) /;
const exclusion=/ (?:without|except|avoid|ignore|skip|instead of|rather than|anything but|everything but) /;
const keepOut=/ (?:stays?(?: well)?|keeps?(?: (?:all|the|your|our|these|this|my|any)){0,2}(?: (?:changes?|edits?|work|patch|code|fix|task))?) (?:out of|away from)(?: (?:the|our|this))? $/;
const negativeTarget=/ (?:not|don t|dont|never|no)(?: (?:in|on|to|for|the|our|this|that|any)){0,3} $/;
const noWork=/(?:^ | (?:please|and|but|then|make|with|want|allow|require) )no(?: (?:more|code|further)){0,2} (?:work|changes?|edits?|updates?)(?: (?:to|in|on|for|the|our|this)){0,3} $/;
// Match commands at a clause boundary or addressed to the operator. A report
// such as "the list will not update" has a different subject.
const instruction=/(?:^ | (?:please|also|and|but|then|to) | you (?:(?:must|should|may|can|will) )?)(?:do not|don t|dont|never|not)(?: (?:ever|directly|even)){0,2} (\S+)/g;
// A direct object after a negated change verb is the protected project.
// A location in "the list will not update in ..." is not that object.
const protectedObject=/ (?:no (?:changes?|edits?) to|(?:not|don t|dont|never)(?: (?:ever|directly|even)){0,2} (?:touch|change|modify|alter|delete|edit|update|remove|replace|rename))(?: (?:the|our|this))? $/;
const actions=new Set('work touch modify delete merge move run use alter proceed commit push put'.split(' '));
function restricts(prefix){
  if(/ leave (?:these|those|them) alone $/.test(prefix)||exclusion.test(prefix)||keepOut.test(prefix)||negativeTarget.test(prefix)||noWork.test(prefix)||protectedObject.test(prefix))return true;
  // "Do not work in Office" is an instruction. "The buttons do not work in
  // Office" describes a problem, even though both have the same ending.
  for(const [,verb] of prefix.matchAll(instruction))if(aims.has(verb)||actions.has(verb))return true;
  return false;
}
const stateWord=/ (?:forbidden|frozen|read only|closed|untouched|alone|unchanged) /;
const doubtful=text=>stateWord.test(text)||/ (?:cannot|can t) /.test(text);
function barred(prefix,suffix){
  if(restricts(prefix)||/ (?:is fine|off limits|out of scope) /.test(suffix))return true;
  // A state of the repository itself is a restriction. A read-only settings
  // screen or a closed page can be what someone wants to change.
  const rest=suffix.replace(/^ (?:repo|repository|codebase|code|project|workspace)(?= )/,'');
  if(/ (?:keep|leave)(?: the)? $/.test(prefix)&&
     /^ (?:\w+ly )?(?:as it is|out(?: of)?|alone|read only|unchanged|untouched|frozen|closed) /.test(rest))return true;
  const state=stateWord.exec(rest);
  if(state){
    const predicate=rest.slice(0,state.index);
    const report=/^ (?:has|have) been/.test(predicate)&&/^(?:since|on|when|after) /.test(rest.slice(state.index+state[0].length));
    if(!report&&/^ (?:is|are|has been|have been|stays?|remains?|(?:must|should|has to|needs? to|is to) (?:be|stay|remain))(?: (?!not$|never$)\S+)?$/.test(predicate))return true;
  }
  if(/^ cannot be (?:changed|touched|modified|edited) /.test(rest))return true;
  // "Must not change the date format" describes behaviour. "Must not change"
  // and "must not be changed" rule out the repository.
  return /^ (?:(?:must|should|may|can) (?:not|never)|mustn t|shouldn t|can t) (?:change (?:$|at all |for now |until )|be (?:changed|touched|modified|edited) )/.test(rest);
}
function mentions(project,objective){
  const found=[];
  // "X's screen into the storefront": the work goes to something else.
  const known=project.members.flatMap(m=>[m.name,...m.terms].map(normalize)).filter(Boolean);
  const elsewhere=rest=>[...rest.matchAll(/(?<= (?:into|onto|to) (?:the|a|an|our|my) )(.+)/g)].some(([,place])=>!known.some(term=>(' '+place+' ').includes(' '+term+' ')));
  // A rule can govern the rest of its sentence, past a comma or a colon.
  const clauses=String(objective).split(/[.;!?]+(?=\s|$)|[\r\n]+/).flatMap(sentence=>{
    const parts=sentence.split(/([:,])(?=\s|$)/);
    return parts.filter((_,i)=>i%2===0).map((clause,i)=>({clause,before:' '+normalize(parts.slice(0,i*2).join(' '))+' ',
      governed:parts[i*2-1]===':'?' '+normalize(parts[i*2-2])+' ':' ',after:' '+normalize(parts.slice(i*2+1).join(' '))+' '}));
  });
  for(const {clause,before,governed,after} of clauses){
    const input=' '+normalize(clause)+' ';
    const hits=[];
    for(const member of project.members){
      for(const term of [member.name,...member.terms]){
        const phrase=normalize(term);
        if(!phrase)continue;
        for(let i=input.indexOf(' '+phrase+' ');i>=0;i=input.indexOf(' '+phrase+' ',i+1)){
          hits.push({member,start:i,end:i+phrase.length});
        }
      }
    }
    for(const m of input.matchAll(kinds)){
      const start=m.index-1,end=start+m[1].length+1;
      if(!plain.has(m[1])&&!hits.some(h=>h.start<=end&&h.end>=start+1)){
        found.foreign=true;
        // "The login service" can be part of any repository.
        if(/^ (?:repo|repository|codebase|workspace) /.test(input.slice(end)))found.elsewhere=true;
      }
    }
    // Prefer a whole phrase over its embedded word. Keep distinct destinations.
    for(const h of hits.filter(h=>!hits.some(other=>other.start<=h.start&&other.end>=h.end&&(other.start<h.start||other.end>h.end)))){
      const prefix=input.slice(0,h.start+1),suffix=input.slice(h.end+1);
      const lead=consulted.exec(prefix);
      found.push({name:h.member.name,direct:aimed(prefix,suffix),source:!!lead&&!breaks.test(lead[1]+' '),
        // Clearly ruled out, against only possibly so.
        barred:barred(governed.trimEnd()+prefix,suffix),
        excluded:compared.test(prefix)||negative.test(prefix)||/ leave /.test(prefix)||negative.test(before)||restricts(before)||
          doubtful(suffix)||barred('',after)||doubtful(after)||elsewhere(input.slice(h.end))});
    }
  }
  return found;
}
export function intents(project,objective){
  return [...new Set(mentions(project,objective).map(m=>m.name))];
}

// Resolve what the person asked for into one destination, or say why not. A
// named destination is a registered label. It is never a path, and it cannot
// contradict the only repository the objective names as its target.
export function resolveIntent(project,objective,destination){
  const found=mentions(project,objective??'');
  const targets=[...new Set(found.filter(m=>!m.source&&!(destination!==undefined&&m.barred)).map(m=>m.name))];
  const all=[...new Set(found.map(m=>m.name))];
  const sources=name=>all.filter(n=>n!==name);
  if(destination!==undefined){
    const member=label(destination)&&project.members.find(m=>normalize(m.name)===normalize(destination));
    if(!member)return {targets:[],sources:[],code:'IA-LOBBY-DESTINATION-UNKNOWN'};
    // An explicit label settles a plain mention. It cannot select what the
    // objective rules out, or stand in for another repository it aims at.
    if(found.some(m=>m.barred&&m.name===member.name)||found.elsewhere&&!all.includes(member.name))
      return {targets:[member.name],sources:[],code:'IA-LOBBY-DESTINATION-CONFLICT'};
    const others=[...new Set(found.filter(m=>m.direct&&!m.source&&!m.barred&&m.name!==member.name).map(m=>m.name))];
    if(others.length&&!targets.includes(member.name))
      return {targets:[...others,member.name],sources:[],code:'IA-LOBBY-DESTINATION-CONFLICT'};
    return {targets:[member.name],sources:sources(member.name)};
  }
  // What an exclusion or a comparison covers is not certain, and an unknown
  // repository is no member, so the person names the destination.
  if(found.some(m=>m.excluded||m.barred)||found.foreign&&all.length)return {targets:all,sources:[],code:'IA-LOBBY-DESTINATION-AMBIGUOUS'};
  if(targets.length===1)return found.some(m=>m.direct&&!m.source&&m.name===targets[0])?{targets,sources:sources(targets[0])}:
    {targets,sources:[],code:'IA-LOBBY-DESTINATION-AMBIGUOUS'};
  // Only sources were named, so nothing says where the work belongs.
  if(all.length&&!targets.length)return {targets:[],sources:all,code:'IA-LOBBY-DESTINATION-UNRESOLVED'};
  return {targets:all,sources:[],code:all.length?'IA-LOBBY-DESTINATION-AMBIGUOUS':'IA-LOBBY-DESTINATION-UNRESOLVED'};
}

export function personalLobby(home,cwd,authorize,local,connect){
  const cards=new Map(),threads=new Map();
  let peer;
  const snapshot=()=>membership(home,cwd,authorize);
  const close=()=>{peer?.door.stop();peer=undefined};
  const stale=()=>{throw Error('Stale lobby selection')};
  function peerReader(member){
    const path=member.root;
    return createWorkbench(path,authorize,async(selection,name,args)=>{
      if(selection.root!==path||!['ia_scope','ia_records','ia_traverse'].includes(name))stale();
      const key=JSON.stringify(selection);
      if(peer?.key!==key){close();peer={key,door:connect(selection)}}
      try{
        const answer=await peer.door.invoke(name,args);
        if(answer.isError||!answer.structuredContent?.ok)throw doorRefusal(answer)??Error('Stale lobby selection');
        return answer.structuredContent.result;
      }catch(error){close();throw error}
    });
  }
  function remember(id,entry){
    if(cards.size>=256)cards.delete(cards.keys().next().value);
    cards.set(id,entry);
  }
  return {snapshot,close,readerFor(thread,path){
    return [...cards.values()].reverse().find(e=>e.thread===thread&&e.member.root===path&&e.reader)?.reader;
  },async call(name,args,thread,admit){
    const state=snapshot();
    const initial=name==='ia_open_explorer';
    const saved=cards.get(args.workspaceId);
    if(initial&&args.workspaceId)stale();
    if(saved&&(!state||saved.version!==state.version||thread&&saved.thread!==thread))stale();
    if(!state||!initial&&!saved){
      const result=await local.call(name,args,thread);
      admit?.(result);
      return result;
    }
    let group=saved?.group;
    let entry=saved;
    let result;
    if(initial){
      const {destination,...open}=args;
      const base=await local.call(name,open,thread);
      admit?.(base);

      const previous=threads.get(thread);
      const objective=args.objective?.trim()||(previous?.version===state.version?previous.objective:'');
      if(thread){
        if(threads.size>=64)threads.delete(threads.keys().next().value);
        threads.set(thread,{objective,destination:destination??(args.objective?.trim()?undefined:previous?.destination),version:state.version});
      }
      const {targets,sources,code}=resolveIntent(state.project,objective,
        destination??(args.objective?.trim()||previous?.version!==state.version?undefined:previous.destination));
      const localId=base.structuredContent.activeWorkspace?.workspaceId;
      if(!localId&&!(!code&&targets.length===1&&state.members.some(m=>m.root!==state.root&&m.name===targets[0])))return base;
      group={objective,targets,sources,code,list:[]};
      for(const member of state.members){
        const here=member.root===state.root;
        if(here&&!localId)continue;
        const id=here?localId:'route_'+randomUUID();
        const slot={member,here,id,thread,group,version:state.version,reader:here?local:undefined};
        group.list.push(slot);remember(id,slot);
        if(here){entry=slot;result=base}
      }
      const match=!code&&targets.length===1&&group.list.find(s=>s.member.name===targets[0]);
      if(match&&!match.here){entry=match;result=undefined}
    }
    const {member,here}=entry;
    if(!here&&name==='ia_explorer_assign')throw Error('Read-only lobby view');
    if(!result){
      // Keep a task pin across opens of this same destination. The reader
      // still reacquires admission, records and the ledger on every call.
      const prior=thread&&[...cards.values()].reverse().find(e=>e.thread===thread&&
        e.member.root===member.root&&e.version===state.version&&e.reader);
      entry.reader??=prior?.reader??peerReader(member);
      const activate=!here&&(initial||name==='ia_explorer_overview'&&!entry.opened);
      if(activate&&name!=='ia_open_explorer'&&Object.keys(args).some(k=>k!=='workspaceId'))stale();
      result=await entry.reader.call(activate?'ia_open_explorer':name,
        activate?(group.objective?{objective:group.objective}:{}):{...args,workspaceId:entry.id},entry.thread);
    }
    if(snapshot()?.version!==state.version)stale();
    if(!initial&&name!=='ia_explorer_overview')return result;
    const body=result.structuredContent;
    if(body.activeWorkspace){
      entry.id=body.activeWorkspace.workspaceId;
      entry.opened=true;
      remember(entry.id,entry);
    }
    const start={member:state.members.find(m=>m.root===state.root)};
    const targets=group.targets;
    const status=targets.length===0?'Intake \u00b7 no unique destination':
      group.code?'Not settled \u00b7 '+targets.join(', '):
      targets.length>1?'Multiple destinations \u00b7 '+targets.join(', '):
      !group.list.some(s=>s.member.name===targets[0])?'Unavailable \u00b7 '+targets[0]:'Routed to '+targets[0];
    const intake=initial&&(!!group.code||targets.length!==1||!group.list.some(s=>s.member.name===targets[0]));
    // A browsed repository is independent of the conversation destination.
    // Do not make the renderer infer routing from human-readable instructions.
    body.lobby={viewing:member.name,destination:!group.code&&targets.length===1&&
      group.list.some(s=>s.member.name===targets[0])?targets[0]:undefined};
    const session=(group.sources?.length?'Consulted sources '+group.sources.join(', ')+' · ':'')+'Started in '+start.member.name+'. Browsing does not change the execution destination.';
    body.message=['Personal Lobby \u00b7 Personal Assistant \u00b7 '+state.project.name,status,
      intake?'Choose a repository to inspect':'Viewing '+member.name+' ('+(here?'launch repository':'read-only handoff')+')',
      session,body.message].filter(Boolean).join(' \u00b7 ');
    body.workspaces=group.list.map(s=>({workspaceId:s.id,title:s.member.name+(s.here?' (start)':'')+
      (s.member.selection.kind==='preview'?' (preview)':'')}));
    if(intake){
      delete body.activeWorkspace;
      delete body.method;
      body.mode='selection';
      result.content=[];
    }
    if(!here){
      body.method='Use the verified destination session and applicable method before acting.';
      result.content=result.content.map(part=>part.type==='text'?{...part,text:part.text.split('\n').slice(0,-1).join('\n')}:part);
    }
    result.content.unshift({type:'text',text:body.message+' Attached repositories: '+group.list.map(s=>s.member.name).join(', ')+'. Browsing grants no permission. Verify the destination separately before acting.'});
    return result;
  }};
}
