import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homeKits,listKits} from './kit.mjs';
import {supportFiles} from './retained.mjs';

// The door prefers a bundled kit, then the newest version in the IA home.
// Lend a different installed version only when the workspace locks it.
// The guard still verifies the archive. Neither source is changed.
export function lockedKits(root,carried,installed=homeKits){
  const wanted=new Map();
  try{
    const lock=JSON.parse(readFileSync(join(root,'.ia','distributions.lock.json'),'utf8')).packages;
    const own=new Map(listKits(carried).map(k=>[k.id,k]));
    const kits=installed();
    for(const {id,version} of lock){
      const bundled=own.get(id);
      const preferred=bundled??kits.find(k=>k.id===id);
      if(!version||!preferred||preferred.version===version)continue;
      const match=kits.find(k=>k.id===id&&k.version===version);
      if(!match)continue;
      const folder=bundled?.folder??match.folder;
      if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(folder)||wanted.has(folder))return;
      if(!bundled&&existsSync(join(carried,folder)))continue;
      wanted.set(folder,match.dir);
    }
  }catch{return}
  if(!wanted.size)return;
  const temp=mkdtempSync(join(tmpdir(),'ia-kits-')),dir=join(temp,'config','kits');
  const remove=()=>{
    process.removeListener('exit',remove);
    try{rmSync(temp,{recursive:true,force:true})}catch{ /* a closing door may still hold it */ }
  };
  try{
    // The runtime recognizes a carrier by config/kits beside scripts. It
    // retains these exact support bytes with every kit, including home kits.
    cpSync(fileURLToPath(new URL('..',import.meta.url)),join(temp,'scripts'),{recursive:true});
    for(const {path,data} of supportFiles()){
      const file=join(temp,path);
      mkdirSync(dirname(file),{recursive:true});
      writeFileSync(file,data,{flag:'wx'});
    }
    // Omit the entire replaced folder so newer files cannot leak into an older kit.
    const replaced=new Set([...wanted.keys()].map(folder=>join(carried,folder)));
    cpSync(carried,dir,{recursive:true,filter:path=>!replaced.has(path)});
    for(const [folder,source] of wanted)cpSync(source,join(dir,folder),{recursive:true,force:false,errorOnExist:true});
  }catch{remove();return}
  // A stopped server can exit before the door does.
  process.once('exit',remove);
  return {dir,remove};
}
