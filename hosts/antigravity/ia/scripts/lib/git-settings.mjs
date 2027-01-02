import {spawnSync} from 'node:child_process';
import {existsSync,realpathSync,statSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {program} from './codex-program.mjs';

// Git starts programs that its settings and hooks name. Two places of those can
// lie among the files of a desk: the hooks folder that core.hooksPath names, and
// a settings file that another one includes. Neither a command nor a patch may
// change them, so both ask here. A file counts before it exists, and whatever
// the condition of its include says.
function ask(root,args,missing){
  const path=program('git',root);
  if(!path)throw Error('Git was not found');
  const run=spawnSync(path,['-c','core.fsmonitor=false',...args],{cwd:root,encoding:'utf8',timeout:15000,windowsHide:true,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
  if(run.status===0)return run.stdout;
  // "git config" ends with 1 when no setting matches.
  if(missing&&run.status===1)return '';
  throw Error('Git cannot read the settings of this checkout');
}
const file=path=>{try{return statSync(path).isFile()}catch{return false}};
const real=path=>{try{return realpathSync.native(path)}catch{return path}};
function includes(root,from,personal){
  const parts=ask(root,['config',...from?['--file',from]:['--show-scope'],'--type=path','--show-origin','-z','--get-regexp','^include(if\\..*)?\\.path$'],true).split('\0'),found=[];
  for(let i=0;i+1<parts.length;){
    const scope=from?undefined:parts[i++],origin=/^file:(.+)$/s.exec(parts[i++])?.[1],entry=parts[i++]??'';
    const path=entry.slice(entry.indexOf('\n')+1);
    if(origin&&path)found.push({path:resolve(dirname(resolve(root,origin)),path),personal:personal??['system','global'].includes(scope)});
  }
  return found;
}
// Only for a folder with its own ".git". Throws when Git cannot answer.
// "personal" marks a file that only the person's own settings name.
export function gitSettings(root){
  if(!existsSync(join(root,'.git')))return {hooks:[],included:[]};
  const hooks=resolve(root,ask(root,['rev-parse','--git-path','hooks']).replace(/\r?\n$/,''));
  const found=new Map(),open=includes(root);
  while(open.length){
    const next=open.shift(),known=found.get(next.path);
    if(known&&(next.personal||!known.personal))continue;
    if(found.size>=100)throw Error('the Git settings include too many files');
    found.set(next.path,next);
    if(file(next.path))open.push(...includes(root,next.path,next.personal));
  }
  return {hooks:[...new Set([hooks,real(hooks)])],included:[...found.values()]};
}
// The places that no command and no patch of a desk may change.
export const closedByGit=root=>{
  const {hooks,included}=gitSettings(root);
  return [...new Set([...hooks,...included.flatMap(({path})=>[path,real(path)])])];
};
