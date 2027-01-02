import {lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

// Which files belong to a desk. Names are relative to the repository and use
// "/". Patches, shell commands and publishing all ask here, so they cannot
// disagree. A mandate's covers are groups, and a file needs an entry in each.
const guides=/^(?:(?:AGENTS|CLAUDE)(?:\..*)?\.md|CODEOWNERS)$/i;
const folders=/^\.(?:claude|agents)$/i;
// These start another repository or workspace, or grant a desk its commands.
const starts=(part,i,parts)=>/^\.(?:git|codex)$/i.test(part)||i>0&&/^\.ia$/i.test(part)||
  i===parts.length-1&&/^\.ia$/i.test(parts[0])&&/^desks\.json$/i.test(part);

export function reserved(name){
  const parts=name.split('/');
  if(parts.some(starts))return 'closed';
  if(guides.test(parts.at(-1))||parts.some(part=>folders.test(part)))return 'exact';
}
export function owned(name,groups){
  const kind=reserved(name);
  // A short name such as GIT~1 can hide any of the names above.
  if(!groups.length||kind==='closed'||/(?:^|\/)[^/]*~\d/.test(name))return false;
  if(kind==='exact')return groups.every(group=>group.includes(name));
  return groups.every(group=>group.some(entry=>entry.endsWith('/')?name.startsWith(entry):name===entry));
}

const plain=entry=>typeof entry==='string'&&!/[\\:*?"<>|\x00-\x1f~]/.test(entry)&&
  entry.replace(/\/$/,'').split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[. ]$/.test(part));
// The entries that every group agrees on. A folder ends in "/".
export function shared(groups){
  let list=groups[0]??[];
  for(const group of groups.slice(1))
    list=list.flatMap(a=>group.flatMap(b=>a===b||b.endsWith('/')&&a.startsWith(b)?[a]:a.endsWith('/')&&b.startsWith(a)?[b]:[]));
  return [...new Set(list)].filter(entry=>plain(entry)&&(entry.endsWith('/')?reserved(entry+'x')!=='closed':owned(entry,groups)));
}

// Folders that builds and tests write and Git ignores.
export const outputs=new Set(['.nx','.turbo','.cache','.next','.vite','.parcel-cache','.svelte-kit','.output','dist','build','out','coverage','target',
  '__pycache__','.pytest_cache','.mypy_cache','.ruff_cache']);
// kept() passes over the folders of builds, so that a large one costs little.
// A new repository can hide there. This looks for nothing else, in the folders
// that a command may write.
export function hidden(root,places,limit=500000){
  const found=new Set(),open=[...places];
  let seen=0;
  while(open.length){
    const name=open.pop();
    let list;
    try{list=readdirSync(join(root,name),{withFileTypes:true})}catch{continue}
    for(const item of list){
      if(++seen>limit)throw Error('too many files');
      const path=name+(name&&!name.endsWith('/')?'/':'')+item.name;
      if(/^\.git$/i.test(item.name))found.add(path);
      else if(item.isDirectory()&&item.name!=='node_modules')open.push(path);
    }
  }
  return [...found];
}
// What must stay as it is inside the desk's own folders: reserved names, and
// files that share their bytes with a file elsewhere.
export function kept(root,entries,groups,limit=100000){
  const found=[];
  let seen=0;
  function walk(name){
    for(const item of readdirSync(join(root,name),{withFileTypes:true})){
      if(++seen>limit)throw Error('too many files');
      const path=name+item.name,kind=reserved(path);
      if(kind&&!owned(path,groups)){found.push(path);continue}
      if(item.isDirectory()){
        if(item.name==='node_modules')found.push(path);
        else if(!outputs.has(item.name))walk(path+'/');
      }else if(item.isFile()&&lstatSync(join(root,path)).nlink>1)found.push(path);
    }
  }
  for(const entry of entries){
    const info=lstatSync(join(root,entry),{throwIfNoEntry:false});
    if(entry.endsWith('/')){if(info?.isDirectory())walk(entry)}
    else if(info?.isFile()&&info.nlink>1)found.push(entry);
  }
  return found;
}
