import {readBindingsSource,selectBinding} from './binding.mjs';
import {lockedKitId} from './kit.mjs';
import {one,participant,methodFor,texts,hasCoverage} from './desk-evidence.mjs';
import {ledger,project} from './lifecycle.mjs';
import {digest} from './workbench-source.mjs';

function binding(data,key){
  try{
    const route=selectBinding(data.bindings,...key.split('.'));
    const kit=lockedKitId(data.installations,route.kit);
    const rows=data.installations.filter(({row})=>row?.id===kit);
    if(!kit||rows.length>1)return {issue:'Ambiguous kit installation for '+key};
    if(!rows.length||!data.extra.has('kit/'+kit))return {issue:'Kit not installed for '+key};
    const [{via,row}]=rows;
    const warning=via==='entry'&&route.kit!==kit&&route.kit!==kit.split('/').at(-1)
      ?'Use '+kit+' for '+key+' in .ia/bindings.json. The package uses a different folder.':undefined;
    return {...route,kit,version:row.version,warning};
  }catch(error){
    return {issue:error.code==='IA-CORE-NO-METHOD'?'Method unbound for '+key:'Cannot verify binding for '+key};
  }
}

export function matchesKit(kits,required,installations){
  if(!required)return true;
  const key=lockedKitId(installations,required);
  if(!key||!kits?.length)return false;
  if(kits.includes(key))return true;
  // A short stage name must identify one installed kit, as in the host guard.
  const match=one(installations.filter(({row})=>typeof row?.id==='string'&&row.id.split('/').pop().replace(/-kit$/,'')===key));
  return !!match&&kits.includes(match.row.id);
}

// A review reader can satisfy its own published gate. It is never a
// Knowledge method, and a general work binding is not a review reader.
function reviewRoute(data,stage){
  const route=data.reviewRead;
  if(stage?.review&&stage.kit&&route?.kit&&!route.warning&&
    (route.via==='exact'||route.via==='exact+precedence')&&route.capability==='review-read'&&
    matchesKit([route.kit],stage.kit,data.installations))return route;
}

export function methodState(data,person,method,stage){
  if(!person)return {issue:'Owner unresolved',cause:'declaration'};
  if(!method)return {issue:'Method missing',cause:'capability'};
  const cap=methodFor(data.rows,person.agent.name,method);
  if(!cap)return {issue:'Method unresolved for this owner',cause:'capability'};
  if(!person.mandates.length)return {issue:'Workspace mandate missing',cause:'mandate'};
  const effects=texts(cap,'execution','effects');
  const read=effects.includes('read')&&person.moves.includes('Observation');
  const write=effects.includes('local-write')&&person.moves.includes('Synthesis')&&hasCoverage(person.covers);
  if(!read&&!write)return {issue:effects.includes('local-write')?'No writable paths':'No permitted read or edit'};
  const review=read&&reviewRoute(data,stage);
  const reads=review?[review]:data.reads;
  const routes=[...(read?reads:[]),...(write?[data.write]:[])];
  const warnings=[...new Set(routes.map(r=>r.issue??r.warning).filter(Boolean))];
  const setupIssue=routes.every(r=>r.issue||r.warning)?warnings.join(' · '):undefined;
  if(!write)warnings.push('No writable paths');
  return {cap,review,kits:routes.map(r=>r.kit).filter(Boolean),issue:routes.every(r=>r.issue)?warnings.join(' · '):undefined,setupIssue,warnings};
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
  const resolve=key=>data.bindingError?{issue:data.bindingError}:binding(data,key);
  const reads=['knowledge.structure','knowledge.find'].map(resolve);
  data.reads=reads.every(r=>r.issue)?reads:reads.filter(r=>r.kit);
  data.reviewRead=resolve('work.review-read');
  data.write=resolve('delivery.change');
  try{data.snapshot=project(ledger(root))}
  catch{data.invalidDesk='Lifecycle unavailable. Recheck the local ledger.'}
  // Changes to the ledger invalidate a card, not its conversation's assignment.
  data.activityRevision=data.revision;
  data.revision=digest(JSON.stringify([data.revision,data.snapshot,data.bindingError]));
  data.desks=new Map();
  data.allDesks=new Map();
  for(const desk of data.extra.values()){
    if(desk.word!=='desk')continue;
    const [,workspace]=desk.id.split('/');
    const owner=one(data.edges.filter(e=>e.from===desk.id&&e.predicate==='owner'));
    const agent=one(data.rows.filter(r=>r.identity===owner?.to&&r.discriminator==='agent'));
    const person=agent&&participant(data.rows,workspace,agent.name);
    const state=methodState(data,person,data.primary.get(desk.id));
    if(state.issue)desk.status=state.issue;
    const entry={desk,person,...state};
    data.allDesks.set(desk.id,entry);
    if(workspace===data.workspace.name)data.desks.set(desk.id,entry);
  }
}

export function observedMethod(data,observed){
  if(!observed||data.bindingError||observed.revision&&observed.revision!==data.context.sourceRevision)return;
  const current=binding(data,observed.key);
  if(!current.kit||current.kit!==lockedKitId(data.installations,observed.kit)||current.capability!==observed.capability||
    observed.version&&observed.version!==current.version||
    current.profile&&current.profile!==observed.profile?.split('/').at(-1))return;
  return {...observed,kit:current.kit};
}
