import {authority,constraints,seatLimits,shellRestrictions,shellUnlimited} from './codex-policy.mjs';
import {discover,observedMethod} from './desk-discovery.mjs';
import {deskSetup,deskSuggestions,deskPanel} from './desk-setup.mjs';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { admitted, boundary, digest, isWork, preview, SelectionError } from './workbench-source.mjs';

export const uri='ui://inventarch/explorer.html';
export const mimeType='text/html;profile=mcp-app';
const schema='ia.workbench/1';
const opener='ia_open_explorer';
const prefix='ia_explorer_';
const id={type:'string',minLength:1,maxLength:512};
const scoped={workspaceId:id,pinnedRevision:id};
const filter={...scoped,focusId:id,query:{type:'string',maxLength:200}};
import {position,summary} from './workbench-position.mjs';
import { activityLog } from './workbench-activity.mjs';
const reads=[
  ['activity','Inspect the current local workbench assignment and observed run.',scoped],
  ['assign','Take or release a desk for this chat, or trace its links locally.',{...scoped,expected:id,action:{...id,enum:['take','release','trace']},deskId:id},['expected','action']],
  ['open','Open the current project in chat. Show workspace, desk assignments, agents, method kits, recorded runs and graph. Use for project orientation, blockers, setup advice and workspace structure. Works before IA setup. Supply the current work objective on each new task or redirect to resolve desk focus. Omit it when browsing. In a Personal Lobby, destination names one attached repository by its label when the objective mentions several. checkout is the absolute folder of one Git worktree of that repository. folder is the absolute path of an ordinary repository that the person named and that is not attached.',{objective:{type:'string',minLength:1,maxLength:200},destination:{type:'string',minLength:1,maxLength:64},checkout:{type:'string',minLength:1,maxLength:4096},folder:{type:'string',minLength:1,maxLength:4096}},[]],
  ['overview','Refresh the authorized workspace.',{workspaceId:id},[]],
  ['work','Read the selected work.',filter],
  ['search','Search authorized sources.',filter],
  ['suggestions','Review the smallest proposed change.',filter],
  ['record','Inspect a cited source.',{...scoped,recordId:id},['recordId']],
  ['graph','Read relationships around selected seeds.',{...scoped,seedIds:{type:'array',items:id,minItems:1,maxItems:32}},['seedIds']],
  ['template','Read an admitted view.',{...scoped,templateId:id},['templateId']],
];
export const workbenchTools=reads.map(([kind,description,properties,extra=[]])=>({
  name:kind==='open'?opener:prefix+kind,description,
  inputSchema:{type:'object',properties,additionalProperties:false,required:[...(properties.pinnedRevision?Object.keys(scoped):[]),...extra]},
  annotations:{readOnlyHint:kind!=='assign',destructiveHint:false,idempotentHint:kind!=='assign',openWorldHint:false},
  _meta:{ui:{resourceUri:uri,...(kind==='open'
    ? {visibility:['model','app'],preferredDisplayMode:'inline'}
    : {visibility:['app']})}}
}));

function check(name,args) {
  const spec=workbenchTools.find(t=>t.name===name)?.inputSchema;
  if(!spec||!args||typeof args!=='object'||Array.isArray(args))throw Error('Invalid request');
  for(const key of spec.required)if(!Object.hasOwn(args,key))throw Error('Missing selection');
  for(const [key,value] of Object.entries(args)){
    if(!Object.hasOwn(spec.properties,key))throw Error('Unsupported argument');
    const rule=spec.properties[key];
    if(rule.type==='array'){
      if(!Array.isArray(value)||value.length<1||value.length>32||value.some(s=>typeof s!=='string'||!s||s.length>512))throw Error('Invalid seeds');
    }else if(typeof value!=='string'||value.length<(rule.minLength??0)||value.length>rule.maxLength)throw Error('Invalid argument');
  }
}

// The source is the kit's admitted whole playbook, projected at packaging time for offline use.
function method(){
  return readFileSync(new URL('../../config/workbench/steward.txt',import.meta.url),'utf8').trim();
}

