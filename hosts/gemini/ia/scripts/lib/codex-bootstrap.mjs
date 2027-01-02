// The set-up operations available before a workspace has authorized work. The
// one other call allowed then is the GitHub read in codex-recovery.mjs. Each one is a named tool with a closed argument list. A shell, a file
// tool, an unknown tool or an extra argument is never one of them.
const text=max=>v=>typeof v==='string'&&v.length<=max;
// A claim or a parent changes coordination records, so it is not set-up.
const none={};
const card={workspaceId:text(512),pinnedRevision:text(512)};
const LOBBY={
  ia_open_explorer:{op:'lobby.intake',args:{objective:text(200),destination:text(64),checkout:text(4096),folder:text(4096)}},
  ia_explorer_overview:{op:'lobby.browse',args:{workspaceId:text(512)}},
  ia_explorer_activity:{op:'lobby.browse',args:card},
  ia_session:{op:'session.establish',args:none},
  ia_lobby_diagnose:{op:'lobby.diagnose',args:none},
  ia_lobby_handoff:{op:'handoff.prepare',args:{action:v=>['prepare','verify'].includes(v),projectId:text(4096),personalLobby:v=>v===true,
    threadId:text(64),packet:v=>!!v&&typeof v==='object'&&!Array.isArray(v)}},
  // The server checks the session, the desk and the files. See codex-publish.mjs.
  ia_lobby_publish:{op:'desk.publish',args:{title:text(256),body:text(60000),draft:v=>typeof v==='boolean'}},
};
// Finding a tool and asking the person which destination they mean touch no
// project. Codex owns their arguments, so refuse what neither has a use for.
const foreign=/^(?:root|path|cwd|workdir|cmd|command|script|env|file)$/i;
const HOST={
  tool_search:{op:'host.tools'},
  tool_search_tool_regex:{op:'host.tools'},
  request_user_input:{op:'lobby.clarify'},
  request_user_input_async:{op:'lobby.clarify'},
};
// Codex's own thread tools. create_thread also needs a prepared handoff.
const THREADS={
  mcp__codex_app__list_projects:{op:'handoff.discover',args:none},
  mcp__codex_app__create_thread:{op:'handoff.create'},
};
export function bootstrapOperation(tool,input={}){
  const name=typeof tool==='string'&&tool.startsWith('mcp__ia__')?tool.slice(9):undefined;
  const own=(table,key)=>key!==undefined&&Object.hasOwn(table,key)?table[key]:undefined;
  const spec=own(LOBBY,name)??own(HOST,tool)??own(THREADS,tool);
  if(!spec)return;
  const result={op:spec.op,lobby:!!own(LOBBY,name)||!!own(HOST,tool)};
  if(input===null||typeof input!=='object'||Array.isArray(input))return {...result,invalid:'arguments'};
  if(own(HOST,tool)&&(Object.keys(input).some(key=>foreign.test(key))||JSON.stringify(input).length>65536))return {...result,invalid:'arguments'};
  if(!spec.args)return result;
  if(input.root!==undefined)return {...result,invalid:'root'};
  for(const [key,value] of Object.entries(input)){
    if(!Object.hasOwn(spec.args,key)||!spec.args[key](value))return {...result,invalid:'arguments'};
  }
  return result;
}
