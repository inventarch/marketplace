// A complete synthetic lobby: a Codex home, a registry, four repositories and
// a stand-in door. The real server and the real guard run against it.
import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digest} from '../../scripts/lib/workbench-source.mjs';
import {guard} from '../../scripts/codex-pre-tool.mjs';
import {sandbox,SCRIPTS} from './fixtures.mjs';

const base=JSON.parse(readFileSync(new URL('../../config/workbench/build.json',import.meta.url))).bases.find(b=>b.version==='3.4.0');
const doorVersion=JSON.parse(readFileSync(new URL('../../config/workbench/build.json',import.meta.url))).door;
// Answers only what a door owns. The token carries the process id, so a test
// can prove that two sessions never shared a door.
const DOOR=`
const {readFileSync}=require('node:fs');const {join}=require('node:path');
const root=process.argv.at(-1),name=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).name;
const owner='workspace-system/definition/workspace/'+name,revision=require('node:crypto').createHash('sha256').update(name).digest('hex');
const ref=(discriminator,n)=>({kind:'ref',discriminator,name:n}),list=items=>({kind:'list',items}),text=t=>({kind:'scalar',text:t});
const row=(word,n,sections)=>({identity:'workspace-system/definition/'+word+'/'+n,name:n,discriminator:word,band:0,source:{path:'.ia/src/workspace.ia'},
  sections:Object.entries(sections).map(([k,f])=>({name:k,fields:Object.entries(f).map(([key,value])=>({key,value}))}))});
const records=[{...row('workspace',name,{composition:{steward:ref('agent',name)}}),identity:owner},row('agent',name,{}),
  row('mandate',name+'-mandate',{authority:{participant:ref('agent',name),scope:list([ref('workspace',name)]),moves:list(['Observation','Execution'].map(text))}})];
if(require('node:fs').existsSync(join(root,'.ia','src','desks.json'))){
  records.push(row('agent','observer',{}),row('mandate','observer-only',{authority:{
    participant:ref('agent','observer'),scope:list([ref('workspace',name)]),moves:list([text('Observation')])}}));
  for(const agent of [name,'observer'])records.push(row('capability',agent+'-inspect',{
    invocation:{agent:ref('agent',agent)},execution:{effects:list([text('read')])}}));
}
const wrap=(value,extra)=>({structuredContent:value,content:[{type:'text',text:JSON.stringify(value)}],...extra});
let n=0;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line);if(id===undefined)return;
  const say=result=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
  if(method==='initialize')return say({serverInfo:{name:'ia-mcp-door',version:'${doorVersion}'}});
  const {name:tool,arguments:args}=params;
  if(args.within&&!args.within.startsWith('scope-'+name+'-'+process.pid+'-'))return say(wrap({ok:false,code:'IA-DB-STALE'},{isError:true}));
  if(require('node:fs').existsSync(join(root,'.ia','drift')))return say(wrap({ok:false,error:{code:'IA-DB-SOURCE-UNAVAILABLE',message:'Distribution lock-drift: SECRET project text'}},{isError:true}));
  if(tool==='ia_scope')return say(wrap({ok:true,result:{token:'scope-'+name+'-'+process.pid+'-'+(++n),revision}}));
  if(tool==='ia_records')return say(wrap({ok:true,result:{records,revision}}));
  if(tool==='ia_session')return say(wrap({sessionId:'session-'+name+'-'+process.pid+'-'+(++n),root,workspace:owner}));
  if(tool==='ia_catalogue')return say(wrap({lane:args.lane,items:[],workspace:owner}));
  if(tool==='ia_method')return say(wrap({error:{code:'IA-CORE-NO-METHOD'}},{isError:true}));
  say(wrap({ok:true,result:{tool,root}}));
});`;

