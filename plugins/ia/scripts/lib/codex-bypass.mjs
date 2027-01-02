// The person can lift the guard for one conversation by typing "Skip IA" or
// "Bypass IA". Codex marks the origin of every message part. Only text the
// person entered counts: never tool output, a project file, another agent's
// message or the wording of a question that an agent asked.
import {closeSync,existsSync,fstatSync,openSync,readdirSync,readSync} from 'node:fs';
import {join} from 'node:path';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lead='(?:(?:yes|yeah|yep|ok|okay|sure|please|just|and|then|now|so|also|but|go ahead and|let\'?s|you can|you may|i want you to)[\\s,:-]+)*';
const name='(?:the\\s+)?IA(?![\\w/-]|\\.\\w)';
const skip=new RegExp('^'+lead+'(?:skip|bypass)\\s+'+name,'i');
const later=new RegExp('(?:,|;|\\band|\\bthen|\\s-)\\s+(?:please\\s+|just\\s+)?(?:skip|bypass)\\s+'+name,'i');
const resume=new RegExp('(?:^'+lead+'|(?:,|;|\\band|\\bthen|\\s-)\\s+)(?:resume|re-?enable|restore|enforce|use|stop\\s+(?:skipping|bypassing)|(?:don\'?t|do not|never)\\s+(?:skip|bypass))\\s+'+name,'i');
const restore=/^(?:no[, ]+|please )?(?:turn|keep) (?:the )?IA(?: guard)? (?:back )?on\b/i;
// Without a boundary after the object, "skip IA packages" could disable the guard.
const ending=/^(?:\s+(?:routing|guard|enforcement))?(?:$|[.,;:!]| +(?:-|and\b|then\b|for\b|just\b|once\b|only\b|please\b|now\b))/i;
const doubt=/\b(?:don'?t|do not|never|not|cannot|can'?t|won'?t|without|if|whether|unless|should|would|could|may i|why|how|what|when|says?|said)\b/i;

// Returns 'message' (until the person's next message), 'conversation', 'resume'
// or nothing.
export function intent(text){
  let found;
  const plain=text.replace(/^\s*(```|~~~)[\s\S]*?(?:^\s*\1.*$|$(?![\s\S]))/gm,'\n').replaceAll('\u2019','\'');
  for(const raw of plain.split(/\r?\n/)){
    // Keep a placeholder so removing a quotation cannot join two directives.
    const row=raw.replace(/"[^"]*"|“[^”]*”|‘[^']*'|(?<!\w)'[^']*'(?!\w)|`[^`]*`/g,'…');
    if(/^\s*>/.test(row))continue;
    for(const part of row.split(/(?<=[.!?])[*_]*\s+/)){
      const line=part.replace(/^[\s*_#\\-]+|[\s*_\\]+$/g,'');
      const back=resume.exec(line)??restore.exec(line);
      const at=line.endsWith('?')?null:skip.exec(line)??later.exec(line);
      const tail=at&&line.slice(at.index+at[0].length);
      const lifts=at&&!doubt.test(line.slice(0,at.index))&&ending.test(tail)&&!/\b(?:if|when|unless)\b/i.test(tail);
      // A later sentence restoring the guard takes effect immediately.
      if(back){found=lifts&&at.index<back.index?'message':'resume';continue}
      if(!lifts)continue;
      found=/(?<![\w-])(?:only|once|just)\b/i.test(line.slice(at.index))?'message':'conversation';
    }
  }
  return found;
}

// The text the person entered in one row, or nothing.
function entered(row){
  const p=row.payload;
  if(row.type!=='response_item'||p?.type!=='message'||p.role!=='user'||!Array.isArray(p.content))return;
  const marks=p.internal_chat_message_metadata_passthrough;
  const parts=p.content.filter((c,i)=>typeof c?.text==='string'&&marks?.content_item_kinds?.[i]==='user.text'&&marks.content_item_metadata?.[i]?.provenance?.type==='user');
  if(!parts.length||typeof marks.turn_id!=='string')return;
  let text=parts.map(c=>c.text).join('\n');
  const reply=/^\s*<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>\s*$/.exec(text);
  if(reply){
    // An agent wrote the question. Only the answer is the person's.
    try{text=JSON.parse(reply[1]).map(r=>[r.answer].flat().filter(a=>typeof a==='string').join('\n')).join('\n')}catch{return}
  }else if(/^\s*# Files (?:pasted|mentioned) by the user/.test(text)){
    // The host lists file names first. The request follows its own heading.
    const own=/^## My request.*$/m.exec(text);
    if(!own)return;
    text=text.slice(own.index+own[0].length);
  }
  return {turn:marks.turn_id,text};
}

// Yields the wanted rows, newest first. A transcript can exceed a gigabyte.
function* backwards(file,needles,chunk=8<<20){
  const fd=openSync(file,'r');
  try{
    let end=fstatSync(fd).size,rest=Buffer.alloc(0);
    while(end>0){
      const size=Math.min(chunk,end),data=Buffer.alloc(size);
      end-=size;
      readSync(fd,data,0,size,end);
      const all=rest.length?Buffer.concat([data,rest]):data;
      const first=end?all.indexOf(10):-1;
      if(end&&first<0){rest=all;continue}
      let stop=all.length;
      // A needle is searched again only after its last place was used.
      const places=needles.map(()=>Infinity);
      while(stop>first+1){
        needles.forEach((n,i)=>{if(places[i]>=stop)places[i]=all.lastIndexOf(n,stop-1)});
        const at=Math.max(...places);
        if(at<=first)break;
        const from=all.lastIndexOf(10,at)+1,to=all.indexOf(10,at);
        // A summary repeats old messages and can be very large.
        if(all.toString('latin1',from,from+200).includes('"type":"compacted"')){stop=from;continue}
        try{yield JSON.parse(all.toString('utf8',from,to<0?all.length:to))}catch{ /* a row still being written */ }
        stop=from;
      }
      rest=end?all.subarray(0,first+1):Buffer.alloc(0);
    }
  }finally{closeSync(fd)}
}

// A conversation id carries its start time, which names its first folder. An
// edited message continues in a new file, on that later day. Newest first.
function transcripts(home,id){
  const start=parseInt(id.replaceAll('-','').slice(0,12),16);
  const dirs=[join(home,'archived_sessions')];
  for(let day=-1;start+day*86400000<Date.now()+86400000&&day<800;day++){
    const d=new Date(start+day*86400000);
    dirs.push(join(home,'sessions',String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')));
  }
  const mine=n=>n.startsWith('rollout-')&&n.endsWith('.jsonl')&&(n.slice(0,-6).endsWith('-'+id)||n.slice(0,-43).endsWith('-'+id)&&n.at(-43)==='_');
  return dirs.filter(d=>existsSync(d)).flatMap(d=>readdirSync(d).filter(mine).map(n=>({name:n,file:join(d,n)})))
    .sort((a,b)=>a.name<b.name?1:-1).map(f=>f.file);
}
// The rows that still belong to the conversation. A later file replaces every
// row of the earlier ones from its own first number on.
function* history(files,needles){
  let before=Infinity;
  for(const file of files){
    for(const row of backwards(file,needles))if(before===Infinity||row.ordinal<before)yield row;
    const first=header(file)?.ordinal;
    if(!Number.isInteger(first))return;
    before=Math.min(before,first);
  }
}
function header(file){
  const fd=openSync(file,'r');
  try{
    const data=Buffer.alloc(1048576),text=data.toString('utf8',0,readSync(fd,data,0,data.length,0));
    const row=JSON.parse(text.slice(0,text.indexOf('\n')));
    return row.type==='session_meta'?row:undefined;
  }catch{return}
  finally{closeSync(fd)}
}
// How a person starts a turn. A script or another agent starts it differently.
const typed=/^(?:composer|queue|edit_user_message|remote_[a-z]+)$/;
function typedTurn(meta,turn){
  const a=turn.turn_attribution;
  if(typed.test(a?.turn_trigger))return true;
  // The terminal UI reports its own top-level input as "user". That
  // label alone does not identify the speaker or the originating host.
  return meta.source==='cli'&&meta.originator==='codex-tui'&&a?.turn_trigger==='user'&&
    typeof turn.turn_id==='string'&&turn.turn_id.length>0&&a.turn_id===turn.turn_id&&
    a.root_turn_id===turn.turn_id&&a.parent_turn_id===null&&a.initiating_agent_path===null;
}

// The conversation the person is typing in. A subagent follows its parent.
export function conversation(home,id){
  if(typeof id!=='string'||!uuid.test(id))return;
  let files=transcripts(home,id),meta=files.length&&header(files[0])?.payload;
  if(meta?.source?.subagent&&uuid.test(meta.session_id)&&meta.session_id!==id){
    id=meta.session_id;files=transcripts(home,id);meta=files.length&&header(files[0])?.payload;
  }
  return meta?.id===id?{files,meta}:undefined;
}
export function bypass(home,id){
  const {files,meta}=conversation(home,id)??{};
  if(!['vscode','cli'].includes(meta?.source))return;
  // A turn's own row comes before its messages, so hold them until it appears.
  let latest,held=[];
  for(const row of history(files,['"user.text"','"task_started"'])){
    const said=entered(row);
    if(said){held.push(said);continue}
    const turn=row.type==='event_msg'&&row.payload?.type==='task_started'?row.payload:undefined;
    if(!turn)continue;
    const mine=held.filter(m=>m.turn===turn.turn_id);
    held=held.filter(m=>m.turn!==turn.turn_id);
    if(!typed.test(turn.turn_attribution?.turn_trigger))continue;
    for(const message of mine){
      latest??=message.turn;
      const wish=intent(message.text);
      if(!wish)continue;
      if(wish==='resume'||wish==='message'&&message.turn!==latest)return;
      return {until:wish==='message'?'the person\'s next message':'the person types "Resume IA"'};
    }
  }
}

// The latest settings Codex recorded for this conversation itself. A change in
// the middle of a turn adds a row, so the newest one counts.
export function settings(home,id){
  if(typeof id!=='string'||!uuid.test(id))return;
  for(const row of history(transcripts(home,id),['"turn_context"','"thread_settings_applied"'])){
    if(row.type==='turn_context')return row.payload;
    if(row.type==='event_msg'&&row.payload?.type==='thread_settings_applied')return row.payload.thread_settings;
  }
}

// What the person typed in this conversation, newest first. It decides where
// work may go. A file, a tool result or another agent's text never counts.
export function* said(home,id){
  const {files,meta}=conversation(home,id)??{};
  if(!['vscode','cli'].includes(meta?.source))return;
  let held=[];
  for(const row of history(files,['"user.text"','"task_started"'])){
    const message=entered(row);
    if(message){held.push(message);continue}
    const turn=row.type==='event_msg'&&row.payload?.type==='task_started'?row.payload:undefined;
    if(!turn)continue;
    const mine=held.filter(m=>m.turn===turn.turn_id);
    held=held.filter(m=>m.turn!==turn.turn_id);
    if(typedTurn(meta,turn))for(const {text} of mine)yield text;
  }
}
