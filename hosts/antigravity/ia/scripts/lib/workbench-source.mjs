import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const workWords = ['plan', 'milestone', 'task', 'decision'];
export const isWork = row => workWords.includes(row.word);
const maxBytes = 64 * 1024;

// Never follow a workspace link or open a device. Bound the read even if the file grows.
export function readSmall(root, name) {
  const path = join(root, name);
  let fd;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes || realpathSync.native(path) !== path) return;
    fd = openSync(path, 'r');
    const file = fstatSync(fd);
    if (!file.isFile() || file.nlink !== 1 || file.dev !== before.dev || file.ino !== before.ino || file.size > maxBytes) return;
    const data = Buffer.alloc(file.size);
    if (readSync(fd, data, 0, data.length, 0) !== data.length || data.includes(0)) return;
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch { return; }
  finally { if (fd !== undefined) closeSync(fd); }
}

function stat(path) {
  try { return lstatSync(path); } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

// Ascend through the explicitly trusted boundary only. Broken inner metadata is a stop.
export function boundary(cwd, trusted) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const ia = join(dir, '.ia');
    const meta = stat(ia);
    if (meta) {
      if (!meta.isDirectory() || meta.isSymbolicLink() || !stat(join(ia,'src'))?.isDirectory()) throw Error('repair');
      const lock = JSON.parse(readSmall(ia, 'distributions.lock.json') ?? 'null');
      const language = lock?.packages?.find(p => p.id === 'inventarch/language');
      const build=JSON.parse(readFileSync(new URL('../../config/workbench/build.json',import.meta.url),'utf8'));
      if (!language || !build.bases.some(base=>['id','version','archive','manifest'].every(key=>base[key]===language[key]))) throw Error('incompatible installation');
      const project=readSmall(dir,'package.json');
      if (project!==undefined) {
        const manifest=JSON.parse(project);
        const pin=manifest.devDependencies?.['@inventarch/cli']??manifest.dependencies?.['@inventarch/cli'];
        if (pin && pin!==build.door) throw Error('use the project-selected toolchain');
      }
      return { root:dir, native:true };
    }
    if (dir === trusted || stat(join(dir,'.git')) || dirname(dir) === dir) return {root:dir,native:false};
  }
}

const permitted = /^(?:readme|todo|tasks|checklist|roadmap|plan|milestones|decisions|contributing|agents)\.md$|^package\.json$/i;
function documents(root) {
  const names = readdirSync(root).filter(n => permitted.test(n)).sort().slice(0,16);
  if (!names.length) return [];
  const ignored = new Set();
  if (stat(join(root,'.git'))) {
    const check = spawnSync('git',['-c','core.fsmonitor=false','check-ignore','--stdin','-z'],{
      cwd:root, input:names.join('\0')+'\0',encoding:'utf8',timeout:3000,windowsHide:true,
    });
    if (check.status !== 0 && check.status !== 1) throw Error('Cannot verify ignored sources');
    for (const name of check.stdout.split('\0')) ignored.add(name);
  } else if (stat(join(root,'.gitignore'))) {
    // Without a repository Git cannot evaluate ignore policy reliably.
    return [];
  }
  return names.filter(n => !ignored.has(n)).flatMap(name => {
    const content = readSmall(root,name);
    return content === undefined ? [] : [{ name, content }];
  });
}

function excerpt(text) {
  const value = text.trim().replace(/\s+/g,' ').slice(0,240);
  return /(?:password|secret|token|api[_-]?key|authorization|private key)\b|https?:\/\/\S+@/i.test(value) ? '' : value;
}