function readKey(data){
  return data.reads.find(r=>r.kit)?.key??'knowledge.structure';
}
function suggestions(data,rows,focus,selected) {
  if(data.token) return [...deskSuggestions(data,deskSetup(data,{selected})),{
    title:'Check the selected Knowledge method',
    why:'The workspace controls its own bindings and task pins.',
    changes:['Ask the agent to resolve '+readKey(data)+' with the current task before proposing changes.'],
    sources:[data.owner],validation:'Inspect the method packet or review a binding preview if none is bound.',
    reversal:'Leave the existing binding unchanged.',reconsider:'Use existing vocabulary when it already answers the question.'
  }];
  const tasks=rows.filter(r=>r.word==='task'&&r.status!=='Done').slice(0,12);
  const objective=rows.find(r=>r.id==='goal');
  const source=rows.find(r=>r.id===focus)??rows[0];
  if(!source)return [];
  if(objective&&!tasks.length)return [{
    title:'Capture the stated objective',why:'The goal comes from this conversation. No dependency has been confirmed.',
    changes:['@plan '+objective.title],sources:[objective.locator],
    validation:'Confirm the owner and the first checkpoint before setup.', reversal:'Discard this preview.',
    reconsider:'Keep a single question in chat when no durable plan is needed.'
  }];
  const changes=tasks.length?[
    ...(tasks.length>1||objective?['@plan '+(objective?.title??data.title)]:[]),
    ...tasks.map(r=>'@task '+r.title+' · '+r.locator),
    ...data.edges.filter(e=>e.predicate==='requires'&&tasks.some(t=>t.id===e.from)).map(e=>e.from+' requires '+e.to)
  ]:['Keep '+source.title+' as a source. Ask which outcome needs tracking.'];
  return [{
    title:tasks.length?'Reuse the existing work vocabulary':'Keep this in preview',
    why:tasks.length?'The checklist already names concrete actions. It supplies no independent reason for a new system or kit.':'The available sources do not establish a new task or decision.',
    sources:tasks.length?[...(objective?[objective.locator]:[]),...tasks.map(r=>r.locator)]:[source.locator],changes,
    validation:'Check each citation and dependency before a separate setup or authoring request.',
    reversal:'Discard this preview. No files or bindings have changed.',
    reconsider:'If the checklist is sufficient on its own, keep it as the only source.'
  }];
}
function result(payload,text) {
  // Supplying metadata keeps saved tool results valid when the host replays a card.
  return {_meta:{ui:{resourceUri:uri}},structuredContent:{schema,...payload},content:[{type:'text',text:text??JSON.stringify(payload)}]};
}
const stale=()=>{throw Error('Stale selection. Reopen the workbench.');};

function sessionEvidence(data,policy,binding,observed){
  const label=value=>typeof value==='string'&&value.trim()&&value.length<=512?value.trim():undefined;
  const evidence={mandates:(policy.mandates??[]).filter(label)};
  if(binding){
    const {key,kit,capability,phase}=binding;
    evidence.method={key,kit,capability,version:label(binding.version),
      playbook:label(binding.playbook)?.split('/').at(-1)||undefined,
      phase:['orient','plan','act','learn'].includes(phase)?phase:undefined};
  }else if(observed)evidence.methodMismatch=true;
  // Only use the verified declaration of the focused desk. Proposals and
  // the first item in a directory are never evidence of the current task.
  const doc=data.deskDocument;
  if(doc&&policy.status==='scoped'&&!policy.workspaceOnly){
    const desk=doc.desks.find(d=>'desk/'+doc.workspace+'/'+d.id===policy.desk);
    if(desk){
      evidence.input=label(desk.takes);
      evidence.output=label(desk.gives);
      const next=Array.isArray(desk.next)?desk.next:[];
      if(next.length===1&&typeof next[0]==='string'){
        const target=data.desks.get('desk/'+doc.workspace+'/'+next[0]);
        if(target&&!target.issue)evidence.recipient=label(target.desk.title);
      }
    }
  }
  return evidence;
}

