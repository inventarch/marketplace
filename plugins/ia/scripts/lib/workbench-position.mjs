import {matchesKit,methodState} from './desk-discovery.mjs';
import {matchesStageDesk,refusalCause} from './desk-evidence.mjs';

const words=s=>String(s??'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
const normalize=s=>words(s).join(' ');
function best(rows,score){
  const ranked=rows.map(r=>[r,score(r)]).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
  return ranked.filter(([,n])=>n===ranked[0][1]).map(([r])=>r);
}
const choices=names=>'Multiple possible targets. Choose '+names.sort().slice(0,10).join(' or ')+'.';

function selectDesk(data,matches,focus,stage){
  if(matches.length>1)return {...focus,reason:choices(matches.map(d=>d.title+' ('+d.id+')'))};
  const [desk]=matches;
  if(!desk)return {...focus,reason:'No desk declared for the selected stage.'};
  const entry=data.allDesks?.get(desk.id);
  const state=stage?.review&&entry?methodState(data,entry.person,data.primary.get(desk.id),stage):entry;
  if(state?.issue)return {...focus,pendingDesk:desk.id,reason:desk.title+' · '+state.issue,[refusalCause]:state.cause};
  if(stage?.actor&&entry?.person&&entry.person.agent.name!==stage.actor)
    return {...focus,reason:'The accepted participant differs from the declared owner.'};
  if(stage&&state?.kits&&!matchesKit(state.kits,stage.kit,data.installations))
    return {...focus,reason:'No eligible binding for the stage kit.'};
  const parent=data.edges.find(e=>e.to===desk.id&&e.predicate==='declares')?.from;
  const owner=data.edges.find(e=>e.from===desk.id&&e.predicate==='owner')?.to;
  return {...focus,desk:desk.title,deskId:desk.id,workspace:data.items.find(i=>i.id===parent)?.title,
    owner:data.items.find(i=>i.id===owner)?.title,reason:[focus.reason,...state?.warnings??[]].join(' · ')};
}

export function route(data,objective,binding,snapshot){
  if(data.invalidDesk)return {reason:data.invalidDesk};
  // Keep literal keys out of free-text matching, including item titles.
  const keys=new Set();
  const intent=' '+normalize(objective?.replace(/(?<![\w./-])desk\/[\w./-]+/g,k=>{
    const parts=k.split('/');
    if(parts.length!==3||!parts[2]||!data.rows?.some(r=>r.discriminator==='workspace'&&r.name===parts[1]))return ' ';
    keys.add(data.allDesks?.has(k)?k:k.replace(/\.$/,''));
    return ' ';
  }))+' ';
  const contains=s=>!!normalize(s)&&intent.includes(' '+normalize(s)+' ');
  // Generic verbs in a request are not a desk selection.
  const generic=new Set(['check','review','release','read','write','build','test','plan','work','design','publish','audit','verify','delivery','run']);
  const explicit=s=>contains(s)&&(!generic.has(normalize(s))||contains('desk '+s)||contains(s+' desk'));
  const score=s=>explicit(s)?100+normalize(s).length:0;
  const items=snapshot.items;
  // Method task names can be arbitrary slugs. Only a ledger item pins a stage.
  const pinned=data.task&&items.find(i=>i.id===data.task);
  const namedItems=best(items,i=>explicit(i.id)?1000:explicit(i.title)?normalize(i.title).length:0);
  if(namedItems.length>1)return {reason:choices(namedItems.map(i=>i.id))};
  if(pinned&&namedItems.length&&namedItems[0]!==pinned)return {reason:'Requested item differs from the current task pin.'};
  const named=pinned||namedItems[0];
  if(keys.size>1)return {reason:choices([...keys])};
  const [key]=keys;
  const requested=data.allDesks?.get(key)?.desk;
  if(key&&!requested)return {reason:'No desk declared for the requested key.'};
  const stageMatches=(d,s)=>matchesStageDesk(d,s.desk)&&(d.id===s.desk||data.desks.has(d.id));
  const candidates=items.filter(i=>!named||i===named).flatMap(i=>i.stages
    .filter(s=>['ready','accept','start'].includes(s.status)&&(!requested||stageMatches(requested,s))).map(s=>({i,s})));
  if(requested&&!candidates.length){
    if(named)return {item:named.id,reason:'The requested desk does not match the current item.'};
    return selectDesk(data,[requested],{reason:'Objective names a declared desk'});
  }
  const kit=binding?.kit;
  const targets=best(candidates,({s})=>Math.max(score(s.desk),score(s.id),named&&contains(s.id)?100:0,named||requested?1:0,
    (named||!objective)&&kit&&s.kit&&matchesKit([kit],s.kit,data.installations)?1.5:0));
  if(targets.length>1)return {item:named?.id,reason:choices(targets.map(({i,s})=>i.id+' / '+s.id+' · '+s.desk))};
  const desks=data.desks?[...data.desks.values()].map(d=>d.desk):[...data.extra.values()].filter(d=>d.word==='desk');
  if(targets.length){
    const [{i,s}]=targets;
    const focus={item:i.id,stage:s.id,reason:pinned?'Current stage of pinned item':named?'Current stage of requested item':objective?'Objective matches an available stage':'Observed method matches a required kit'};
    if(!data.desks)return {...focus,desk:s.desk};
    const matches=requested?[requested]:[...data.allDesks.values()].map(d=>d.desk).filter(d=>stageMatches(d,s));
    return selectDesk(data,matches,focus,s);
  }
  if(named)return {item:named.id,reason:'No available stage on this item'};
  const matches=best(desks,d=>{
    const linked=binding&&data.edges.some(e=>e.from===d.id&&e.predicate==='method'&&e.to.endsWith('/'+binding.capability));
    return Math.max(score(d.title),explicit(d.id.split('/').at(-1))?2:0,!objective&&linked?1:0);
  });
  if(matches.length)return selectDesk(data,matches,{reason:objective?'Objective matches a declared desk':'Observed method links to this desk'});
  if(!desks.length)return {reason:'No desk declared'};
  // The owner names one desk for work that no other label claims. A tie still asks.
  // Judging or releasing a change is not making one, so those requests ask.
  const other=/^\W*(?:please\s+)?(?:review|approve|merge|release|deploy|publish)\b/i.test(objective??'');
  const fallback=objective&&!other&&!data.task?desks.filter(d=>d.id===data.defaultDesk):[];
  // A short name such as Review may still mean that desk.
  const meant=desks.filter(d=>d.id!==data.defaultDesk&&(contains(d.title)||contains(d.id.split('/').at(-1))));
  if(fallback.length&&meant.length)return {reason:choices([...fallback,...meant].map(d=>d.title+' ('+d.id+')'))};
  if(fallback.length)return selectDesk(data,fallback,{reason:'Default desk of this workspace'});
  return {idle:true,reason:objective?'No unique desk for this objective':'Exploring · no confirmed task'};
}

export function position(data,objective,binding){
  const snapshot=data.snapshot;
  if(!snapshot)return {focus:{reason:data.invalidDesk},items:[]};
  const focus=route(data,objective,binding,snapshot);
  const sorted=[...snapshot.items].sort((a,b)=>Number(b.id===focus.item)-Number(a.id===focus.item));
  return {focus,version:snapshot.version,total:sorted.length,items:sorted.slice(0,12)};
}
export function summary(p){
  const f=p.focus;
  return [ [f.desk?'Focus · '+f.desk:'Focus unresolved',f.workspace,f.reason,f.owner&&'Declared owner '+f.owner].filter(Boolean).join(' · '),
    ...p.items.map(i=>i.title+' · '+i.id+' · '+i.floor+' v'+i.definition+' · r'+i.revision+' · '+i.stages.filter(s=>s.status!=='blocked'&&s.status!=='pass').map(s=>[s.desk,s.status,s.actor,s.kit&&'requires '+s.kit].filter(Boolean).join(' / ')).join(' + '))];
}