export function preview(root) {
  const files = documents(root);
  const items = [], edges = [];
  const link = (from, predicate, to) => edges.push({ from, predicate, to, origin:'observed' });
  let title, packageName, truncated=false;
  for (const {name,content} of files) {
    const lines=content.split(/\r?\n/);
    const heading = lines.findIndex(line => /^#\s+\S/.test(line));
    const label = heading < 0 ? '' : excerpt(lines[heading].replace(/^#\s+/, ''));
    if (/^readme\.md$/i.test(name)) title=label;
    if (name==='package.json') {
      try {
        const manifest=JSON.parse(content);
        if (typeof manifest.name==='string') packageName=excerpt(manifest.name);
        items.push({id:name,title:packageName||name,word:'manifest',locator:name});
      } catch { /* A malformed package manifest supplies no claims. */ }
      continue;
    }
    const lineNumber=heading<0?1:heading+1;
    items.push({id:name,title:label||name,word:'document',locator:name+':'+lineNumber,summary:excerpt(lines[lineNumber-1]??'')});
    let fenced=false;
    for (const [index,line] of lines.entries()) {
      if (/^\s*(?:~~~|```)/.test(line)) { fenced=!fenced; continue; }
      if (fenced || line.length>1024) continue;
      if (edges.length<300) for (const match of line.matchAll(/\]\((?:\.\/)?([\w.-]+)\)/g)) {
        if (files.some(f=>f.name===match[1])) link(name,'links to',match[1]);
      }
      const task=/^\s*[-*+] \[([ xX])\]\s+(.+)$/.exec(line);
      if (!task) continue;
      if (items.length>=140) {truncated=true;continue;}
      const summary=excerpt(task[2]);
      if (!summary) continue;
      const dep=/^(.+?)\s+\(requires:\s*(.+)\)$/i.exec(summary);
      const id=name+':'+(index+1);
      items.push({id,title:dep?.[1]??summary,word:'task',locator:id,summary:excerpt(line),
        status:task[1]===' '?'Open':'Done',requires:dep?.[2]});
      link(name,'lists',id);
    }
  }
  for (const item of items) {
    if (!item.requires) continue;
    const matches=items.filter(r=>r.word==='task' && r!==item && r.title===item.requires);
    delete item.requires;
    if (matches.length!==1) {
      if (item.status!=='Done') item.status='Status unknown';
      continue;
    }
    link(item.id,'requires',matches[0].id);
    if (item.status!=='Done' && matches[0].status==='Open') item.status='Waiting';
  }
  const ids=new Set(items.map(i=>i.id));
  return {title:title||packageName||basename(root)||'Project',revision:digest(JSON.stringify(files)),items,
    edges:edges.filter(e=>ids.has(e.to)),truncated};
}

export async function admitted(call) {
  const scope=await call('ia_scope',{});
  const {records,revision}=await call('ia_records',{within:scope.token});
  if (revision!==scope.revision) throw Error('stale');
  const field=(r,key)=>r.sections.flatMap(s=>s.fields??[]).find(f=>f.key===key)?.value?.text;
  const rows=records.filter(r=>r.source?.path?.replaceAll('\\','/').startsWith('.ia/src/'));
  const owners=rows.filter(r=>r.discriminator==='workspace');
  const owner=owners.length===1?owners[0]:owners.find(r=>r.source.path.replaceAll('\\','/')==='.ia/src/workspace.ia');
  if (!owner) throw Error('missing or ambiguous owner');
  const items=rows.map(r=>({
    id:r.identity,word:r.discriminator,title:(field(r,'title')||r.displayName||r.name).slice(0,512),
    locator:r.identity,summary:field(r,'says')?.slice(0,2048),status:field(r,'status')?.slice(0,128)
  })).sort((a,b)=>Number(isWork(b))-Number(isWork(a)));
  // A typed work field (for example milestone.plan) is a record reference.
  // The native graph traverses predicates separately. Resolve only unique
  // targets in this exact admitted selection, never bare text or a hidden row.
  const references=new Map();
  for (const row of rows) {
    const key=JSON.stringify([row.discriminator,row.name]);
    references.set(key,references.has(key)?null:row.identity);
  }
  const edges=[];
  for (const row of rows) {
    for (const {key,value} of row.sections.find(section=>section.name==='work')?.fields??[]) {
      for (const ref of value?.kind==='list'?value.items:[value]) {
        if(ref?.kind!=='ref')continue;
        const to=references.get(JSON.stringify([ref.discriminator,ref.name]));
        if(to)edges.push({from:row.identity,to,predicate:key,origin:'declared'});
      }
    }
  }
  return {title:owner.displayName||owner.name,owner:owner.identity,revision,items,truncated:false,edges,token:scope.token};
}