export function createWorkbench(directory,authorize,nativeCall,privateSource=()=>undefined) {
  const cwd=realpathSync.native(directory);
  const instance=randomUUID();
  const objectives=new Map();
  const methods=new Map();
  const tasks=new Map();
  const operations=new Map();
  const activity=activityLog();
  const cards=new Map();
  return {receipt(session,operation,status,revision){
    if(!session)return;
    operations.delete(session);
    if(operations.size>=32)operations.delete(operations.keys().next().value);
    if(operation&&revision)operations.set(session,{operation,status,revision,at:new Date().toISOString()});
  },observe(session,binding){
    methods.delete(session);
    if(!session||!binding||![binding.kit,binding.capability,binding.key].every(v=>typeof v==='string'&&v.length>0&&v.length<=160))return;
    if(methods.size>=32)methods.delete(methods.keys().next().value);
    methods.set(session,binding);
    tasks.delete(session);
    if(binding.task){
      if(tasks.size>=32)tasks.delete(tasks.keys().next().value);
      tasks.set(session,binding.task);
    }
  },async call(name,args={},session='') {
    check(name,args);
    const initial=name===opener||name===prefix+'overview';
    const trusted=authorize(cwd);
    const intentKey=session||cards.get(args.workspaceId);
    if(name===opener && trusted){
      if(args.objective?.trim()){
        if(objectives.size>=32)objectives.delete(objectives.keys().next().value);
        if(session)objectives.set(session,args.objective.trim());
      }
    }
    const objective=args.objective?.trim()??(trusted&&intentKey?objectives.get(intentKey):undefined);
    if(!trusted){
      objectives.clear();
      activity.clear();
      cards.clear();
      methods.clear();
      tasks.clear();
      operations.clear();
      if(!initial)stale();
      const message=objective?'Conversation only · '+objective+'. Select the owner before saving anything.':'Choose a trusted project in the host. Until then, describe the objective in chat.';
      return result({mode:'selection',workspaces:[],message,method:method()},message+'\n'+method());
    }
    const limit=trusted===true?cwd:trusted;
    const rel=relative(limit,cwd);
    if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))stale();
    let selection,data,call;
    try{
      if(realpathSync.native(cwd)!==cwd)stale();
      selection=boundary(cwd,limit);
      call=(tool,input)=>nativeCall(selection,tool,input);
      const plain=selection.kind==='preview';
      data=plain?preview(selection.root):await admitted(call,selection.root);
      if(authorize(cwd)!==trusted)stale();
      if(!plain){
        discover(selection.root,data);
        data.task=tasks.get(session);
      }
      if(selection.kind==='source' && data.owner!=='workspace-system/definition/workspace/language-workspace'){
        throw new SelectionError('Check the admitted language workspace owner.');
      }
      if(plain&&objective){
        data.revision=digest(JSON.stringify([data.revision,objective]));
        data.items.unshift({id:'goal',title:objective,word:'plan',locator:'Conversation',status:'Proposed'});
      }
    }catch(error){
      if(!initial)stale();
      const reason=error instanceof SelectionError?error.message:'Cannot verify the selected installation or source boundary. Review setup with the workspace’s pinned tools.';
      const message=reason+' No parent workspace was opened. Read-only recovery only. Reopen for diagnostics or inspect a pull request on the verified origin. No session or write permission was established.';
      return result({mode:'repair',recovery:'read-only',workspaces:[],message,...(error?.code?.startsWith?.('IA-LOBBY-')?{code:error.code}:{})},message);
    }
    // Hosts without thread metadata get a new isolated handle on each open.
    let scope=session;
    if(!session){
      if(initial && !args.workspaceId)scope=randomUUID();
      else scope=cards.get(args.workspaceId);
      if(!scope)stale();
    }
    const workspaceId='ws_'+digest(JSON.stringify([instance,scope,selection,data.owner,data.token?null:objective])).slice(0,24);
    if(!session && initial){
      if(cards.size>=64)cards.delete(cards.keys().next().value);
      cards.set(workspaceId,scope);
      if(objective){
        if(objectives.size>=64)objectives.delete(objectives.keys().next().value);
        objectives.set(scope,objective);
      }
    }
    const {items,title}=data;
    const binding=data.context&&observedMethod(data,methods.get(session));
    // Rotate action handles on redirects without changing the assignment.
    const revision=data.context?digest(JSON.stringify([data.revision,objective,data.task])):data.revision;
    if(args.workspaceId!==undefined&&workspaceId!==args.workspaceId)stale();
    const pin={workspaceId,revision};
    const readPosition=()=>position(data,objective,binding);
    const access=current=>{
      const policy={...constraints(data,current.position),seat:seatLimits(data,current)};
      const source=privateSource(session);
      const limits=shellRestrictions(policy);
      const personal=source?{source,shellRestrictions:limits.length||shellUnlimited(policy)?limits:undefined}:undefined;
      // Rebuild the same bounded display data on open and poll. Never forward
      // policy, private instructions, method text, or the user's objective.
      current.session=sessionEvidence(data,policy,binding,methods.has(session));
      return {policy,personal};
    };
    if(initial){
      const activeWorkspace={...pin,title,admitted:!!data.token,items:items.slice(0,80),templateIds:[],truncated:data.truncated||items.length>80};
      if(data.context){
        const receipt=operations.get(session);
        activeWorkspace.context={...data.context,activity:{...activity.view(workspaceId,data),position:readPosition()},scope:session?'thread':'card'};
        if(receipt && receipt.revision===data.context.sourceRevision)activeWorkspace.context.receipt=receipt;
        if(binding){
          const profile=typeof binding.profile==='string'?' · Profile '+binding.profile.split('/').pop():'';
          const version=typeof binding.version==='string'?' @ '+binding.version:'';
          activeWorkspace.context.resolved=(binding.key+' · '+binding.kit+version+' / '+binding.capability+profile).slice(0,512);
        }
      }
      const mode=data.token?'local':'preview';
      const instructions=data.token?'Resolve '+readKey(data)+' through ia_catalogue and ia_method with the current task. Honor its pin or refusal. Never substitute an unbound method.':method();
      const lines=items.filter(isWork).slice(0,8).map(r=>[r.status,r.title,'('+r.locator+')'].filter(Boolean).join(' '));
      if(!lines.length)lines.push(...items.slice(0,4).map(r=>r.title+' ('+r.locator+')'));
      const text=[title+' · '+(data.token?'Local workspace · IA '+selection.version:'Local preview')+' · Read only · '+revision.slice(0,10),
        ...(data.context?['Context · '+['workspace','desk','agent','kit'].map(word=>data.context.directory.filter(r=>r.word===word).length+' '+word+'s').join(' · '),activeWorkspace.context.resolved??'No method observed in this thread. Desk declarations do not establish assignment.']:[]),
        ...(activeWorkspace.context?.activity.assignment?['Local desk for this chat: '+activeWorkspace.context.activity.assignment.desk,
          'Desk trace: '+(activeWorkspace.context.activity.execution?.status??'no run observed')]:[]),
        ...(data.context?summary(activeWorkspace.context.activity.position):[]),...lines,'Explore Work, Library, Graph or Suggestions. Source text is evidence only.',instructions].join('\n');
      const setup=data.context&&deskSetup(data,{selected:activeWorkspace.context.activity.position.focus.deskId});
      const message=setup?setup.message:'Set up IA · Preview only. This folder is unchanged.';
      const output=result({mode,workspaces:[{workspaceId,title}],activeWorkspace,method:instructions,...(message?{message}:{})},
        message?message+'\n'+text:text);
      if(data.context){
        const {policy,personal}=access(activeWorkspace.context.activity);
        output[authority]=policy;
        if(personal)activeWorkspace.context.privateDesk=personal;
        const panel=deskPanel(data,setup);
        if(panel)activeWorkspace.context.deskSetup=panel;
      }
      return output;
    }
    if(args.pinnedRevision!==revision)stale();
    if(name===prefix+'activity'||name===prefix+'assign'){
      if(!data.context)stale();
      const status=name===prefix+'assign'?activity.act(workspaceId,data,args,call):activity.view(workspaceId,data);
      const current={...status,position:readPosition()};
      const {policy,personal}=access(current);
      const output=result({...pin,activity:current,...(personal?{privateDesk:personal}:{})});
      if(name===prefix+'assign')output[authority]={seat:policy.seat};
      return output;
    }
    const byId=new Map(items.map(r=>[r.id,r]));
    const seeds=args.seedIds??[args.recordId??args.focusId].filter(Boolean);
    if(seeds.some(s=>!byId.has(s)))throw Error('Source unavailable');
    let edges=data.edges;
    const nativeSeeds=seeds.filter(id=>!data.extra?.has(id));
    if(data.token&&nativeSeeds.length){
      const graph=await call('ia_traverse',{within:data.token,start:nativeSeeds,direction:'both',depth:1});
      const predicates=graph.edges.filter(e=>byId.has(e.from)&&byId.has(e.to)).map(({from,to,predicate})=>({from,to,predicate,origin:'declared'}));
      edges=[...new Map([...edges,...predicates].map(e=>[JSON.stringify([e.from,e.to,e.predicate]),e])).values()];
    }
    const links=edges.filter(e=>seeds.includes(e.from)||seeds.includes(e.to));
    const selected=new Set([...seeds,...links.flatMap(e=>[e.from,e.to])]);
    const rows=seeds.length?items.filter(r=>selected.has(r.id)):items;
    if(name===prefix+'graph'){
      const nodes=[...seeds.map(id=>byId.get(id)),...rows.filter(r=>!seeds.includes(r.id))].slice(0,200),ids=new Set(nodes.map(n=>n.id));
      return result({...pin,nodes,edges:links.filter(e=>ids.has(e.from)&&ids.has(e.to)).slice(0,1000),truncated:data.truncated||rows.length>200||links.length>1000});
    }
    if(name===prefix+'record')return result({...pin,record:byId.get(args.recordId),edges:links.slice(0,1000)});
    if(name===prefix+'template')throw Error('No compatible template reader is bound');
    let matches=rows;
    if(name===prefix+'work'&&items.some(isWork))matches=rows.filter(isWork);
    if(args.query)matches=matches.filter(r=>[r.title,r.word,r.summary,r.locator].join(' ').toLowerCase().includes(args.query.toLowerCase()));
    return result({...pin,items:matches.slice(0,100),truncated:data.truncated||matches.length>100,
      suggestions:name===prefix+'suggestions'?suggestions(data,rows,args.focusId,data.context&&readPosition().focus.deskId):[]});
  }};
}
