import {execFile,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {owned} from './desk-files.mjs';
import {deskBranches,gitFolder,gitText,headBranch,notePublished,published,startedOn} from './desk-git.mjs';
import {program} from './codex-program.mjs';
import {LobbyError} from './lobby-contract.mjs';

// The one way for a desk to push. It runs in the server, so the sign-in never
// reaches a shell. The caller gives words for the pull request and nothing
// else: the repository, the branch and the commit come from the checkout.
const run=promisify(execFile);
const refuse=message=>{throw new LobbyError('IA-LOBBY-PUBLISH',message)};
const quiet=['-c','core.fsmonitor=false','-c','core.quotePath=false','--no-replace-objects'];
const settings={encoding:'utf8',windowsHide:true,maxBuffer:1<<26,timeout:60000};

// Files outside the desk in the commits after "from". A merge counts only what
// the merge itself changed. Rename detection would hide the old name.
export function strays(root,from,to,covers){
  const git=(...args)=>{
    const done=spawnSync(program('git',root),[...quiet,...args],{...settings,cwd:root});
    if(done.status)throw Error('Git cannot read the commits');
    return done.stdout;
  };
  const list=git('rev-list','--max-count=2001',to,...from?['^'+from]:[]).split('\n').filter(Boolean);
  if(list.length>2000)throw Error('Too many commits');
  const found=new Set();
  const note=text=>{
    // ":old new hash hash status" and then the name, each ending in a zero.
    const parts=text.split('\0');
    for(let i=0;i<parts.length;i++){
      const head=/^:+([\d ]+) [0-9a-f. ]+ [A-Z]+$/.exec(parts[i]);
      if(!head)continue;
      const name=parts[++i];
      // 160000 is another repository inside this one.
      if(!owned(name,covers)||/\b160000\b/.test(head[1]))found.add(name);
    }
  };
  for(const commit of list)note(git('diff-tree','-r','-c','-z','--root','--raw','--no-commit-id','--no-renames','--no-ext-diff',commit));
  if(from&&list.length)note(git('diff-tree','-r','-z','--raw','--no-renames','--no-ext-diff',git('merge-base',from,to).trim(),to));
  return [...found].sort();
}

export function origin(root){
  const {common}=gitFolder(root);
  let remote=false,url;
  for(const raw of gitText(join(common,'config')).split(/\r?\n/)){
    const line=raw.trim();
    if(line.startsWith('['))remote=/^\[remote\s+"origin"\]$/i.test(line);
    else if(remote&&/^url\s*=/i.test(line)){if(url)return;url=line.replace(/^url\s*=\s*/i,'')}
  }
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(url??'')?.[1];
}
// Programs can repeat an address with a sign-in in their messages.
const clean=text=>String(text??'').replace(/:\/\/[^/\s@]+@/g,'://').replace(/\b(?:gh[a-z]_\w+|github_pat_\w+)/g,'[hidden]').replace(/[^\x20-\x7e]+/g,' ').trim().slice(-300);

// GitHub, through the person's own sign-in in the GitHub CLI.
function github(root){
  const gh=program('gh',root);
  if(!gh)refuse('This needs the GitHub CLI on this computer, signed in.');
  return {address:repo=>'https://github.com/'+repo+'.git',helper:'!"'+gh.replaceAll('\\','/')+'" auth git-credential',async api(path,data){
    const work=run(gh,['api',path,'--hostname','github.com',...data?['--method',data.method,'--input','-']:[]],{...settings,cwd:root});
    work.child.stdin.end(data?JSON.stringify(data.fields):'');
    return JSON.parse((await work).stdout);
  }};
}
export async function publish(work){
  const empty=mkdtempSync(join(tmpdir(),'ia-publish-'));
  try{return await send({...work,empty})}finally{rmSync(empty,{recursive:true,force:true})}
}
async function send({home,thread,root,covers,title,body,draft=false,hub=github(root),empty}){
  const git=program('git',root);
  if(!git)refuse('This needs Git on this computer.');
  let at;
  try{at=gitFolder(root)}catch(error){refuse('Nothing was pushed: '+error.message+'.')}
  const {common,tree}=at,repo=origin(root);
  if(!repo)refuse('The origin of this checkout is not one plain GitHub address.');
  const branch=headBranch(tree??common);
  if(!branch)refuse('This checkout is on no branch. Make one with git switch -c.');
  const call=async(file,args,what,{optional,...options}={})=>{
    try{return (await run(file,args,{...settings,cwd:root,...options})).stdout}
    // "git config" ends with 1 when no setting matches.
    catch(error){if(optional&&error.code===1)return '';refuse(what+' '+clean(error.stderr||error.message))}
  };
  // No hook of this checkout takes part, also not in an update-ref.
  const still=[...quiet,'-c','core.hooksPath='+empty];
  const local=(...args)=>call(git,[...still,...args],'Git cannot read this branch.');
  const api=async(...args)=>{try{return await hub.api(...args)}catch(error){refuse('GitHub refused: '+clean(error.stderr||error.message))}};
  const {default_branch:base}=await api('repos/'+repo);
  if(typeof base!=='string'||branch===base)refuse('This checkout is on '+branch+', which others build on. Make a branch first.');
  if(!deskBranches(home,thread,root)(branch))refuse('The branch '+branch+' is not this conversation\'s: it did not start on it, and none of its commands made it.');
  await local('check-ref-format','--branch',branch);
  const head=(await local('rev-parse','--verify','refs/heads/'+branch+'^{commit}')).trim();
  // A command can write loose objects. Their names must still fit their bytes.
  await call(git,[...still,'fsck','--no-full','--no-dangling','--no-reflogs','--no-progress',head],'The commits do not verify.');

  const address=hub.address(repo);
  // A setting can send an address elsewhere. Git follows the longest match, so
  // the whole address stands for itself. Only a second one that is as long wins.
  const rules=await call(git,['config','-z','--get-regexp','^url\\..*\\.(push)?insteadof$'],'',{optional:true});
  if(rules.split('\0').some(rule=>rule.slice(rule.indexOf('\n')+1)===address))refuse('A Git setting here sends '+address+' to another address. Nothing was pushed.');
  // No hook and no other sign-in takes part.
  const remote=['-c','url.'+address+'.insteadOf='+address,'-c','url.'+address+'.pushInsteadOf='+address,'-c','credential.helper=','-c','credential.helper='+hub.helper];
  const net=(what,...args)=>call(git,[...still,...remote,...args],what,{timeout:180000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  const there=new Map((await net('GitHub cannot be reached.','ls-remote','--heads',address,'refs/heads/'+branch,'refs/heads/'+base)).split('\n').filter(Boolean).map(line=>line.split('\t').reverse()));
  const known=there.get('refs/heads/'+branch),main=there.get('refs/heads/'+base);
  if(known&&!startedOn(home,thread,root,branch)&&!published(home,thread,root,branch))refuse('GitHub already has a branch '+branch+' that this conversation did not make. Use another name.');
  // Compare with what this checkout knows of the main branch. An old copy
  // only makes the list of commits longer.
  const from=(await local('for-each-ref','--format=%(objectname)','refs/remotes/origin/'+base)).trim();
  if(!from)refuse('This checkout has no copy of the main branch '+base+'. The person fetches it once.');
  // GitHub confirms that copy, so a changed one cannot hide a commit.
  if(from!==main&&!['ahead','identical'].includes((await api('repos/'+repo+'/compare/'+from+'...'+encodeURIComponent(base))).status))refuse('The copy of '+base+' here is not part of '+base+' on GitHub. The person fetches it again.');
  const outside=strays(root,from,head,covers);
  if(outside.length)refuse('These files are outside the desk: '+outside.slice(0,20).join(', ')+(outside.length>20?' and '+(outside.length-20)+' more':'')+'.');
  if(head===main||!(await local('rev-list','--max-count=1',head,'^'+from)).trim())refuse('This branch has no commit of its own.');
  if(known!==head)await net('The push was refused.','push','--no-verify','--no-follow-tags','--no-signed','--recurse-submodules=no','--porcelain',address,head+':refs/heads/'+branch);
  notePublished(home,thread,root,branch);
  await local('update-ref','refs/remotes/origin/'+branch,head);
  const owner=repo.split('/')[0],fields={title,...body===undefined?{}:{body}};
  const [open]=await api('repos/'+repo+'/pulls?state=open&head='+encodeURIComponent(owner+':'+branch));
  const pull=open?published(home,thread,root,'#'+open.number)&&Object.entries(fields).some(([key,value])=>open[key]!==value)?await api('repos/'+repo+'/pulls/'+open.number,{method:'PATCH',fields}):open:
    await api('repos/'+repo+'/pulls',{method:'POST',fields:{...fields,draft,head:branch,base}});
  if(!open)notePublished(home,thread,root,'#'+pull.number);
  return {repository:repo,branch,base,commit:head,pushed:known!==head,pullRequest:pull.html_url,created:!open};
}
