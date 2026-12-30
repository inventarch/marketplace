import {ledger,project} from './lifecycle.mjs';

const words=s=>String(s??'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
const normalize=s=>words(s).join(' ');
function pick(rows,score){
  const ranked=rows.map(r=>[r,score(r)]).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
  if(!ranked.length)return;
  return ranked[1]?.[1]===ranked[0][1]?null:ranked[0][0];
}
export function route(data,objective,binding,snapshot){
  const intent=' '+normalize(objective)+' ';
  const contains=s=>!!normalize(s)&&intent.includes(' '+normalize(s)+' ');
  // Ordinary prose often shares one word with an unrelated desk or stage.
  // Require a full label. Short action names need an explicit item or desk.
  const generic=new Set(['check','review','release','read','write','build','test','plan','work','design','publish','audit','verify','delivery','run']);
  const explicit=s=>contains(s)&&(!generic.has(normalize(s))||contains('desk '+s)||contains(s+' desk'));
  const score=s=>explicit(s)?100+normalize(s).length:0;
  const items=snapshot.items;
  const named=pick(items,i=>explicit(i.id)?1000:explicit(i.title)?normalize(i.title).length:0);
  const targets=items.flatMap(i=>i.stages.filter(s=>['ready','accept','start'].includes(s.status)).map(s=>({i,s})));
  const ambiguous={reason:'Multiple possible targets. Clarify the item or stage.'};
  if(named===null)return ambiguous;
  const candidates=targets.filter(t=>!named||t.i===named);
  const activeKit=binding?.kit;
  const match=pick(candidates,({i,s})=>Math.max(score(s.desk),score(s.id),named?0:score(i.title),
    named&&contains(s.id)?100:0,named?1:0,(named||!objective)&&activeKit&&s.kit&&[activeKit,activeKit.split('/').pop().replace(/-kit$/,'')].includes(s.kit)?1.5:0));
  if(match===null)return {...ambiguous,item:named?.id};
  if(match)return {item:match.i.id,desk:match.s.desk,stage:match.s.id,reason:named?'Current stage of requested item':objective?'Objective matches an available stage':'Observed method matches a required kit'};
  if(named)return {item:named.id,reason:'No available stage on this item'};
  const desk=pick([...data.extra.values()].filter(d=>d.word==='desk'),d=>{
    const workspace=d.id.split('/')[1];
    const linked=binding&&data.edges.some(e=>e.from===d.id&&e.predicate==='method'&&e.to.endsWith('/'+binding.capability));
    const base=Math.max(score(d.title),contains(d.id)?500:0,explicit(d.id.split('/').at(-1))?2:0);
    return base?base+words(workspace).filter(w=>contains(w)).length:!objective&&linked?1:0;
  });
  if(desk===null)return ambiguous;
  if(desk){
    const parent=data.edges.find(e=>e.to===desk.id&&e.predicate==='declares')?.from;
    const owner=data.edges.find(e=>e.from===desk.id&&e.predicate==='owner')?.to;
    return {desk:desk.title,deskId:desk.id,workspace:data.items.find(i=>i.id===parent)?.title,owner:data.items.find(i=>i.id===owner)?.title,reason:objective?'Objective matches a declared desk':'Observed method links to this desk'};
  }
  return {reason:objective?'No unique desk for this objective':'Exploring · no confirmed task'};
}

export function position(root,data,objective,binding){
  try{
    const snapshot=project(ledger(root));
    const focus=route(data,objective,binding,snapshot);
    const sorted=snapshot.items.sort((a,b)=>Number(b.id===focus.item)-Number(a.id===focus.item));
    return {focus,version:snapshot.version,total:sorted.length,items:sorted.slice(0,12)};
  }catch{return {focus:{reason:'Lifecycle unavailable. Recheck the local ledger.'},items:[]}}
}
export function summary(p){
  const f=p.focus;
  return [ [f.desk?'Focus · '+f.desk:'Focus unresolved',f.workspace,f.reason,f.owner&&'Declared owner '+f.owner].filter(Boolean).join(' · '),
    ...p.items.map(i=>i.title+' · '+i.id+' · '+i.floor+' v'+i.definition+' · r'+i.revision+' · '+i.stages.filter(s=>s.status!=='blocked'&&s.status!=='pass').map(s=>[s.desk,s.status,s.actor,s.kit&&'requires '+s.kit].filter(Boolean).join(' / ')).join(' + '))];
}
