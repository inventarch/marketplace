import {one,refs,texts,find,participant,hasCoverage,coverage,shellPolicy,methodFor,matchesStageDesk} from './desk-evidence.mjs';
import {matchesKit,methodState} from './desk-discovery.mjs';
import {deskFile,handoffFields} from './workbench-context.mjs';

const previewLimit=24;
const key=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,95}$/.test(value);
const label=value=>typeof value==='string'&&value===value.trim()&&/^[^\p{C}]{1,160}$/u.test(value);
const field=(row,section,name)=>one(texts(row,section,name));

// A published floor describes repeatable work, even before the first item.
// A profile can specify a recurring outcome. A delegated capability with
// both an input and an outcome also describes a reusable handoff.
// Neither a task nor an installed kit provides evidence of a handoff.
function handoffs(data){
  const stages=new Map();
  for(const floor of data.snapshot.floors){
    if(!key(floor.id)||!Number.isSafeInteger(floor.version)||!Array.isArray(floor.layers))continue;
    for(const [i,layer] of floor.layers.entries()){
      if(!Array.isArray(layer))continue;
      for(const stage of layer){
        if(!key(stage?.id)||!label(stage.desk)||!label(stage.output))continue;
        if(stage.desk.startsWith('desk/')&&stage.desk!=='desk/'+data.workspace.name+'/'+stage.id)continue;
        const prior=floor.layers[i-1];
        const inputs=Array.isArray(prior)?prior.map(s=>s?.output).filter(label):[];
        const takes=inputs.join(' + ');
        const signature=JSON.stringify([stage.id,stage.desk,stage.kit,stage.review,inputs,stage.output]);
        if(!stages.has(signature))stages.set(signature,{id:stage.id,label:stage.desk,kit:stage.kit,review:stage.review,
          takes:label(takes)?takes:undefined,gives:stage.output,sources:[],floor:true});
        stages.get(signature).sources.push('floor/'+floor.id+'@'+floor.version+'#'+stage.id);
      }
    }
  }
  const found=[...stages.values()];
  for(const profile of data.rows.filter(r=>r.discriminator==='agent-profile')){
    const id=one(refs(profile,'composition','capabilities','capability'));
    const owner=one(refs(profile,'composition','agent','agent'));
    const gives=field(profile,'execution','outcomes');
    if(!key(id)||!key(owner)||!label(gives))continue;
    const existing=found.filter(f=>f.id===id&&f.gives===gives);
    if(existing.length===1&&!existing[0].profile)Object.assign(existing[0],{profile,owner});
    else found.push({id,label:id.replaceAll('-',' '),gives,owner,profile,sources:[profile.identity]});
  }
  for(const cap of data.rows.filter(r=>r.discriminator==='capability')){
    const id=cap.name;
    const owner=one(refs(cap,'invocation','agent','agent'));
    const gives=field(cap,'execution','outcomes');
    if(!key(id)||!key(owner)||field(cap,'invocation','mode')!=='delegated'||
      !label(field(cap,'execution','input'))||!label(gives)||found.some(f=>f.id===id))continue;
    const person=participant(data.rows,data.workspace.name,owner);
    if(person?.mandates.length)found.push({id,label:id.replaceAll('-',' '),owner,gives,sources:[cap.identity]});
  }
  return found;
}

