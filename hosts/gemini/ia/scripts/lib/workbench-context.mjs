// Project declarations describe possible work. Only the door can resolve a method.
import {join} from 'node:path';
import {declarable} from './codex-shell.mjs';
import {lockedKitId,lockedKitRows} from './kit.mjs';

const key = value => typeof value==='string' && /^[a-z0-9][a-z0-9_.-]{0,119}$/i.test(value);
const text = (value,max=512) => typeof value==='string' ? value.trim().slice(0,max) : '';
const list = value => Array.isArray(value) ? value : [];
export const deskFile='.ia/src/desks.json';
export const handoffFields=['takes','gives','gate','decider','refusal'];
export function describeContext(rows, data, read, digest, present) {
  const index = new Map();
  for(const row of rows){
    const k=row.discriminator+'/'+row.name;
    index.set(k,index.has(k)?null:row.identity);
  }
  const sourceRevision=data.revision;
  const extra=new Map();
  data.primary=new Map();
  data.commands=new Map();
  data.deskWarnings=[];
  data.deskGaps=new Map();
  data.rows=rows;
  const link=(from,to,predicate)=>{if(from&&to)data.edges.push({from,to,predicate,origin:'declared'})};
  const inputs=[];
  data.bindingDigest=null;
  const json=file=>{
    const raw=read(file);
    if(raw===undefined)return;
    const hash=digest(raw);
    inputs.push([file,hash]);
    if(file===join('.ia','bindings.json'))data.bindingDigest=hash;
    try{return JSON.parse(raw)}catch{return null}
  };
  const directory=[];
  const add=(item,parent)=>{
    if(extra.has(item.id))return;
    extra.set(item.id,item);
    link(parent,item.id,'declares');
    directory.push({id:item.id,word:item.word,title:item.title,parent});
  };
  for(const item of data.items){
    if(['agent','workspace','run'].includes(item.word))directory.push({id:item.id,word:item.word,title:item.title,
      ...(item.word==='run'?{standing:item.status==='Journal evidence'?'Journal evidence':'Authored history'}:{})});
  }
  // Fixed relative locations only. Require a matching admitted system and workspace.
  const systems=new Set(rows.map(r=>/^\.ia\/src\/systems\/([a-z0-9-]+)\//.exec(r.source.path.replaceAll('\\','/'))?.[1]).filter(Boolean));
  if(systems.size>128)data.invalidDesk='Desk directory exceeds the discovery limit.';
  const declarations=new Map();
  for(const system of [null,...[...systems].sort().slice(0,128)]){
    const path=system?'.ia/src/systems/'+system+'/desks.json':deskFile;
    const problem=message=>{
      if(system)data.deskWarnings.push(message+' in '+path+'.');
      else data.invalidDesk=message+' in '+path+'.';
    };
    const doc=json(path);
    if(doc===undefined&&!present?.(path))continue;
    if(doc?.standing!=='declaration-only'||!key(doc.workspace)||!Array.isArray(doc.desks)||doc.desks.length>100){
      problem('Cannot verify the desk declaration');
      continue;
    }
    const parent=index.get('workspace/'+doc.workspace);
    if(!parent||parent!==data.owner&&(!system||!rows.some(r=>r.identity===parent&&r.source.path.replaceAll('\\','/').startsWith('.ia/src/systems/'+system+'/')))){
      problem('The desk declaration does not identify this workspace');
      continue;
    }
    const desks=doc.desks;
    const idFor=k=>'desk/'+doc.workspace+'/'+k;
    if(!system){
      data.deskDocument=doc;
      if(doc.default!==undefined){
        if(desks.filter(d=>d?.id===doc.default).length===1&&key(doc.default))data.defaultDesk=idFor(doc.default);
        else problem('The default desk is not declared');
      }
    }
    for(const desk of desks){
      if(!key(desk?.id)){problem('Invalid local desk key');continue}
      const id=idFor(desk.id);
      if(declarations.has(id)){
        declarations.set(id,null);
        data.invalidDesk='Duplicate desk key '+id+'.';
        continue;
      }
      declarations.set(id,{desk,parent,path,desks,idFor});
    }
  }
  for(const [id,entry] of declarations){
    if(!entry)continue;
    const {desk,parent,path,desks,idFor}=entry;
    data.deskGaps.set(id,handoffFields.filter(k=>!text(desk[k])));
    if(key(desk.method))data.primary.set(id,desk.method);
    if(desk.commands!==undefined){
      if(Array.isArray(desk.commands)&&desk.commands.length<=64&&desk.commands.every(declarable))data.commands.set(id,desk.commands);
      else{
        const message='A command of '+id+' is not one plain command line.';
        if(path===deskFile)data.invalidDesk=message;
        else data.deskWarnings.push(message);
      }
    }
    const summary=['owner','decider','takes','gives','gate','refusal','method'].filter(k=>text(desk[k])).map(k=>k+': '+text(desk[k])).join('\n');
    add({id,word:'desk',title:text(desk.label)||desk.id,status:'Declared',locator:path+'#'+desk.id,summary},parent);
    if(key(desk.owner))link(id,index.get('agent/'+desk.owner),'owner');
    for(const method of [desk.method,...list(desk.also)].filter(key)){
      link(id,index.get('playbook/'+method)??index.get('capability/'+method),'method');
    }
    for(const next of list(desk.next).filter(key)){
      if(desks.some(d=>d?.id===next))link(id,idFor(next),'next');
    }
  }
  const lock=json(join('.ia','distributions.lock.json'));
  // Share kitInstallation's carrier rules, retaining all rows to reject
  // ambiguous installations and using only the verified snapshot above.
  data.installations=lockedKitRows(lock);
  const routes=json(join('.ia','bindings.json'))?.bindings;
  for(const {row:pkg} of data.installations){
    if(typeof pkg?.id!=='string'||!pkg.id.endsWith('-kit')||pkg.id.split('/').length!==2||!pkg.id.split('/').every(key)||!key(pkg.version))continue;
    const id='kit/'+pkg.id;
    add({id,title:pkg.id+' @ '+pkg.version,word:'kit',locator:'.ia/distributions.lock.json#'+pkg.id,status:'Locked'},data.owner);
  }
  for(const [activity,options] of Object.entries(routes??{})){
    if(!key(activity.replace(/\.\*$/,'.all')))continue;
    for(const option of [options].flat()){
      if(typeof option?.kit!=='string'||!key(option.capability))continue;
      const kit=lockedKitId(data.installations,option.kit);
      if(!extra.has('kit/'+kit))continue;
      add({id:'route/'+kit+'/'+activity+'/'+option.capability,title:activity+' \u2192 '+option.capability,
        status:'Configured',word:'binding',locator:'.ia/bindings.json#'+activity},'kit/'+kit);
    }
  }
  data.items.push(...extra.values());
  data.edges=data.edges.filter(e=>(!e.to.startsWith('desk/')||extra.has(e.to)));
  data.extra=extra;
  data.revision=digest(JSON.stringify([data.revision,inputs,data.invalidDesk,data.deskWarnings]));
  directory.sort((a,b)=>Number(b.id===data.owner)-Number(a.id===data.owner)||Number(a.word==='run')-Number(b.word==='run'));
  data.context={root:data.owner,sourceRevision,directory:directory.slice(0,600),limited:directory.length>600,records:rows.length};
}
