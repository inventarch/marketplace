import {readSmall} from './workbench-source.mjs';

// Recovery grants no general tool class. No shell, git subprocess, network
// lookup, or project code is involved in identifying the local origin.
function origin(root){
  const config=readSmall(root,'.git/config');
  if(!config)return;
  let remote=false,seen=false,repo;
  for(const raw of config.split(/\r?\n/)){
    const line=raw.trim();
    if(!line||/^[;#]/.test(line))continue;
    if(line.endsWith('\\')||/^\[(?:include|url)/i.test(line))return;
    if(line.startsWith('[')){
      remote=/^\[remote\s+"origin"\]$/i.test(line);
      if(remote&&seen)return;
      if(remote)seen=true;
      continue;
    }
    if(!remote||!/^url\b/i.test(line))continue;
    const match=/^url\s*=\s*(?:https:\/\/github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?$/i.exec(line);
    if(repo||!match)return;
    repo=match[1].toLowerCase();
  }
  return repo;
}

const prefix='mcp__codex_apps__github_';
const prReads=new Set(['get_pr_info','get_pr_diff','fetch_pr','fetch_pr_comments',
  'fetch_pr_patch','list_pr_changed_filenames','list_pull_request_reviews','list_pull_request_review_threads']);
export function prRead({tool_name:tool,tool_input:args},root){
  if(!tool.startsWith(prefix)||!args||typeof args!=='object'||Array.isArray(args))return false;
  const name=tool.slice(prefix.length);
  if(!prReads.has(name)&&name!=='search_prs')return false;
  const repo=origin(root);
  const key=name==='get_pr_info'||name==='search_prs'?'repository_full_name':'repo_full_name';
  if(!repo||typeof args[key]!=='string'||args[key].toLowerCase()!==repo)return false;
  const only=(...fields)=>Object.keys(args).every(k=>k===key||fields.includes(k));
  if(name==='search_prs'){
    // No free-form qualifiers that could widen the repository scope.
    return only('query','topn','sort','state','order')&&
      typeof args.query==='string'&&['is:pr','repo:'+repo+' is:pr'].includes(args.query.toLowerCase())&&
      (args.topn===undefined||Number.isInteger(args.topn)&&args.topn>0&&args.topn<=100)&&
      [undefined,'updated','created','comments'].includes(args.sort)&&
      [undefined,'all','closed','open'].includes(args.state)&&[undefined,'asc','desc'].includes(args.order);
  }
  return Number.isSafeInteger(args.pr_number)&&args.pr_number>0&&
    (only('pr_number')||name==='get_pr_diff'&&only('pr_number','format')&&['patch','diff'].includes(args.format));
}

export function recoveryRead(event,selection,record){
  if(!prRead(event,selection.root))return false;
  const policy=record?.policy;
  // A mandate that leaves out Observation refuses this read too.
  if(!policy||policy.status==='unresolved'&&policy.cause!=='observation')return true;
  return policy.status==='scoped'&&policy.moves.includes('Observation')&&policy.effects.includes('read')&&
    (!policy.stage||['accept','start'].includes(policy.stage.status)&&policy.stage.actor===policy.owner);
}