export function deskSetup(data,{id,selected}={}){
  const {workspace,rows,desks,invalidDesk}=data;
  if(invalidDesk||data.truncated||!key(workspace.name))
    return {message:invalidDesk||'Desk discovery incomplete. Check the workspace selection.',drafts:[]};
  // A qualified desk in another workspace can be inspected here. The owner
  // command can only draft declarations for the root workspace.
  const other=selected&&!desks.has(selected)&&data.allDesks.get(selected);
  const known=other?[other]:[...desks.values()];
  const problems=[];
  for(const {desk,issue,setupIssue} of known){
    const gaps=data.deskGaps.get(desk.id);
    const detail=[issue??setupIssue,gaps.length&&'Owner input needed for '+gaps.join(', ')].filter(Boolean);
    if(detail.length)problems.push({id:desk.id,message:desk.title+' · '+detail.join(' · ')});
  }
  const details=[...new Set(data.deskWarnings),...problems.map(p=>p.message)];
  const notices=details.slice(0,3);
  const hidden=details.length-notices.length;
  const more=hidden?hidden+' more issue'+(hidden===1?'':'s')+' not shown':'';
  if(more)notices.unshift(more);
  if(other)return {message:notices.join(' · '),problems,drafts:[],workspace:selected.split('/')[1]};
  const contact=one(refs(workspace,'composition','steward','agent'));
  const steward=participant(rows,workspace.name,contact);
  const drafts=[];
  const missing=handoffs(data).filter(h=>!known.some(({desk,cap})=>
    desk.id.endsWith('/'+h.id)||matchesStageDesk(desk,h.label)||
    (!h.floor&&(data.primary.get(desk.id)===h.id||cap?.name===h.id))));
  const shown=id===undefined?missing.slice(0,previewLimit):missing.filter(h=>h.id===id);
  if(id!==undefined&&!shown.length&&!data.deskDocument){
    const message='Desk proposal key not found. Check the current Suggestions.';
    return {message,drafts,steward,problems,missingKey:true};
  }
  const count=missing.length-shown.length;
  const omitted=id===undefined&&count?count+' more handoff'+(count===1?'':'s')+' not shown':'';
  for(const h of shown){
    const source=h.sources.join(', ');
    const cap=find(rows,'capability',h.id);
    const owner=one(refs(cap,'invocation','agent','agent'))??h.owner;
    const person=key(owner)?participant(rows,workspace.name,owner):undefined;
    const state=methodState(data,person,cap?.name,h);
    const book=find(rows,'playbook',one(refs(cap,'composition','playbooks','playbook')));
    const subject=field(book,'subject','subject-word');
    const input=field(cap,'execution','input');
    const takes=label(input)?input:h.takes??(label(subject)?subject:undefined);
    const inputSource=label(input)?cap.identity:h.takes?source:book?.identity;
    const contract=field(h.profile,'execution','mandate-contract');
    const desk={id:h.id,label:h.label,owner:person?.agent?.name,method:cap?.name,takes,gives:h.gives,
      gate:undefined,decider:undefined,refusal:undefined};
    const namesMandate=h.profile?.sections.some(s=>s.name==='composition'&&s.fields.some(f=>f.key==='mandate'));
    const conflict=missing.some(other=>other!==h&&(other.id===h.id||other.label===h.label))||
      (h.owner&&owner!==h.owner)||namesMandate&&!person?.mandates?.some(m=>m.name===one(refs(h.profile,'composition','mandate','mandate')));
    const issue=conflict?'Conflicting handoff evidence':state.issue??state.setupIssue??
      (matchesKit(state.kits,h.kit,data.installations)?undefined:'No eligible binding for the stage kit.');
    const route=state.review;
    const sources=[workspace.identity,...h.sources,h.profile?.identity,cap?.identity,book?.identity,
      route&&'route/'+route.kit+'/'+route.key+'/'+route.capability,
      person?.agent?.identity,...(person?.mandates??[]).map(r=>r.identity)].filter(Boolean);
    drafts.push({desk,issue,gaps:handoffFields.filter(k=>!desk[k]),sources:[...new Set(sources)],
      evidence:['Key, label and output from '+source,
        route&&'Review read binding '+route.key+' from '+route.kit,
        'Owner and method from '+(cap?.identity??h.profile?.identity??'unresolved references'),
        takes&&'Input from '+inputSource,label(contract)&&'Review '+contract+' on '+h.profile.identity+' before choosing a gate'].filter(Boolean)});
  }
  const message=[!desks.size&&'No desk declared',...notices,
    drafts.length&&'Review desk proposals in Suggestions',omitted,
    !desks.size&&(steward?'Steward '+contact:'Steward unresolved'),
    !desks.size&&!drafts.length&&'Recurring handoff not established',
    !desks.size&&(!steward?.moves.includes('Synthesis')||!hasCoverage(steward.covers))&&'No writable paths',
    ...new Set(!desks.size?[...data.reads,data.write].map(r=>r.issue??r.warning):[])].filter(Boolean).join(' · ');
  return {message,drafts,steward,problems,omitted:[more,omitted].filter(Boolean).join(' · ')};
}

export function declaration(data,desk){
  const doc=data.deskDocument??{standing:'declaration-only',workspace:data.workspace.name,desks:[]};
  return JSON.stringify({...doc,desks:[...doc.desks,desk]},(_,value)=>value===undefined?null:value,2)+'\n';
}

