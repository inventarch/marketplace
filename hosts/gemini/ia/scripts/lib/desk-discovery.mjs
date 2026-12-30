import {readBindingsSource,selectBinding} from './binding.mjs';
import {one,participant,methodFor,texts,hasCoverage} from './desk-evidence.mjs';
import {ledger,project} from './lifecycle.mjs';
import {digest} from './workbench-source.mjs';

function binding(data,key){
  try{
    const route=selectBinding(data.bindings,...key.split('.'));
    const kit=one(data.packages.filter(p=>p?.id===route.kit));
    return kit&&data.extra.has('kit/'+route.kit)?{...route,version:kit.version}:{issue:'Kit not installed for '+key};
  }catch(error){
    return {issue:error.code==='IA-CORE-NO-METHOD'?'Method unbound for '+key:'Cannot verify binding for '+key};
  }
}

export function matchesKit(kits,required){
  return !required||kits?.some(id=>id===required||id.split('/').pop().replace(/-kit$/,'')===required);
}

export function methodState(data,person,method){
  if(!person)return {issue:'Owner unresolved'};
  if(!method)return {issue:'Method missing'};
  const cap=methodFor(data.rows,person.agent.name,method);
  if(!cap)return {issue:'Method unresolved for this owner'};
  if(!person.mandates.length)return {issue:'Workspace mandate missing'};
  const effects=texts(cap,'execution','effects');
  const read=effects.includes('read')&&person.moves.includes('Observation');
  const write=effects.includes('local-write')&&person.moves.includes('Synthesis')&&hasCoverage(person.covers);
  if(!read&&!write)return {issue:effects.includes('local-write')?'No writable paths':'No permitted read or edit'};
  const routes=[...(read?[data.read]:[]),...(write?[data.write]:[])];
  const warnings=routes.map(r=>r.issue).filter(Boolean);
  if(!write)warnings.push('No writable paths');
  return {cap,kits:routes.map(r=>r.kit).filter(Boolean),issue:routes.every(r=>r.issue)?warnings.join(' · '):undefined,warnings};
}

// Admission supplies all records. Only the fixed declaration and binding files
// and the workspace's validated lifecycle ledger supplement this selection.
export function discover(root,data){
  data.workspace=data.rows.find(r=>r.identity===data.owner);
  try{
    const source=readBindingsSource(root);
    if((source&&digest(source.bytes))!==data.bindingDigest)throw Error('Changed bindings');
    data.bindings=source?.data;
  }
  catch{data.bindings=null;data.bindingError='Cannot verify .ia/bindings.json'}
  data.read=data.bindingError?{issue:data.bindingError}:binding(data,'knowledge.structure');
  data.write=data.bindingError?{issue:data.bindingError}:binding(data,'delivery.change');
  try{data.snapshot=project(ledger(root))}
  catch{data.invalidDesk='Lifecycle unavailable. Recheck the local ledger.'}
  data.revision=digest(JSON.stringify([data.revision,data.snapshot,data.bindingError]));
  data.desks=new Map();
  if(data.context.limited){data.invalidDesk='Desk directory exceeds the discovery limit.';return}
  for(const desk of data.extra.values()){
    if(desk.word!=='desk')continue;
    const [,workspace]=desk.id.split('/');
    const owner=one(data.edges.filter(e=>e.from===desk.id&&e.predicate==='owner'));
    const agent=one(data.rows.filter(r=>r.identity===owner?.to&&r.discriminator==='agent'));
    const person=agent&&participant(data.rows,workspace,agent.name);
    const state=methodState(data,person,data.primary.get(desk.id));
    if(state.issue)desk.status=state.issue;
    if(workspace===data.workspace.name)data.desks.set(desk.id,{desk,person,...state});
  }
}

export function observedMethod(data,observed){
  if(!observed||data.bindingError||observed.revision&&observed.revision!==data.context.sourceRevision)return;
  const current=binding(data,observed.key);
  if(current.kit!==observed.kit||current.capability!==observed.capability||
    observed.version&&observed.version!==current.version||
    current.profile&&current.profile!==observed.profile?.split('/').at(-1))return;
  return observed;
}
