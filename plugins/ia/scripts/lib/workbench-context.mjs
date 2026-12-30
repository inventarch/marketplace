// Project declarations describe possible work. Only the door can resolve a method.
import {join} from 'node:path';

const key = value => typeof value==='string' && /^[a-z0-9][a-z0-9_.-]{0,119}$/i.test(value);
const text = (value,max=512) => typeof value==='string' ? value.trim().slice(0,max) : '';
const list = value => Array.isArray(value) ? value : [];
export function describeContext(rows, data, read, digest) {
  const index = new Map();
  for(const row of rows){
    const k=row.discriminator+'/'+row.name;
    index.set(k,index.has(k)?null:row.identity);
  }
  const sourceRevision=data.revision;
  const extra=new Map();
  data.primary=new Map();
  data.rows=rows;
  const link=(from,to,predicate)=>{if(from&&to)data.edges.push({from,to,predicate,origin:'declared'})};
  const json=file=>{try{return JSON.parse(read(file))}catch{return null}};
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
  for(const system of [...systems].slice(0,128)){
    const path='.ia/src/systems/'+system+'/desks.json';
    const doc=json(path);
    if(doc?.standing!=='declaration-only'||!key(doc.workspace))continue;
    const parent=index.get('workspace/'+doc.workspace);
    if(!parent || !rows.some(r=>r.identity===parent&&(r.source.path.replaceAll('\\','/').startsWith('.ia/src/systems/'+system+'/')||parent===data.owner)))continue;
    const desks=list(doc.desks);
    const idFor=k=>'desk/'+doc.workspace+'/'+k;
    for(const desk of desks.slice(0,100)){
      if(!key(desk?.id)||desks.filter(d=>d?.id===desk.id).length!==1)continue;
      const id=idFor(desk.id);
      if(extra.has(id)){data.primary.delete(id);continue}
      if(key(desk.method))data.primary.set(id,desk.method);
      const summary=['owner','decider','takes','gives','gate','method'].filter(k=>text(desk[k])).map(k=>k+': '+text(desk[k])).join('\n');
      add({id,word:'desk',title:text(desk.label)||desk.id,status:'Declared',locator:path+'#'+desk.id,summary},parent);
      link(id,index.get('agent/'+desk.owner),'owner');
      for(const method of [desk.method,...list(desk.also)].filter(key)){
        link(id,index.get('playbook/'+method)??index.get('capability/'+method),'method');
      }
      for(const next of list(desk.next).filter(key)){
        if(desks.some(d=>d?.id===next))link(id,idFor(next),'next');
      }
    }
  }
  const lock=json(join('.ia','distributions.lock.json'));
  const routes=json(join('.ia','bindings.json'))?.bindings;
  for(const pkg of list(lock?.packages)){
    if(typeof pkg?.id!=='string'||!pkg.id.endsWith('-kit')||pkg.id.split('/').length!==2||!pkg.id.split('/').every(key)||!key(pkg.version))continue;
    const id='kit/'+pkg.id;
    add({id,title:pkg.id+' @ '+pkg.version,word:'kit',locator:'.ia/distributions.lock.json#'+pkg.id,status:'Locked'},data.owner);
    for(const [activity,options] of Object.entries(routes??{})){
      if(!key(activity.replace(/\.\*$/,'.all')))continue;
      for(const option of [options].flat()){
        if(option?.kit!==pkg.id||!key(option.capability))continue;
        add({id:'route/'+pkg.id+'/'+activity+'/'+option.capability,title:activity+' \u2192 '+option.capability,
          status:'Configured',word:'binding',locator:'.ia/bindings.json#'+activity},id);
      }
    }
  }
  data.items.push(...extra.values());
  data.edges=data.edges.filter(e=>(!e.to.startsWith('desk/')||extra.has(e.to)));
  data.extra=extra;
  if(extra.size)data.revision=digest(JSON.stringify([data.revision,[...extra.values()],data.edges.filter(e=>extra.has(e.from)||extra.has(e.to))]));
  directory.sort((a,b)=>Number(b.id===data.owner)-Number(a.id===data.owner));
  data.context={root:data.owner,sourceRevision,directory:directory.slice(0,600),limited:directory.length>600,records:rows.length};
}
