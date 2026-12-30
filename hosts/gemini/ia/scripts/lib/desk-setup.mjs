import {one,refs,texts,find,participant,hasCoverage} from './desk-evidence.mjs';
import {matchesKit,methodState} from './desk-discovery.mjs';
import {deskFile} from './workbench-context.mjs';

const fields=['takes','gives','gate','decider','refusal'];
const key=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,95}$/.test(value);
const label=value=>typeof value==='string'&&value===value.trim()&&/^[^\p{C}]{1,160}$/u.test(value);
const field=(row,section,name)=>one(texts(row,section,name));

// A published floor describes repeatable work, even before the first item.
// A profile can specify a recurring outcome. A delegated capability with
// both an input and an outcome also describes a reusable handoff.
// Neither a task nor an installed kit provides evidence of a handoff.
function handoffs(data){
  const found=[];
  for(const floor of data.snapshot.floors){
    if(!key(floor.id)||!Number.isSafeInteger(floor.version)||!Array.isArray(floor.layers))continue;
    for(const [i,layer] of floor.layers.entries()){
      if(!Array.isArray(layer))continue;
      for(const stage of layer){
        if(!key(stage?.id)||!label(stage.desk)||!label(stage.output))continue;
        const prior=floor.layers[i-1];
        const takes=Array.isArray(prior)?prior.map(s=>s?.output).filter(label).join(' + '):undefined;
        found.push({id:stage.id,label:stage.desk,kit:stage.kit,takes:label(takes)?takes:undefined,gives:stage.output,
          source:'floor/'+floor.id+'@'+floor.version+'#'+stage.id});
      }
    }
  }
  for(const profile of data.rows.filter(r=>r.discriminator==='agent-profile')){
    const id=one(refs(profile,'composition','capabilities','capability'));
    const owner=one(refs(profile,'composition','agent','agent'));
    const gives=field(profile,'execution','outcomes');
    if(!key(id)||!key(owner)||!label(gives))continue;
    const existing=found.filter(f=>f.id===id&&f.gives===gives);
    if(existing.length===1&&!existing[0].profile)Object.assign(existing[0],{profile,owner});
    else found.push({id,label:id.replaceAll('-',' '),gives,owner,profile,source:profile.identity});
  }
  for(const cap of data.rows.filter(r=>r.discriminator==='capability')){
    const id=cap.name;
    const owner=one(refs(cap,'invocation','agent','agent'));
    const gives=field(cap,'execution','outcomes');
    if(!key(id)||!key(owner)||field(cap,'invocation','mode')!=='delegated'||
      !label(field(cap,'execution','input'))||!label(gives)||found.some(f=>f.id===id))continue;
    const person=participant(data.rows,data.workspace.name,owner);
    if(person?.mandates.length)found.push({id,label:id.replaceAll('-',' '),owner,gives,source:cap.identity});
  }
  return found;
}

