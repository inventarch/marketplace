// Canonical local lifecycle adapter. Office ships this same file as a resource.
// The owner controls enrollment and the ledger. No project code or commands run.
import {createHash,createPublicKey,randomUUID,sign,verify} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,rmdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,sep,isAbsolute,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';

const hash=value=>createHash('sha256').update(value).digest('hex');
function requireThat(ok,why){if(!ok)throw Error(why)}
const key=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(v);
const label=v=>typeof v==='string'&&v===v.trim()&&/^[^\p{C}]{1,96}$/u.test(v);
function check(f){
  requireThat(key(f.id)&&label(f.title)&&Array.isArray(f.layers)&&f.layers.length>=3&&f.layers.length<=12,'Use 3–12 steps');
  const ids=new Set();
  let reviews=0;
  for(const [i,layer] of f.layers.entries()){
    requireThat(Array.isArray(layer)&&layer.length>=1&&layer.length<=4,'Use 1–4 branches');
    for(const s of layer){
      requireThat(label(s.output)&&key(s.id)&&!ids.has(s.id)&&label(s.desk)&&(!s.kit||label(s.kit)),'Check stage IDs, desks and methods');
      ids.add(s.id);
      if(s.review){
        requireThat(layer.length===1&&i===f.layers.length-2,'Review must gate delivery');
        reviews++;
      }
    }
  }
  requireThat(reviews===1&&f.layers.at(-1).length===1,'Require independent review and one delivery');
}
export function stageRows(item){
  const rows=[];
  let ready=true;
  for(const layer of item.floor.layers){
    for(const s of layer){
      const event=item.events.findLast(e=>e.stage===s.id&&e.revision===item.revision);
      const status=event?.action==='pause'||!event?(item.held?'held':ready?'ready':'blocked'):event.action;
      rows.push({...s,status,...(event&&event.action!=='pause'?{actor:event.actor,evidence:event.evidence,attempt:event.attempt,at:event.at}:{})});
    }
    ready=ready&&layer.every(s=>rows.find(r=>r.id===s.id).status==='pass');
  }
  return rows;
}
export function project(state){
  return {version:state.version,floors:state.floors.filter(f=>f===state.floors.findLast(g=>g.id===f.id)),
    items:state.items.map(item=>({id:item.id,title:item.title,revision:item.revision,floor:item.floor.id,
      definition:item.floor.version,stages:stageRows(item)}))};
}
export function transition(state,cmd){
  requireThat(cmd.expected===state.version,'Stale ledger. Refresh first.');
  if(cmd.op==='publish'){
    const f={id:cmd.floor.id,title:cmd.floor.title,layers:cmd.floor.layers.map(layer=>layer.map(({id,desk,review=false,kit='',output=desk})=>{
      requireThat(typeof review==='boolean'&&typeof kit==='string','Invalid stage fields');
      return {id,desk,review,kit,output};
    }))};
    check(f);
    f.version=state.floors.filter(old=>old.id===f.id).length+1;
    state.floors.push(f);
  }else if(cmd.op==='create'){
    const floor=state.floors.findLast(f=>f.id===cmd.floor);
    requireThat(floor&&label(cmd.title)&&key(cmd.item)&&!state.items.some(i=>i.id===cmd.item),'Choose a published floor and unique item ID');
    state.items.push({id:cmd.item,title:cmd.title,floor,revision:1,events:[]});
  }else if(cmd.op==='enroll'){
    requireThat(typeof cmd.publicKey==='string'&&cmd.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'),'Supply a public key');
    const pub=createPublicKey(cmd.publicKey);
    const fingerprint=hash(pub.export({type:'spki',format:'der'}));
    requireThat(pub.asymmetricKeyType==='ed25519'&&key(cmd.actor)&&['maker','reviewer'].includes(cmd.role)
      &&!state.people.some(p=>p.fingerprint===fingerprint||p.actor===cmd.actor),'Use a distinct participant and key');
    state.people.push({actor:cmd.actor,role:cmd.role,fingerprint,publicKey:pub.export({type:'spki',format:'pem'})});
  }else{
    const item=state.items.find(i=>i.id===cmd.item);
    requireThat(item&&!item.held&&item.revision===cmd.revision&&item.floor.version===cmd.definition,'Stale item or definition');
    const stage=stageRows(item).find(s=>s.id===cmd.stage);
    requireThat(stage,'Unknown stage');
    const {op,actor,attempt,evidence,signature}=cmd;
    if(op==='pause'){
      requireThat(['accept','start'].includes(stage.status)&&attempt===stage.attempt,'Stale attempt');
    }else{
      const person=state.people.find(p=>p.actor===actor);
      requireThat(person&&person.role===(stage.review?'reviewer':'maker'),'Ineligible participant');
      requireThat(!stage.review||!item.events.some(e=>e.actor===actor&&!e.review),'Contributor cannot review');
      requireThat(label(evidence)&&verify(null,message(state,cmd),person.publicKey,Buffer.from(signature,'base64')),'Invalid worker receipt');
      if(op==='accept'){
        requireThat(stage.status==='ready'&&key(attempt)&&!item.events.some(e=>e.attempt===attempt),'Not available');
      }else{
        requireThat(attempt===stage.attempt&&actor===stage.actor,'Stale assignment');
        requireThat(op==='start'?stage.status==='accept':['pass','fail'].includes(op)&&stage.status==='start','Invalid transition');
      }
    }
    item.events.push({action:op,revision:item.revision,stage:stage.id,attempt,review:!!stage.review,
      actor:op==='pause'?stage.actor:actor,at:new Date().toISOString(),expected:cmd.expected,
      ...(op==='pause'?{}:{signature,evidence})});
    if(op==='fail'){
      item.revision++;
      item.held=item.revision>4;
    }
  }
  state.version++;
}
function message(state,c){
  return Buffer.from(JSON.stringify([state.project,c.expected,c.item,c.definition,c.revision,c.stage,c.attempt,c.actor,c.op,c.evidence]));
}
export function attest(state,c,privateKey){
  return {...c,signature:sign(null,message(state,c),privateKey).toString('base64')};
}
// Replay worker transitions before displaying persisted status. The local owner
// still controls the trust roots, definitions and operator-only dispositions.
export function validateHistory(state){
  const seen=new Set();
  for(const item of state.items){
    const definition=state.floors.find(f=>f.id===item.floor.id&&f.version===item.floor.version);
    requireThat(isDeepStrictEqual(definition,item.floor),'Changed definition');
    check(definition);
    const copy={...item,revision:1,held:false,events:[]};
    let previous=-1;
    for(const event of item.events){
      const {expected,action,stage,actor,revision,evidence,attempt,signature}=event;
      requireThat(Number.isSafeInteger(expected)&&expected>previous&&expected<state.version&&!seen.has(expected),'Invalid history');
      previous=expected;
      seen.add(expected);
      requireThat(['accept','start','pass','fail','pause'].includes(action),'Unknown event');
      transition({...state,items:[copy],version:expected},{op:action,expected,stage,actor,attempt,revision,
        evidence,signature,item:item.id,definition:definition.version});
      const replayed=copy.events.at(-1);
      requireThat(replayed.actor===actor&&replayed.review===event.review,'Changed actor or gate');
    }
    requireThat(copy.revision===item.revision&&copy.held===!!item.held,'Stale history');
  }
}
export function ledger(root,cmd={op:'read'},home=process.env.IA_HOME||join(homedir(),'.ia')){
  requireThat(isAbsolute(home),'Use an absolute IA home');
  home=resolve(home);
  root=realpathSync.native(root);
  const src=join(root,'.ia','src');
  requireThat(realpathSync.native(src)===src&&lstatSync(src).isDirectory(),'Choose a local IA project');
  for(const candidate of [home,join(homedir(),'.ia')]){
    if(!existsSync(candidate))continue;
    const base=realpathSync.native(candidate);
    requireThat(root!==base&&!root.startsWith(base+sep),'Choose a workspace outside IA home');
  }
  const dir=join(home,'lifecycle-v1');
  const project=hash(root);
  const path=join(dir,project+'.json');
  const load=()=>{
    const state=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{project,version:0,items:[],floors:[],people:[]};
    requireThat(state.project===project,'Wrong project');
    validateHistory(state);
    return state;
  };
  if(existsSync(dir))requireThat(realpathSync.native(dir)===dir,'Invalid lifecycle storage');
  if(existsSync(path))requireThat(lstatSync(path).isFile()&&realpathSync.native(path)===path,'Invalid ledger');
  if(cmd.op==='read')return load();
  mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=path+'.lock';
  try{mkdirSync(lock)}catch(error){if(error.code==='EEXIST')throw Error('Ledger busy. Refresh first.');throw error}
  try{
    const state=load();
    transition(state,cmd);
    const tmp=path+'.'+randomUUID();
    writeFileSync(tmp,JSON.stringify(state),{flag:'wx',mode:0o600});
    renameSync(tmp,path);
    return state;
  }finally{rmdirSync(lock)}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const [, ,root,input,identity]=process.argv;
    let cmd=input?JSON.parse(input.startsWith('@')?readFileSync(input.slice(1),'utf8'):Buffer.from(input,'base64').toString('utf8')):{op:'read'};
    if(identity)cmd=attest(ledger(root),cmd,readFileSync(identity));
    console.log(JSON.stringify(project(ledger(root,cmd))));
  }catch(error){console.log(JSON.stringify({error:error.code||error.message}));process.exitCode=1}
}