export function lobbyFixture(t){
  // Registered before the sandboxes, so every server ends before its folder goes.
  const servers=[];
  t.after(()=>Promise.all(servers.map(stop=>stop())));
  const home=sandbox(t,'lobby-home-'),office=sandbox(t,'lobby-office-'),iaHome=sandbox(t,'lobby-ia-');
  const repos=Object.fromEntries(['Apps','Office','Knowledge','Marketplace','Drafts','Remote'].map(n=>[n,sandbox(t,n.toLowerCase()+'-')]));
  const terms={Apps:['apps','dashboard'],Office:['office','floor builder'],Knowledge:['kb','platform kb','specs'],Marketplace:['marketplace','plugin'],Drafts:['drafts'],Remote:['remote']};
  for(const [name,root] of Object.entries(repos)){
    if(name==='Drafts'){writeFileSync(join(root,'README.md'),'# Drafts\n');continue}
    mkdirSync(join(root,'.ia','src'),{recursive:true});
    writeFileSync(join(root,'.ia','src','workspace.ia'),'#! ia 1.0\n');
    writeFileSync(join(root,'package.json'),JSON.stringify({name:name.toLowerCase(),private:true}));
    writeFileSync(join(root,'.ia','distributions.lock.json'),JSON.stringify({packages:[base]}));
  }
  // Apps and Office declare bindings, without a Knowledge method.
  for(const name of ['Apps','Office'])writeFileSync(join(repos[name],'.ia','bindings.json'),
    JSON.stringify({format:1,bindings:{'delivery.*':{kit:'example/build-kit',capability:'build'}}}));
  const trust=(...names)=>writeFileSync(join(home,'config.toml'),names.map(n=>'[projects.'+JSON.stringify(repos[n])+']\ntrust_level = "trusted"\n').join('\n'));
  trust('Apps','Office','Knowledge','Marketplace','Drafts');
  const index=JSON.stringify({version:1,projects:[{name:'Sample',members:Object.entries(repos).map(([name,root])=>({name,root,terms:terms[name]}))}]});
  const profile=['private-agent @agent personal-assistant',
    '@agent-profile personal-assistant-profile\n@harness personal-lobby-harness\nimplementation lobby-intake-router\ntarget @agent-profile personal-assistant-profile\nmoves [Observation, Verification, Delegation]'];
  mkdirSync(join(office,'.ia','src','desks'),{recursive:true});
  mkdirSync(join(office,'.ia','office'));
  mkdirSync(join(home,'ia-guard'));
  writeFileSync(join(office,'.ia','src','workspace.ia'),profile[0]);
  writeFileSync(join(office,'.ia','src','desks','personal-assistant.ia'),profile[1]);
  writeFileSync(join(office,'.ia','office','projects.json'),index);
  const preferences=join(home,'prefs.json');
  writeFileSync(preferences,JSON.stringify({personal_lobby_folder:office}));
  writeFileSync(join(home,'ia-guard','lobby.json'),JSON.stringify({version:1,folder:office,preferences,digest:digest(index),identity:profile.map(digest)}));
  writeFileSync(join(home,'ia-guard','enabled'),'');
  const door=join(home,'door.cjs');
  writeFileSync(door,DOOR);

  function connect(name,scripts=SCRIPTS){
    const child=spawn(process.execPath,['-e','import(process.argv[1]).then(m=>m.start("codex",process.argv[2]))',pathToFileURL(join(scripts,'workbench-server.mjs')).href,home],
      {cwd:repos[name],stdio:['pipe','pipe','pipe'],env:{...process.env,IA_CORE_NPX_CLI:door,IA_HOME:iaHome,IA_WORKBENCH_DISABLED:'',CODEX_THREAD_ID:''}});
    let id=0,log='';
    child.stderr.on('data',d=>{log+=d});
    const waiting=new Map();
    createInterface({input:child.stdout}).on('line',line=>{const m=JSON.parse(line);waiting.get(m.id)?.(m);waiting.delete(m.id)});
    const send=(method,params)=>new Promise((resolve,reject)=>{
      const key=++id,timer=setTimeout(()=>reject(Error(method+' timed out: '+log)),20000);
      waiting.set(key,m=>{clearTimeout(timer);resolve(m)});
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n');
    });
    const ready=send('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'test'}}).then(r=>{
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');return r});
    const stop=()=>new Promise(done=>{if(child.exitCode!==null)return done();child.once('exit',done);child.stdin.end()});
    servers.push(stop);
    // Every call passes the guard first, as it does in Codex.
    async function call(tool,args={},thread='one'){
      await ready;
      const gate=await ask('mcp__ia__'+tool,args,thread,name);
      if(gate.denied)return {gate,isError:true,refused:gate.code};
      const reply=await send('tools/call',{name:tool,arguments:args,_meta:{threadId:thread}});
      return {gate,...reply.result,body:reply.result?.structuredContent,refused:reply.result?.structuredContent?.error?.code};
    }
    return {ready,send,call,stop};
  }
  async function ask(tool_name,tool_input={},session_id='one',from='Apps',cwd=repos[from]){
    const answer=(await guard({hook_event_name:'PreToolUse',cwd,session_id,tool_name,tool_input},home))?.hookSpecificOutput;
    const reason=answer?.permissionDecisionReason??'';
    return {denied:answer?.permissionDecision==='deny',reason,code:reason.split(': ')[0],additionalContext:answer?.additionalContext,
      detail:reason?JSON.parse(reason.split('\n').at(-1)):undefined};
  }
  return {home,iaHome,repos,trust,connect,ask};
}
