import {lstatSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';

// The hook sees one string and not the shell that will read it. Accept only
// text that PowerShell, cmd and a POSIX shell split into the same words, and
// only programs and options listed here. A plain read runs as it is. Everything
// else goes to the desk's sandbox (codex-sandbox.mjs). Without that, a command
// must match the desk's own list exactly, and nothing bounds what it does.
const bare=/^[\w./\\:=+-][\w./\\:=+@~-]*$/;
const quoted=/^(?:"([^"$`%!]*)"|'([^'"$`%!|&<>^]*)')$/;
function words(command){
  if(typeof command!=='string'||command.length>4096||!/^[\x20-\x7e]+$/.test(command))return;
  const text=command.trim(),list=[];
  // A quoted word ends at a space. Shells disagree about a"b"c.
  const next=/ *(?:("[^"]*"|'[^']*')|([^ "']+))(?= |$)/y;
  while(next.lastIndex<text.length){
    const found=next.exec(text);
    if(!found)return;
    if(found[2]){
      // At the end, a POSIX shell would join this word with the next one.
      if(!bare.test(found[2])||/\\(?:\\|$)/.test(found[2]))return;
      list.push({text:found[2]});
      continue;
    }
    const match=quoted.exec(found[1]),value=match?.[1]??match?.[2];
    // cmd does not know single quotes and splits them at spaces.
    if(!value||value.endsWith('\\')||match[2]?.includes(' '))return;
    list.push({text:value,quoted:true});
  }
  return list;
}

const outside=path=>isAbsolute(path)||path==='..'||path.startsWith('..'+sep);
function inside(root,cwd,text){
  // No home folder, short name or "..". After a link, ".." leaves the folder
  // that the text seems to name.
  if(!text||text.includes('~')||text.split(/[\\/]/).includes('..')||/^[\\/]{2}/.test(text)||/[*?[\]<>|]/.test(text)||/:/.test(text.replace(/^[a-z]:(?=[\\/])/i,'')))return false;
  const target=resolve(cwd,text.replaceAll('\\',sep));
  const name=relative(root,target);
  if(outside(name)||name.split(sep).some(part=>/^\.git$|[. ]$/i.test(part)))return false;
  // Follow links in the part that exists.
  let real=target;
  try{
    while(!lstatSync(real,{throwIfNoEntry:false})&&dirname(real)!==real)real=dirname(real);
    return !outside(relative(root,realpathSync.native(real)));
  }catch{return false}
}

const number=/^\d{1,6}$/,any=/^[^-]/;
const flags=text=>new Set(text.split(' '));
const diff='--stat --name-only --name-status --cached --staged --check --numstat --shortstat --summary --no-color --no-ext-diff --no-textconv --word-diff -w -b -M -p --patch';
const history=diff+' --oneline --graph --all --decorate --first-parent --merges --no-merges --follow --reverse --pretty=fuller --pretty=short --pretty=oneline';
const numbered=/^(?:-\d{1,5}|-U\d{1,4}|--unified=\d{1,4}|--max-count=\d{1,5})$/;
const git={
  status:{flags:flags('-s -b -sb -bs --short --branch --porcelain --porcelain=v1 --porcelain=v2 --ignored --untracked-files=all --untracked-files=no --untracked-files=normal')},
  diff:{flags:flags(diff),also:numbered},
  log:{flags:flags(history),also:numbered,values:{'-n':number}},
  show:{flags:flags(history),also:numbered},
  blame:{flags:flags('-w -s -e'),values:{'-L':/^\d+,\+?\d+$/}},
  'ls-files':{flags:flags('--others --exclude-standard --cached --modified --stage --deleted -o -c -m -s -d')},
  'rev-parse':{flags:flags('--show-toplevel --abbrev-ref --short --verify --show-prefix --git-dir --git-common-dir')},
  'merge-base':{flags:flags('--is-ancestor --all')},
  grep:{flags:flags('-n -i -l -w -E -F -c --cached'),values:{'-e':any},pattern:'-e'},
  branch:{flags:flags('--show-current --list -a -r -v -vv'),none:true},
};
// HEAD~2 or main~1...HEAD. The only text that may hold a tilde.
const ancestor=/^\w[\w./-]*~\d{1,5}(?:\.{2,3}\w[\w./-]*(?:~\d{1,5})?)?$/;
const exact=new Set(['git remote -v','git worktree list']);
const paths={path:true};
const cmdlet=(text,values={})=>({...paths,flags:flags(text),values:{'-path':'path','-literalpath':'path',...values},lower:true});
const programs={
  rg:{...paths,flags:flags('-n -i -l -c -w -F -S -s -v -o -U --files --hidden --line-number --ignore-case --files-with-matches --count --word-regexp --fixed-strings --smart-case --no-heading --heading --multiline --only-matching --json --no-config'),
    values:{'-g':any,'--glob':any,'-t':any,'--type':any,'-T':any,'-A':number,'-B':number,'-C':number,'-m':number,'--max-count':number,'--max-depth':number,'-e':any},pattern:'-e',unless:'--files'},
  'get-content':{...cmdlet('-raw',{'-totalcount':number,'-first':number,'-last':number,'-head':number,'-tail':number,'-encoding':/^utf-?8$/i}),some:true},
  'get-childitem':cmdlet('-name -recurse -file -directory -force',{'-depth':number,'-filter':/^[\w.*-]+$/}),
  'test-path':{...cmdlet(''),some:true},
  'select-string':{...cmdlet('-simplematch -casesensitive -list',{'-pattern':any,'-context':number}),some:true},
  'get-location':{flags:flags(''),none:true,lower:true},
  pwd:{flags:flags(''),none:true},
  cat:{...paths,flags:flags('-n'),some:true},
  ls:{...paths,flags:flags(''),also:/^-[1AaFhlRrSt]+$/},
  grep:{...paths,flags:flags(''),also:/^-[rnilwEFcHo]+$/,values:{'-e':any},pattern:'-e'},
  head:{...paths,flags:flags(''),also:/^-\d{1,6}$/,values:{'-n':number},some:true},
  tail:{...paths,flags:flags(''),also:/^-\d{1,6}$/,values:{'-n':number},some:true},
  wc:{...paths,flags:flags('-l -c -w'),some:true},
  sed:{...paths,flags:flags(''),values:{'-n':/^\d{1,6}(?:,\d{1,6})?p$/},some:true,needs:'-n'},
};

function reads(list,root,cwd){
  let [name,...rest]=list,spec;
  if(name.quoted)return false;
  if(name.text==='git'){
    if(exact.has(list.map(w=>w.text).join(' ')))return true;
    for(;;){
      if(rest[0]?.text==='--no-pager')rest=rest.slice(1);
      else if(rest[0]?.text==='-C'&&rest[1]){
        // Another folder can hold another repository, with its own settings.
        try{if(realpathSync.native(resolve(cwd,rest[1].text))!==root)return false}catch{return false}
        cwd=root;
        rest=rest.slice(2);
      }else break;
    }
    const verb=rest.shift();
    if(!verb||verb.quoted||!Object.hasOwn(git,verb.text))return false;
    spec=git[verb.text];
  }else{
    const key=/^[A-Z][a-z]+-[A-Z]/i.test(name.text)?name.text.toLowerCase():name.text;
    if(!Object.hasOwn(programs,key))return false;
    spec=programs[key];
  }
  const operands=[],seen=new Set();
  let ended=false;
  for(let i=0;i<rest.length;i++){
    const {text}=rest[i];
    if(ended||!text.startsWith('-')){operands.push(text);continue}
    if(text==='--'&&!spec.lower){ended=true;continue}
    const option=spec.lower?text.toLowerCase():text;
    const value=spec.values&&Object.hasOwn(spec.values,option)?spec.values[option]:undefined;
    if(value){
      const next=rest[++i]?.text;
      if(next===undefined||(value==='path'?!inside(root,cwd,next):!value.test(next)))return false;
      if(value==='path')seen.add('path');
    }else if(!spec.flags.has(option)&&!spec.also?.test(option))return false;
    seen.add(option);
  }
  if(spec.none)return !operands.length;
  if(spec.needs&&!seen.has(spec.needs))return false;
  if(spec.pattern&&!seen.has(spec.pattern)&&!seen.has(spec.unless)&&operands.shift()===undefined)return false;
  if(spec.some&&!operands.length&&!seen.has('path'))return false;
  // Git also takes revisions. A path outside turns "diff" into a plain file read.
  return operands.every(text=>!spec.path&&ancestor.test(text)&&!text.split('/').includes('..')||
    inside(root,cwd,spec.path?text:text.replace(/^[^:\\/]{2,}:(?=.)/,'')));
}

const simple=/^[\w./:=+@-]+(?: [\w./:=+@-]+)*$/;
export const declarable=command=>typeof command==='string'&&command.length<=256&&simple.test(command)&&!command.startsWith('@');
// Git starts programs that the settings of a repository name, also for a read.
export const gitRead=command=>/^\s*git(?:\s|$)/.test(command);
// 'read' for a verified read, 'declared' for the workspace's own exact command.
// Both start at the root. A subfolder can hold a planted program or Git folder.
export function commandKind(command,root,cwd,declared=[]){
  if(typeof command!=='string'||typeof cwd!=='string')return;
  if(relative(root,cwd))return;
  if(declared.includes(command)&&declarable(command))return 'declared';
  const list=words(command);
  if(!list?.length)return;
  // A POSIX shell drops a bare backslash and Windows reads a separator. Both
  // readings must be a permitted command.
  const posix=list.map(word=>word.quoted?word:{text:word.text.replaceAll('\\','')});
  return [list,posix].every(words=>words.every(word=>word.text)&&reads(words,root,cwd))?'read':undefined;
}
