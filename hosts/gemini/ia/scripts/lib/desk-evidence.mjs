// A profile or a label can suggest a handoff. Neither authorizes its owner.
export const one=rows=>rows.length===1?rows[0]:undefined;
export const refusalCause=Symbol('desk refusal');
export const matchesStageDesk=(desk,name)=>desk.id===name||
  !name.startsWith('desk/')&&(desk.title===name||desk.id.split('/').at(-1)===name);
function values(row,section,key){
  const field=one(row?.sections?.filter(s=>s.name===section)??[])?.fields?.filter(f=>f.key===key)??[];
  const v=one(field)?.value;
  return v?.kind==='list'?v.items:v?[v]:[];
}
export const refs=(r,s,k,type)=>values(r,s,k).filter(v=>v.kind==='ref'&&v.discriminator===type).map(v=>v.name);
export const texts=(r,s,k)=>values(r,s,k).map(v=>v.text).filter(v=>typeof v==='string');
export const find=(rows,type,name)=>one(rows.filter(r=>r.discriminator===type&&r.name===name));

export function participant(rows,workspace,owner){
  const agent=find(rows,'agent',owner);
  if(!agent||!find(rows,'workspace',workspace))return;
  const mandates=rows.filter(r=>r.discriminator==='mandate'&&
    one(refs(r,'authority','participant','agent'))===owner&&refs(r,'authority','scope','workspace').includes(workspace));
  const moves=texts(mandates[0],'authority','moves').filter(move=>mandates.every(m=>texts(m,'authority','moves').includes(move)));
  // An explicit allowlist can restrict the host shell. An omitted list grants
  // no IA moves but says nothing about the host's existing permissions.
  const shellRestrictions=mandates.filter(m=>m.sections.some(s=>s.name==='authority'&&s.fields.some(f=>f.key==='moves'))&&
    !texts(m,'authority','moves').includes('Execution')).map(m=>m.identity);
  return {agent,mandates,moves,shellRestrictions,covers:mandates.map(m=>texts(m,'authority','covers'))};
}

export function workspaceSteward(rows,workspace){
  const owner=one(refs(workspace,'composition','steward','agent'));
  if(owner)return participant(rows,workspace.name,owner);
}
export function shellPolicy(steward,person){
  const shellRestrictions=[...new Set([...(steward?.shellRestrictions??[]),...person.shellRestrictions])];
  return {hostShell:!shellRestrictions.length,shellRestrictions};
}

export function methodFor(rows,owner,method){
  if(!method)return;
  const book=find(rows,'playbook',method);
  const capability=one(rows.filter(r=>r.discriminator==='capability'
    &&one(refs(r,'invocation','agent','agent'))===owner
    &&texts(r,'invocation','mode').every(mode=>['delegated','user','model'].includes(mode))
    &&(r.name===method||book&&refs(r,'composition','playbooks','playbook').includes(method))));
  if(capability&&find(rows,'capability',capability.name))return capability;
}

// Intersect directory prefixes and literal files, just as the guard does.
// A possible overlap does not authorize any particular path.
export function coverage(groups){
  if(!groups?.length||groups.some(group=>!group.length))return [];
  const includes=(prefix,path)=>prefix.endsWith('/')?path.startsWith(prefix):prefix===path;
  return [...new Set(groups.flat())].filter(path=>!/[\\:*?"<>|\x00-\x1f]/.test(path)&&
    path.replace(/\/$/,'').split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p))&&
    groups.every(group=>group.some(prefix=>includes(prefix,path))));
}
export const hasCoverage=groups=>coverage(groups).length>0;
