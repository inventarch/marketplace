import { randomUUID } from 'node:crypto';

// Ephemeral responsibility belongs to this local conversation, never to a
// project declaration. A receipt describes only the operation we observed.
export function activityLog(now=Date.now) {
  const sessions=new Map();
  const stamp=()=>new Date(now()).toISOString();
  function current(id,revision) {
    let entry=sessions.get(id);
    if(!entry || entry.revision!==revision || now()-entry.updated>=30*60*1000){
      sessions.delete(id);
      if(sessions.size>=64)sessions.delete(sessions.keys().next().value);
      entry={revision,updated:now(),version:randomUUID()};
      sessions.set(id,entry);
    }
    return entry;
  }
  function view(id,data) {
    const state=current(id,data.activityRevision??data.revision);
    return {version:state.version,asOf:stamp(),expires:new Date(state.updated+1800000).toISOString(),
      assignment:state.assignment,execution:state.execution};
  }
  function act(id,data,args,call) {
    const state=current(id,data.activityRevision??data.revision);
    if(args.expected!==state.version || state.execution?.status==='running')throw Error('Stale activity');
    const desk=data.extra.get(args.deskId);
    if(args.action==='take'){
      if(desk?.word!=='desk')throw Error('Unknown desk');
      const parent=data.edges.find(e=>e.to===desk.id && e.predicate==='declares')?.from;
      const workspace=data.items.find(r=>r.id===parent&&r.word==='workspace');
      if(!workspace)throw Error('Unknown workspace');
      const ownerId=data.edges.find(e=>e.from===desk.id && e.predicate==='owner')?.to;
      const declaredOwner=data.items.find(r=>r.id===ownerId&&r.word==='agent')?.title;
      state.assignment={id:randomUUID(),deskId:desk.id,desk:desk.title,workspace:workspace.title,at:stamp(),declaredOwner};
      state.execution=undefined;
    }else if(args.action==='release'){
      if(!state.assignment)throw Error('Stale assignment');
      state.assignment=undefined;
      state.execution=undefined;
    }else if(args.action==='trace'){
      const assignment=state.assignment;
      if(!assignment)throw Error('Missing assignment');
      const targets=data.edges.filter(e=>e.from===assignment.deskId && ['owner','method'].includes(e.predicate)).map(e=>e.to);
      const start=[...new Set(targets)].slice(0,32);
      if(!start.length)throw Error('No admitted endpoints');
      const run={id:randomUUID(),assignmentId:assignment.id,started:stamp(),status:'running'};
      state.execution=run;
      // Request only admitted endpoints. Never accept host commands or a result from the caller.
      Promise.resolve().then(()=>call('ia_traverse',{within:data.token,start,direction:'both',depth:1}))
        .then(graph=>{
          if(!Array.isArray(graph?.edges)||graph.revision && graph.revision!==data.context.sourceRevision)throw Error('Unavailable');
          const visible=new Set(data.items.map(r=>r.id));
          const links=[...data.edges,...graph.edges].filter(e=>visible.has(e.from)&&visible.has(e.to)
            && (start.includes(e.from)||start.includes(e.to)));
          run.links=new Set(links.map(e=>JSON.stringify([e.from,e.to,e.predicate]))).size;
          run.status='completed';
        }).catch(()=>{run.status='failed'}).finally(()=>{
          run.ended=stamp();
          state.version=randomUUID();
        });
    }else throw Error('Unknown action');
    state.updated=now();
    state.version=randomUUID();
    return structuredClone(view(id,data));
  }
  return {view,act,clear:()=>sessions.clear()};
}
