import {lstatSync,readdirSync,realpathSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter,dirname,isAbsolute,join,relative,sep} from 'node:path';

// Find programs by path. A shell would also look in the current folder, which
// a desk can write.
export const windows=process.platform==='win32';
export const within=(folder,path)=>{const way=relative(folder,path);return !isAbsolute(way)&&way!=='..'&&!way.startsWith('..'+sep)};
export const real=path=>{try{return realpathSync.native(path)}catch{return}};
const file=path=>{try{return statSync(path).isFile()}catch{return false}};
// The person's program folders, without any inside the repository.
export function programFolders(root,env=process.env){
  const value=env[Object.keys(env).find(key=>key.toUpperCase()==='PATH')]??'';
  const list=value.split(delimiter).map(part=>part.replace(/^"|"$/g,'')).filter(isAbsolute).map(real)
    .filter(path=>path&&!within(root,path));
  return [...new Set(list)];
}
export function program(name,root,env=process.env){
  const names=windows?[name+'.exe']:[name];
  for(const folder of programFolders(root,env))for(const one of names)if(file(join(folder,one)))return real(join(folder,one));
}

const list=folder=>{try{return readdirSync(folder)}catch{return []}};
// An npm installation starts a script, and keeps the program in a package.
function packaged(folder){
  for(const scope of [join(folder,'node_modules','@openai'),dirname(folder)])
    for(const name of list(scope).filter(name=>name.startsWith('codex-')))
      for(const triple of list(join(scope,name,'vendor'))){
        const path=join(scope,name,'vendor',triple,'bin',windows?'codex.exe':'codex');
        if(file(path))return real(path);
      }
}
export function codexProgram(root,env=process.env,user=homedir()){
  for(const folder of programFolders(root,env)){
    const direct=join(folder,windows?'codex.exe':'codex'),target=file(direct)&&real(direct);
    const found=target&&!/\.[cm]?js$/.test(target)?target:packaged(target?dirname(dirname(target)):join(folder,'node_modules','@openai','codex'));
    if(found&&!within(root,found))return found;
  }
  // The desktop app keeps its own copy. The newest one is in use.
  const local=windows?join(env.LOCALAPPDATA??join(user,'AppData','Local'),'OpenAI','Codex','bin'):'';
  const places=windows?list(local).map(name=>join(local,name,'codex.exe')):['/Applications/Codex.app/Contents/Resources/codex'];
  return places.filter(file).sort((a,b)=>lstatSync(b).mtimeMs-lstatSync(a).mtimeMs).map(real)[0];
}
