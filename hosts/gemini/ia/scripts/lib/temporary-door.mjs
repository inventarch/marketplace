import {lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {digest,readSmall,SelectionError} from './workbench-source.mjs';
import {fingerprint} from './codex-policy.mjs';

export const temporaryEvidence=Symbol('verified temporary door');

// Operator-staged, short-lived copy of the SAME release. No discovery in
// checkout, PATH or OS temp. The register cannot specify an executable path.
export function temporaryDoor(home,{root,kind,version},now=Date.now()){
  if(!home||!['source','installed'].includes(kind)||!/^\d+\.\d+\.\d+$/.test(version))return;
  const dir=join(realpathSync.native(home),'ia-guard','temporary');
  const key=digest(JSON.stringify([root,kind,version]));
  const pin=join(dir,key+'.json');
  const folder=join(dir,key);
  try{
    if(!lstatSync(pin,{throwIfNoEntry:false}))return;
    const record=JSON.parse(readSmall(dir,key+'.json'));
    const {issued,expires,material}=record;
    if(record.root!==root||record.kind!==kind||record.version!==version||
      !Number.isSafeInteger(issued)||!Number.isSafeInteger(expires)||issued>now||
      expires<=now||expires-issued>8*3600000)throw Error();
    if(realpathSync.native(folder)!==folder||material!==fingerprint(folder))throw Error();
    const pkg=join(folder,'node_modules','@inventarch','mcp-door');
    const manifest=JSON.parse(readSmall(pkg,'package.json'));
    const entry=join(pkg,'dist','main.js');
    const stat=lstatSync(entry);
    if(manifest.name!=='@inventarch/mcp-door'||manifest.version!==version||
       !stat.isFile()||stat.nlink!==1||realpathSync.native(entry)!==entry)throw Error();
    return {entry,material,expires};
  }catch{
    throw new SelectionError('Temporary IA release expired or failed verification. Restore the exact reviewed release.');
  }
}