// Display the same evidence as Suggestions. Comparing a participant never
// creates a proposal. The owner command alone can complete missing decisions.
export function deskPanel(data,setup){
  if(data.invalidDesk||data.context.limited||data.truncated||!key(data.workspace.name))return;
  const {workspace,rows}=data;
  const choices=[],blocked=[];
  const add=(kind,desk,person,issue,gaps=[])=>{
    const method=desk.method;
    const cap=person&&methodFor(rows,person.agent.name,method);
    const effects=texts(cap,'execution','effects');
    const moves=person?.moves??[];
    const paths=!issue&&effects.includes('local-write')&&moves.includes('Synthesis')?
      coverage(person.covers).filter(p=>p.length<=512):[];
    const limits=person?.mandates.length&&(kind==='participant'||cap)?
      shellPolicy(setup.steward,person).shellRestrictions:undefined;
    const review=kind==='proposal'&&!issue&&!data.deskDocument;
    choices.push({kind,key:desk.id,label:desk.label,agent:person?.agent.name,method:cap?.name,
      moves,mandates:person?.mandates.map(m=>m.identity)??[],shellRestrictions:limits,effects,paths,
      takes:desk.takes,gives:desk.gives,gaps,review,issue:issue??(kind==='proposal'&&data.deskDocument?
        'An existing declaration needs a separate owner edit.':undefined)});
  };
  for(const {desk,issue,gaps} of setup.drafts){
    add('proposal',desk,participant(rows,workspace.name,desk.owner),issue,gaps);
  }
  for(const {desk,person,issue} of data.desks.values()){
    add('declared',{id:desk.id,label:desk.title,method:data.primary.get(desk.id)},person,issue);
  }
  if(!choices.length){
    for(const agent of rows.filter(r=>r.discriminator==='agent'&&key(r.name)).map(r=>r.name).sort()){
      if(choices.length+blocked.length>=64)return;
      const person=participant(rows,workspace.name,agent);
      if(person?.mandates.length)add('participant',{id:agent,label:agent},person);
      else blocked.push(agent);
    }
  }
  const panel={workspace:workspace.name,message:setup.message,choices,blocked};
  if(choices.length<=64&&Buffer.byteLength(JSON.stringify(panel))<=32768)return panel;
}

export function deskSuggestions(data,setup){
  if(!setup.message)return [];
  const base={title:setup.message.slice(0,512),why:['Workspace '+(setup.workspace??data.workspace.name)+' at '+data.revision,setup.omitted].filter(Boolean).join(' · '),
    sources:[data.owner,...(setup.steward?[setup.steward.agent.identity,...setup.steward.mandates.map(m=>m.identity)]:[])],
    validation:'Read only here. An authorized owner must review the exact declaration at the current revision.',
    reversal:'Decline to keep this workspace unchanged.',reconsider:'Reuse an existing desk when the handoff is the same.'};
  const advice=(setup.problems??[]).slice(0,previewLimit).map(p=>({...base,title:p.id,sources:[p.id],changes:[p.message]}));
  if(setup.missingKey)return [{...base,changes:[setup.message]}];
  if(!setup.drafts.length&&!advice.length)return [{...base,changes:[data.invalidDesk||data.deskWarnings[0]||
    'No edit proposed. Identify the recurring input, responsible agent, method, output, acceptance test, decider and refusal route. A steward is only a contact.']}];
  return [...setup.drafts.map(({desk,issue,gaps,sources,evidence})=>({
    ...base,title:'Proposed desk/'+data.workspace.name+'/'+desk.id,sources,
    ...(!issue&&!data.deskDocument?{validation:'Codex project trust required. Owner review in the project terminal with node <plugin>/scripts/desk.mjs --review '+desk.id+'. Confirm only the final preview.'}:{}),
    changes:[...evidence,issue,gaps.length&&'Owner input needed for '+gaps.join(', '),
      ...(issue?[]:[(data.deskDocument?'Append to desks in ':'Create ')+deskFile+' after review',
        data.deskDocument?JSON.stringify(desk,(_,v)=>v===undefined?null:v,2):declaration(data,desk)])].filter(Boolean)
  })),...advice];
}

// Never accept a file name, owner or method from a caller. Ask only for
// missing business decisions and rebuild the declaration from current evidence.
export function proposal(data,id,answers){
  const draft=one(deskSetup(data,{id}).drafts);
  if(!draft||draft.issue||data.deskDocument)throw Error('No unique eligible new declaration. Review Suggestions again.');
  const desk={...draft.desk};
  for(const field of draft.gaps){
    if(!label(answers[field]))throw Error('Supply a single line for '+field+' (up to 160 characters).');
    desk[field]=answers[field];
  }
  return declaration(data,desk);
}
