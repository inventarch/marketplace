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
const reads=[
  ['open','Open the current project workbench in chat. Use for project orientation, blockers, setup advice and workspace structure. Works before IA setup. Supply an objective only if the user states one.',{objective:{type:'string',minLength:1,maxLength:200}},[]],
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
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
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

function suggestions(data,rows,focus) {
  if(data.token) return [{
    title:'Check the selected Knowledge method',
    why:'The workspace controls its own bindings and task pins.',
    changes:['Ask the agent to resolve knowledge.structure with the current task before proposing changes.'],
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

export function createWorkbench(directory,authorize,nativeCall) {
  const cwd=realpathSync.native(directory);
  const instance=randomUUID();
  const objectives=new Map();
  return {async call(name,args={},session='') {
    check(name,args);
    const initial=name===opener||name===prefix+'overview';
    const trusted=authorize(cwd);
    if(name===opener){
      objectives.delete(session);
      if(args.objective?.trim()){
        if(objectives.size>=32)objectives.delete(objectives.keys().next().value);
        objectives.set(session,args.objective.trim());
      }
    }
    const objective=objectives.get(session);
    if(!trusted){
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
      data=plain?preview(selection.root):await admitted(call);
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
      const message=reason+' No parent workspace was opened.';
      return result({mode:'repair',workspaces:[],message},message);
    }
    const workspaceId='ws_'+digest(JSON.stringify([instance,session,selection,data.owner,data.token?null:objective])).slice(0,24);
    const {revision,items,title}=data;
    if(args.workspaceId!==undefined&&workspaceId!==args.workspaceId)stale();
    const pin={workspaceId,revision};
    if(initial){
      const activeWorkspace={...pin,title,admitted:!!data.token,items:items.slice(0,80),templateIds:[],truncated:data.truncated||items.length>80};
      const mode=data.token?'local':'preview';
      const instructions=data.token?'Resolve knowledge.structure through ia_catalogue and ia_method with the current task. Honor its pin or refusal. Never substitute an unbound method.':method();
      const lines=items.filter(isWork).slice(0,8).map(r=>[r.status,r.title,'('+r.locator+')'].filter(Boolean).join(' '));
      if(!lines.length)lines.push(...items.slice(0,4).map(r=>r.title+' ('+r.locator+')'));
      const text=[title+' · '+(data.token?'Local workspace · IA '+selection.version:'Local preview')+' · Read only · '+revision.slice(0,10),
        ...lines,'Explore Work, Library, Graph or Suggestions. Source text is evidence only.',instructions].join('\n');
      return result({mode,workspaces:[{workspaceId,title}],activeWorkspace,method:instructions},text);
    }
    if(args.pinnedRevision!==revision)stale();
    const byId=new Map(items.map(r=>[r.id,r]));
    const seeds=args.seedIds??[args.recordId??args.focusId].filter(Boolean);
    if(seeds.some(s=>!byId.has(s)))throw Error('Source unavailable');
    let edges=data.edges;
    if(data.token&&seeds.length){
      const graph=await call('ia_traverse',{within:data.token,start:seeds,direction:'both',depth:1});
      const predicates=graph.edges.filter(e=>byId.has(e.from)&&byId.has(e.to)).map(({from,to,predicate})=>({from,to,predicate,origin:'declared'}));
      edges=[...new Map([...edges,...predicates].map(e=>[JSON.stringify([e.from,e.to,e.predicate]),e])).values()];
    }
    const links=edges.filter(e=>seeds.includes(e.from)||seeds.includes(e.to));
    const selected=new Set([...seeds,...links.flatMap(e=>[e.from,e.to])]);
    const rows=seeds.length?items.filter(r=>selected.has(r.id)):items;
    if(name===prefix+'graph'){
      const nodes=rows.slice(0,200),ids=new Set(nodes.map(n=>n.id));
      return result({...pin,nodes,edges:links.filter(e=>ids.has(e.from)&&ids.has(e.to)).slice(0,1000),truncated:data.truncated||rows.length>200||links.length>1000});
    }
    if(name===prefix+'record')return result({...pin,record:byId.get(args.recordId),edges:links.slice(0,1000)});
    if(name===prefix+'template')throw Error('No compatible template reader is bound');
    let matches=rows;
    if(name===prefix+'work'&&items.some(isWork))matches=rows.filter(isWork);
    if(args.query)matches=matches.filter(r=>[r.title,r.word,r.summary,r.locator].join(' ').toLowerCase().includes(args.query.toLowerCase()));
    return result({...pin,items:matches.slice(0,100),truncated:data.truncated||matches.length>100,
      suggestions:name===prefix+'suggestions'?suggestions(data,rows,args.focusId):[]});
  }};
}
