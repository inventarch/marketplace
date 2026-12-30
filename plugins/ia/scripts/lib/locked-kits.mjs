import {cpSync,existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {homeKits,listKits} from './kit.mjs';

// The door serves the newest kit in the IA home, and the guard accepts only the
// one that the workspace locks. After an update of the IA home every change
// would be refused. A carried kit goes first in the door, so when the newest is
// not the locked one, this lends the door a folder that carries the locked one.
// The guard still compares the served archive with the lock.
export function lockedKits(root,carried,installed=homeKits){
  let wanted;
  try{
    const lock=JSON.parse(readFileSync(join(root,'.ia','distributions.lock.json'),'utf8')).packages;
    const own=new Set(listKits(carried).map(k=>k.id)),seen=new Set();
    wanted=[];
    const kits=installed();
    for(const kit of kits){
      if(own.has(kit.id)||seen.has(kit.id))continue;
      seen.add(kit.id);
      const version=lock.find(p=>p.id===kit.id)?.version;
      if(!version||version===kit.version)continue;
      const match=kits.find(k=>k.id===kit.id&&k.version===version);
      if(match&&!existsSync(join(carried,match.folder)))wanted.push(match);
    }
  }catch{return}
  if(!wanted.length)return;
  const dir=mkdtempSync(join(tmpdir(),'ia-kits-'));
  const remove=()=>{try{rmSync(dir,{recursive:true,force:true})}catch{ /* a closing door may still hold it */ }};
  try{
    cpSync(carried,dir,{recursive:true});
    for(const kit of wanted)cpSync(kit.dir,join(dir,kit.folder),{recursive:true});
  }catch{remove();return}
  // A stopped server can exit before the door does.
  process.once('exit',remove);
  return {dir,remove};
}
