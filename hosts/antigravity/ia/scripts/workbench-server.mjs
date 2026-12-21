// One stdio server. Plain projects need only the installed assets and Node.
// Start the pinned door lazily, with a private pipe and its own request ids.
import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { doorCommand } from './door.mjs';
import { PINNED } from './lib/cli.mjs';
import { boundary, digest, SelectionError } from './lib/workbench-source.mjs';
import { createWorkbench, mimeType, uri, workbenchTools } from './lib/workbench.mjs';

const plugin=dirname(import.meta.dirname);
const asset=name=>readFileSync(join(plugin,'config','workbench',name),'utf8');

// Read only explicit, single-line project table trust declarations. An unknown
// spelling or ambiguous multiline TOML context never grants access.
export function projectTrust(home,cwd){
  try{
    const file=join(home,'config.toml');
    const info=lstatSync(file);
    if(!info.isFile()||info.size>2*1024*1024)return;
    const text=readFileSync(file,'utf8');
    if(text.includes('"""')||text.includes("'''"))return;
    const projects=new Map();
    let current;
    for(const line of text.split(/\r?\n/)){
      if(/^\s*\[/.test(line)){
        current=undefined;
        const match=/^\s*\[projects\.(('[^']+')|("(?:\\.|[^"\\])+"))\]\s*(?:#.*)?$/.exec(line);
        if(match){
          const key=match[2]?match[2].slice(1,-1):JSON.parse(match[3]);
          if(isAbsolute(key))current=key;
        }
      }else if(current&&/^\s*trust_level\s*=/.test(line)){
        projects.set(current,/^\s*trust_level\s*=\s*["']trusted["']\s*(?:#.*)?$/.test(line));
      }
    }
    for(let dir=cwd;;dir=dirname(dir)){
      for(const [key,ok] of projects){
        if(relative(key,dir)==='')return ok&&realpathSync.native(key)===dir?dir:undefined;
      }
      if(dirname(dir)===dir||lstatSync(join(dir,'.git'),{throwIfNoEntry:false}))return;
    }
  }catch{return;}
}

function upstream({root,kind,version=PINNED}) {
  const spec=doorCommand({version});
  if(spec.error)throw new SelectionError('Cannot start the IA MCP door. Check the npm installation.');
  const child=spawn(spec.command,[...spec.args,'--root',root],{
    ...spec.options,cwd:plugin,stdio:['pipe','pipe','inherit']
  });
  let sequence=0;
  const pending=new Map();
  function stop(){
    for(const p of pending.values())p.reject(Error('Door unavailable'));
    pending.clear();
    child.stdin.end();
    if(child.exitCode===null)child.kill();
  }
  child.on('error',stop);
  child.on('exit',stop);
  child.stdin.on('error',stop);
  createInterface({input:child.stdout}).on('line',line=>{
    try{
      const msg=JSON.parse(line);
      const p=pending.get(msg.id);
      if(!p)return;
      pending.delete(msg.id);
      if(msg.error)p.reject(Error('Door refused the request'));
      else p.resolve(msg.result);
    }catch{stop()}
  });
  function send(method,params,id){
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
  }
  function request(method,params) {
    const id=++sequence;
    const timer=setTimeout(stop,90000);
    return new Promise((resolve,reject)=>{
      pending.set(id,{resolve,reject});
      send(method,params,id);
    }).finally(()=>clearTimeout(timer));
  }
  const ready=request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'ia-workbench',version:'1'}}).then(init=>{
    if(init.serverInfo?.name!=='ia-mcp-door'||init.serverInfo.version!==version)throw Error('Incompatible door');
    send('notifications/initialized',{});
  });
  return {stop,root,kind,version,async invoke(name,args){
    try{await ready}
    catch{throw new SelectionError('Cannot verify @inventarch/mcp-door@'+version+'. Check npm access and the selected release.')}
    return request('tools/call',{name,arguments:args});
  }};
}

export async function start(host,home){
  const cwd=realpathSync.native(process.cwd());
  const authorize=dir=>{
    if(host==='codex')return projectTrust(home,dir);
    if(host==='claude'&&process.env.CLAUDE_PROJECT_DIR&&realpathSync.native(process.env.CLAUDE_PROJECT_DIR)===dir)return dir;
  };
  let door;
  const invoke=async(selection,name,args)=>{
    if(door&&door.root!==selection.root)throw Error('Project changed. Reconnect.');
    if(door&&(door.version!==(selection.version??PINNED)||door.kind!==selection.kind)){
      door.stop();
      door=undefined;
    }
    door??=upstream(selection);
    try{return await door.invoke(name,args)}
    catch(error){
      door.stop();
      door=undefined;
      throw error;
    }
  };
  const reader=createWorkbench(cwd,authorize,async(selection,name,args)=>{
    const reply=await invoke(selection,name,args);
    const body=reply.structuredContent;
    if(reply.isError||!body?.ok)throw Error('No admitted view');
    return body.result;
  });
  const build=JSON.parse(asset('build.json'));
  const html=[1,2,3,4].map(i=>JSON.parse(asset('explorer-'+i+'.txt'))).join(''),catalogue=asset('tools.json');
  if(build.door!==PINNED||digest(html)!==build.htmlSha256||digest(catalogue)!==build.toolsSha256||digest(asset('steward.txt'))!==build.methodSha256)throw Error('Incompatible workbench assets');
  const enabled=process.env.IA_WORKBENCH_DISABLED!=='1';
  const tools=[...JSON.parse(catalogue),...(enabled?workbenchTools:[])];
  // A selected newer door may evict older session entries to enforce its storage limit.
  const session=tools.find(tool=>tool.name==='ia_session');
  if(session)session.annotations.destructiveHint=true;
  const resource={uri,mimeType,name:'InventArch Workbench',_meta:{ui:{prefersBorder:true,csp:{connectDomains:[],resourceDomains:[]}}}};
  let state='new';
  const rpcError=(code,message)=>({error:{code,message}});
  const ok=result=>({result});
  const route=async({method,params={}})=>{
    if(method==='ping')return ok({});
    if(state==='new'&&method==='initialize'&&params.clientInfo&&params.protocolVersion){
      state='negotiated';
      return ok({protocolVersion:'2025-11-25',serverInfo:{name:'ia-mcp-door',version:PINNED},
        capabilities:{tools:{},...(enabled?{resources:{}}:{})},
        instructions:(enabled?'For workspace orientation, blockers, a workbench or IA setup advice use ia_open_explorer first, including in a plain project. ':'')+
          'Use ia_session, ia_catalogue and ia_method for bound work. Declare phase and primitive for context. Scope tokens expire within this server. Selection grants no execution.'});
    }
    if(state!=='ready')return rpcError(-32000,'Initialize the server first');
    if(method==='tools/list')return ok({tools});
    if(enabled&&method==='resources/list')return ok({resources:[resource]});
    if(enabled&&method==='resources/templates/list')return ok({resourceTemplates:[]});
    if(enabled&&method==='resources/read'&&params.uri===uri)return ok({contents:[{...resource,text:html}]});
    if(method!=='tools/call')return rpcError(-32601,'Unknown method or resource');
    const {name,arguments:args={}}=params;
    if(!tools.some(t=>t.name===name))return rpcError(-32602,'Unknown tool');
    try{
      if(enabled&&workbenchTools.some(t=>t.name===name)){
        const result=await reader.call(name,args,params._meta?.threadId??'');
        return ok(result);
      }
      const trusted=authorize(cwd);
      if(!trusted)throw Error('Select a trusted project in the host');
      return ok(await invoke(boundary(cwd,trusted),name,args));
    }catch(error){
      const message=error instanceof SelectionError?error.message:/^Stale/.test(error.message)?'Stale selection. Reopen the workbench.':'Selection unavailable. Check project trust, scope and the selected installation.';
      return ok({_meta:{},isError:true,content:[{type:'text',text:message}]});
    }
  };
  const input=createInterface({input:process.stdin});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{door?.stop();process.exit(0)});
  try{
    for await(const line of input){
      let id=null,response;
      try{
        if(Buffer.byteLength(line)>4194304)throw Error('Message too large');
        const request=JSON.parse(line);
        if(request.jsonrpc!=='2.0'||typeof request.method!=='string')throw Error('Malformed request');
        if(request.id===undefined){
          if(request.method==='notifications/initialized'&&state==='negotiated')state='ready';
          continue;
        }
        id=request.id;
        response=await route(request);
      }catch{response=rpcError(-32600,'Invalid request')}
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...response})+'\n');
    }
  }finally{door?.stop()}
}