export function deskSetup(data){
  const {workspace,rows,desks,invalidDesk}=data;
  if(invalidDesk||data.context.limited||data.truncated||!key(workspace.name))
    return {message:invalidDesk||'Desk discovery incomplete. Check the workspace selection.',drafts:[]};
  const contact=one(refs(workspace,'composition','steward','agent'));
  const steward=participant(rows,workspace.name,contact);
  const known=[...desks.values()];
  const drafts=[];
  const missing=handoffs(data).filter(h=>!known.some(({desk,cap})=>
    desk.id.endsWith('/'+h.id)||desk.title===h.label||desk.id===h.label||
    (!h.source.startsWith('floor/')&&(data.primary.get(desk.id)===h.id||cap?.name===h.id))));
  for(const h of missing.slice(0,24)){
    const cap=find(rows,'capability',h.id);
    const owner=one(refs(cap,'invocation','agent','agent'))??h.owner;
    const person=key(owner)?participant(rows,workspace.name,owner):undefined;
    const state=methodState(data,person,cap?.name);
    const book=find(rows,'playbook',one(refs(cap,'composition','playbooks','playbook')));
    const subject=field(book,'subject','subject-word');
    const input=field(cap,'execution','input');
    const takes=label(input)?input:h.takes??(label(subject)?subject:undefined);
    const inputSource=label(input)?cap.identity:h.takes?h.source:book?.identity;
    const contract=field(h.profile,'execution','mandate-contract');
    const desk={id:h.id,label:h.label,owner:person?.agent?.name,method:cap?.name,takes,gives:h.gives,
      gate:undefined,decider:undefined,refusal:undefined};
    const conflict=missing.some(other=>other!==h&&(other.id===h.id||other.label===h.label))||
      (h.owner&&owner!==h.owner)||h.profile&&!person?.mandates?.some(m=>m.name===one(refs(h.profile,'composition','mandate','mandate')));
    const issue=conflict?'Conflicting handoff evidence':state.issue??
      (matchesKit(state.kits,h.kit)?undefined:'No eligible binding for the stage kit.');
    const sources=[workspace.identity,h.source,h.profile?.identity,cap?.identity,book?.identity,
      person?.agent?.identity,...(person?.mandates??[]).map(r=>r.identity)].filter(Boolean);
    drafts.push({desk,issue,gaps:fields.filter(k=>!desk[k]),sources:[...new Set(sources)],
      evidence:['Key, label and output from '+h.source,
        'Owner and method from '+(cap?.identity??h.profile?.identity??'unresolved references'),
        takes&&'Input from '+inputSource,label(contract)&&'Review '+contract+' on '+h.profile.identity+' before choosing a gate'].filter(Boolean)});
  }
  const problems=known.filter(d=>d.issue).map(d=>d.desk.title+' · '+d.issue);
  const message=[!desks.size&&'No desk declared',...problems.slice(0,3),
    drafts.length&&'Review desk proposals in Suggestions',
    !desks.size&&(steward?'Steward '+contact:'Steward unresolved'),
    !desks.size&&!drafts.length&&'Recurring handoff not established',
    !desks.size&&(!steward?.moves.includes('Synthesis')||!hasCoverage(steward.covers))&&'No writable paths',
    ...new Set([data.read.issue,data.write.issue])].filter(Boolean).join(' · ');
  return {message,drafts,steward};
}

export function declaration(data,desk){
  const doc=data.deskDocument??{standing:'declaration-only',workspace:data.workspace.name,desks:[]};
  return JSON.stringify({...doc,desks:[...doc.desks,desk]},(_,value)=>value===undefined?null:value,2)+'\n';
}

export function deskSuggestions(data,setup){
  if(!setup.message)return [];
  const base={title:setup.message.slice(0,512),why:'Workspace '+data.workspace.name+' at '+data.revision,
    sources:[data.owner,...(setup.steward?[setup.steward.agent.identity,...setup.steward.mandates.map(m=>m.identity)]:[])],
    validation:'Read only here. An authorized owner must review the exact declaration at the current revision.',
    reversal:'Decline to keep this workspace unchanged.',reconsider:'Reuse an existing desk when the handoff is the same.'};
  if(!setup.drafts.length)return [{...base,changes:[data.invalidDesk||(
    data.desks.size?'Resolve the reported fields before using this desk.':
    'No edit proposed. Identify the recurring input, responsible agent, method, output, acceptance test, decider and refusal route. A steward is only a contact.')]}];
  return setup.drafts.map(({desk,issue,gaps,sources,evidence})=>({
    ...base,title:'Proposed desk/'+data.workspace.name+'/'+desk.id,sources,
    ...(!issue&&!data.deskDocument?{validation:'Owner review in the trusted project terminal with node <plugin>/scripts/desk.mjs --review '+desk.id+'. Confirm only the final preview.'}:{}),
    changes:[...evidence,issue,gaps.length&&'Owner input needed for '+gaps.join(', '),
      (data.deskDocument?'Append to desks in ':'Create ')+deskFile+' after review',
      data.deskDocument?JSON.stringify(desk,(_,v)=>v===undefined?null:v,2):declaration(data,desk)].filter(Boolean)
  }));
}

// Never accept a file name, owner or method from a caller. Ask only for
// missing business decisions and rebuild the declaration from current evidence.
export function proposal(data,id,answers){
  const draft=one(deskSetup(data).drafts.filter(d=>d.desk.id===id));
  if(!draft||draft.issue||data.deskDocument)throw Error('No unique eligible new declaration. Review Suggestions again.');
  const desk={...draft.desk};
  for(const field of draft.gaps){
    if(!label(answers[field]))throw Error('Supply a single line for '+field+' (up to 160 characters).');
    desk[field]=answers[field];
  }
  return declaration(data,desk);
}
