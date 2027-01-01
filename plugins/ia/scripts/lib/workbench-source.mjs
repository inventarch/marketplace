import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const workWords = ['plan', 'milestone', 'task', 'decision'];
export const isWork = row => workWords.includes(row.word);
const maxBytes = 64 * 1024;
// The oldest supported native door protocol; independent of the default bundled release.
const minimumDoorVersion = '3.11.1';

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

// Only these fixed diagnostics may reach the card. Never echo project text or paths.
export class SelectionError extends Error {}

function metadata(root, name) {
  const text = readSmall(root, name);
  if (text !== undefined) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* An invalid manifest is never an absent pin. */ }
  }
  throw new SelectionError('Cannot verify '+name+'. Check the workspace metadata.');
}

// Is root the checkout that authors the IA language? It is known by its own records and private package name, read as
// bounded regular files, and only while it has no distribution lock. Such a repository can install no kit: a kit's lock
// brings the packaged language, whose systems are the ones this tree authors. Never throws.
export function isLanguageSource(root) {
  try {
    if (stat(join(root, '.ia', 'distributions.lock.json'))) return false;
    return authorsLanguage(root, JSON.parse(readSmall(root, 'package.json') ?? 'null'));
  } catch { return false; }
}

const authorsLanguage = (root, project) => project?.name === '@inventarch/workspace' && project.private === true &&
  /^@workspace language-workspace[ \t]*$/m.test(readSmall(root, '.ia/src/workspace.ia') ?? '') &&
  /^@schema kernel-kind[ \t]*$/m.test(readSmall(root, '.ia/src/floor/kernel.schema.ia') ?? '');

// The source tree authors the language instead of installing a language archive.
// Read only identity and version metadata. Never load or run a checkout's code.
function sourceVersion(root, project) {
  if (!authorsLanguage(root, project)) {
    throw new SelectionError('Missing IA distribution lock. Restore the installation or check the language source checkout.');
  }
  const release = metadata(root, 'releases/current.json');
  const cli = metadata(root, 'apps/cli/package.json');
  const door = metadata(root, 'apps/mcp-door/package.json');
  if (release.format !== 'ia.npm-cohort.v1' || cli.name !== '@inventarch/cli' || door.name !== '@inventarch/mcp-door' ||
      !release.version || release.version !== cli.version || release.version !== door.version) {
    throw new SelectionError('Check the language release, CLI and MCP door versions. All three must agree.');
  }
  return release.version;
}

// A project can select an exact compatible release of the fixed npm package.
// Reject ranges, paths, tags, conflicting declarations and older door protocols.
function projectVersion(project, bundled, source) {
  const pins = new Set();
  if (source !== undefined) pins.add(source);
  for (const group of ['dependencies','devDependencies','optionalDependencies']) {
    if (!Object.hasOwn(project,group)) continue;
    const deps = project[group];
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) throw new SelectionError('Check package.json dependency declarations.');
    for (const name of ['@inventarch/cli','@inventarch/mcp-door']) {
      if (Object.hasOwn(deps,name)) pins.add(deps[name]);
    }
  }
  if (!pins.size) return bundled;
  const [version] = pins;
  if (pins.size !== 1 || typeof version !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version)) {
    throw new SelectionError('Use one matching exact version for the IA CLI and MCP door.');
  }
  const [major, minor, patch] = version.split('.').map(Number);
  const [family, min, floor] = minimumDoorVersion.split('.').map(Number);
  if (major !== family || minor < min || (minor === min && patch < floor)) {
    throw new SelectionError(`Select a supported IA release from ${minimumDoorVersion} up to the next major version.`);
  }
  return version;
}

// Ascend through the explicitly trusted boundary only. Broken inner metadata is a stop.
export function boundary(cwd, trusted) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const ia = join(dir, '.ia');
    const meta = stat(ia);
    if (meta) {
      const src = join(ia, 'src');
      if (!meta.isDirectory() || meta.isSymbolicLink() || !stat(src)?.isDirectory() || realpathSync.native(src) !== src)
        throw new SelectionError('Cannot verify the local .ia/src directory. Check that it exists and is not linked.');
      const build = JSON.parse(readFileSync(new URL('../../config/workbench/build.json',import.meta.url),'utf8'));
      const project = stat(join(dir,'package.json')) ? metadata(dir,'package.json') : {};
      if (!stat(join(ia,'distributions.lock.json'))) {
        const version = projectVersion(project, build.door, sourceVersion(dir, project));
        return {root:dir, kind:'source', version};
      }
      const lock = metadata(ia, 'distributions.lock.json');
      const languages = Array.isArray(lock.packages) ? lock.packages.filter(p => p?.id === 'inventarch/language') : [];
      if (languages.length !== 1 || !build.bases.some(base=>['id','version','archive','manifest'].every(key=>base[key]===languages[0][key]))) {
        throw new SelectionError('Check the installed IA language version, archive and manifest against the supported bases.');
      }
      return {root:dir, kind:'installed', version:projectVersion(project, build.door)};
    }
    if (dir === trusted || stat(join(dir,'.git')) || dirname(dir) === dir) return {root:dir,kind:'preview'};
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

import { describeContext } from './workbench-context.mjs';
export async function admitted(call,root) {
  const scope=await call('ia_scope',{});
  if(!scope?.token||!scope.revision)throw new SelectionError('Cannot verify the current workspace scope.');
  const {records,revision}=await call('ia_records',{within:scope.token});
  if (revision!==scope.revision) throw new SelectionError('Workspace scope changed. Reopen the selected revision.');
  const field=(r,key)=>r.sections.flatMap(s=>s.fields??[]).find(f=>f.key===key)?.value?.text;
  // Use the admitted journal projection only. Never open a journal, payload or task prompt.
  const journal=r=>r.band===0 && ['run','observation'].includes(r.discriminator) &&
    r.source?.path?.replaceAll('\\','/').startsWith('.ia/work/runner-evidence/');
  const rows=records.filter(r=>r.source?.path?.replaceAll('\\','/').startsWith('.ia/src/')||journal(r));
  const owners=rows.filter(r=>r.discriminator==='workspace');
  const primary=owners.length===1?owners:owners.filter(r=>r.source.path.replaceAll('\\','/')==='.ia/src/workspace.ia');
  if (primary.length!==1) throw new SelectionError('Cannot identify one admitted workspace owner. Check the workspace declaration.');
  const [owner]=primary;
  const items=rows.map(r=>({
    id:r.identity,word:r.discriminator,title:(field(r,'title')||r.displayName||r.name).slice(0,512),
    locator:r.identity,summary:(journal(r)&&r.discriminator==='observation'?
      ['runner-journal',field(r,'observed-at'),field(r,'verdict'),field(r,'says')].filter(Boolean).join(' · '):field(r,'says'))?.slice(0,2048),
    status:journal(r)?'Journal evidence':field(r,'status')?.slice(0,128)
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
    for (const {key,value} of row.sections.flatMap(section=>section.fields??[])) {
      for (const ref of value?.kind==='list'?value.items:[value]) {
        if(ref?.kind!=='ref')continue;
        const to=references.get(JSON.stringify([ref.discriminator,ref.name]));
        if(to)edges.push({from:row.identity,to,predicate:key,origin:'declared'});
      }
    }
  }
  const data={title:owner.displayName||owner.name,owner:owner.identity,revision,items,truncated:false,edges,token:scope.token};
  if(root)describeContext(rows,data,path=>readSmall(root,path),digest,path=>!!stat(join(root,path)));
  return data;
}
