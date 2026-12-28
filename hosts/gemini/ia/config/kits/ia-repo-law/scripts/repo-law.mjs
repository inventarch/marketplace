#!/usr/bin/env node
// One operating law for every agent team that works in a Git repository, whatever host it runs in. This one file is
// the whole tool: `setup` copies it into the repository (.ia/repo-law/repo-law.mjs), so an agent with no plugin, a
// fresh clone, a Git hook and a CI job all run the same bytes. It imports Node built-ins only and never a shell.
//
//   repo-law setup    [--apply] [--mode observe|enforce] [--hosts agents,claude,gemini,copilot] [--keep-agents-ignored]
//   repo-law start    <task> [--branch <name>] [--base <ref>] [--paths a,b] [--agent <name>] [--session <id>] [--no-fetch]
//   repo-law adopt    [<path>] [--task <task>]        register a worktree something else made, where it is
//   repo-law lanes    [--json]                        every worktree of this repository, and what holds each one
//   repo-law finish   [<lane|path>] [--done "<who confirmed>"] [--archive] [--apply]
//   repo-law sweep    [--archive] [--apply --plan <digest>]
//   repo-law project  [--write]                       the repository's rules into AGENTS.md and the host pointers
//   repo-law ci       [--write]                       the CI workflow
//   repo-law versions [--sync] [--all]                the IA pin, everything that must equal it, and the global CLI
//   repo-law hooks    install|status|remove           the Git hooks of this clone (shared by all its worktrees)
//   repo-law check    [--ci] [--range <base>..<head>] [--json]
//
// Nothing is written without --apply, --write, --sync or `hooks install`, apart from `start`, `adopt` and the lane
// register. Exit 0: done, or nothing wrong. 1: a finding or a refusal. 2: bad usage.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.2.2';
const SELF = fileURLToPath(import.meta.url);
const WINDOWS = process.platform === 'win32';
const FOLDER = '.ia/repo-law';
const TOOL = `${FOLDER}/repo-law.mjs`;
const CONFIG = `${FOLDER}/config.json`;
const WORKFLOW = '.github/workflows/ia-repo-law.yml';
const RUN = `node ${TOOL}`;
const HOOKS = ['pre-commit', 'commit-msg', 'pre-push', 'post-checkout', 'post-commit'];
const BEGIN = '<!-- BEGIN IA REPO LAW: written by repo-law project; edit the records, not this block -->';
const END = '<!-- END IA REPO LAW -->';
const AGENTS_LIMIT = 32 * 1024; // the smallest documented cap a host puts on its instruction file
const DAY = 86_400_000;

class Refusal extends Error {
  constructor(code, message, next) { super(message); this.code = `REPO-LAW-${code}`; this.next = next ?? null; }
}
const refuse = (code, message, next) => { throw new Refusal(code, message, next); };
const sha256 = data => createHash('sha256').update(data).digest('hex');
const slash = path => path.replace(/\\/g, '/');
const fold = path => (WINDOWS ? slash(path).toLowerCase() : path);
const samePath = (a, b) => fold(resolve(a)) === fold(resolve(b));
const inside = (parent, child) => {
  const rel = relative(fold(resolve(parent)), fold(resolve(child)));
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !rel.startsWith('../') && !isAbsolute(rel);
};
// A folder that is gone keeps the name it had: its nearest parent that still exists is the part to resolve.
const real = path => {
  try { return realpathSync.native(path); } catch { const full = resolve(path), up = dirname(full); return up === full ? full : join(real(up), basename(full)); }
};
const linkAt = path => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
const present = path => { try { lstatSync(path); return true; } catch { return false; } };
const readText = path => { try { return readFileSync(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const json = value => JSON.stringify(value, null, 2) + '\n';
const lines = text => text.split(/\r?\n/).filter(Boolean);
const nul = text => text.split('\0').filter(Boolean);
function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const staged = `${path}.${process.pid}.${randomUUID().slice(0, 8)}`;
  writeFileSync(staged, text);
  try { renameSync(staged, path); } catch (error) { rmSync(staged, { force: true }); throw error; }
}

// ---------------------------------------------------------------------------------------------------------- git
// A hook or an editor hands down GIT_DIR and friends, which would send `git -C <lane>` somewhere else. Only a hook's
// own index is kept, because a partial commit stages into a temporary one.
function gitEnv(keepIndex, index) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  if (keepIndex && process.env.GIT_INDEX_FILE) env.GIT_INDEX_FILE = process.env.GIT_INDEX_FILE;
  if (index) env.GIT_INDEX_FILE = index;
  for (const [key, value] of Object.entries(process.env)) if (/^GIT_(CONFIG|SSH|ASKPASS|EXEC_PATH|AUTHOR|COMMITTER)/i.test(key)) env[key] = value;
  return { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' };
}
function tryGit(cwd, args, { input, keepIndex = false, index = null, timeout = 120_000 } = {}) {
  const run = spawnSync('git', ['-c', 'core.quotePath=false', ...(WINDOWS ? ['-c', 'core.longpaths=true'] : []), ...args], {
    cwd, input, env: gitEnv(keepIndex, index), encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 256 * 1024 * 1024,
  });
  if (run.error?.code === 'ENOENT' && existsSync(cwd)) refuse('NO-GIT', 'git was not found on PATH');
  return { ok: run.status === 0 && !run.error, status: run.status, out: run.stdout ?? '', err: (run.stderr ?? '').trim() || run.error?.message || '' };
}
function git(cwd, ...args) {
  const run = tryGit(cwd, args);
  if (!run.ok) refuse('GIT', `git ${args.join(' ')} failed: ${run.err}`);
  return run.out;
}
const line = (cwd, ...args) => { const run = tryGit(cwd, args); return run.ok ? run.out.trim() : null; };

function repository(from = process.cwd()) {
  const top = line(from, 'rev-parse', '--show-toplevel');
  if (!top) refuse('NO-REPO', `${from} is not inside a Git work tree`);
  const common = real(resolve(from, git(from, 'rev-parse', '--git-common-dir').trim()));
  const trees = worktrees(top);
  const main = trees[0];
  const remote = line(top, 'config', '--get', 'remote.origin.url');
  return { top: real(top), common, main: main.bare ? null : real(main.path), remote, id: repoId(remote, common), trees };
}
function worktrees(cwd) {
  const list = [];
  for (const row of git(cwd, 'worktree', 'list', '--porcelain').split(/\r?\n/)) {
    const [key, ...rest] = row.split(' ');
    const value = rest.join(' ');
    if (key === 'worktree') list.push({ path: value, head: null, branch: null, locked: null, prunable: null, bare: false });
    else if (!key) continue;
    else if (key === 'HEAD') list.at(-1).head = value;
    else if (key === 'branch') list.at(-1).branch = value.replace(/^refs\/heads\//, '');
    else if (key === 'locked') list.at(-1).locked = value || 'locked';
    else if (key === 'prunable') list.at(-1).prunable = value || 'prunable';
    else if (key === 'bare') list.at(-1).bare = true;
  }
  return list;
}
// The same repository on this machine is one pool, whichever clone a team works in: the id comes from the remote.
export function repoId(remote, common) {
  const match = remote && /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/i.exec(remote);
  const local = !match || /^[a-z]:|^[./\\]/i.test(remote) || remote.startsWith('file:');
  const name = local ? `${basename(dirname(common))}-${sha256(fold(common)).slice(0, 8)}` : match[2];
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'repository';
}
// A whole ref name, never origin/main alone: a local branch may be called that too, and Git would read it first.
function defaultBase(cwd, config) {
  const head = line(cwd, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
  // Set-up records the branch, because a CI checkout has no origin/HEAD to ask.
  for (const ref of [config?.base && `refs/remotes/origin/${config.base}`, head, 'refs/remotes/origin/main', 'refs/remotes/origin/master'])
    if (ref && line(cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) return ref;
  return null;
}
const baseBranch = cwd => (defaultBase(cwd) ?? 'refs/remotes/origin/main').replace('refs/remotes/origin/', '');

// -------------------------------------------------------------------------------------------------------- config
export const DEFAULTS = Object.freeze({
  format: 1,
  mode: 'observe',
  base: '',
  worktrees: { root: '.worktrees', branch: 'work/{task}', disposable: [
    'node_modules', '.pnpm-store', 'dist', 'build', 'coverage', '.turbo', '.nx', '.next', '.vite', '.cache', '__pycache__',
    '*.pyc', '*.tsbuildinfo', '.DS_Store', 'Thumbs.db', 'Binaries', 'Intermediate', 'DerivedDataCache', '.ia/distributions',
  ], activeMinutes: 30 },
  protected: [],
  commits: { subjectMax: 100, conventional: false, forbid: [], maxFileMB: 25 },
  pullRequests: { sections: [] },
  rules: { words: ['law'], severity: ['blocking'], maxBytes: 12_000, exclude: [] },
  hosts: ['agents', 'claude'],
  ci: { node: '22', runner: 'ubuntu-latest', ia: 'auto', catalog: '' },
});
const merge = (base, extra) => {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (!(key in base)) refuse('CONFIG', `${CONFIG}: unknown key ${key}`);
    if (Array.isArray(base[key]) !== Array.isArray(value) || typeof base[key] !== typeof value) refuse('CONFIG', `${CONFIG}: ${key} has the wrong type`);
    out[key] = value && typeof value === 'object' && !Array.isArray(value) ? merge(base[key], value) : value;
  }
  return out;
};
function parseConfig(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (error) { refuse('CONFIG', `${CONFIG} is not JSON: ${error.message}`); }
  const { tool, ...rest } = raw ?? {};
  const config = merge(DEFAULTS, rest);
  if (config.format !== 1) refuse('CONFIG', `${CONFIG}: format 1 is the only one this version reads`);
  if (!['observe', 'enforce'].includes(config.mode)) refuse('CONFIG', `${CONFIG}: mode is observe or enforce`);
  const root = config.worktrees.root;
  if (!root || isAbsolute(root) || /[\\:]/.test(root) || root.split('/').some(part => !part || part === '.' || part === '..' || part === '.git'))
    refuse('CONFIG', `${CONFIG}: worktrees.root is a folder inside the repository, such as .worktrees`);
  for (const pattern of config.commits.forbid) try { new RegExp(pattern, 'im'); } catch { refuse('CONFIG', `${CONFIG}: commits.forbid holds a pattern that does not parse: ${pattern}`); }
  // These three are written into a workflow file, so they hold nothing a shell or YAML reads as more than a word.
  for (const key of ['node', 'runner', 'catalog']) if (!/^[\w./-]*$/.test(config.ci[key]) || config.ci[key].split('/').includes('..')) refuse('CONFIG', `${CONFIG}: ci.${key} is one plain word or path`);
  return { ...config, tool: tool ?? null };
}
// A lane cut from a commit older than the set-up has no config of its own, so the main checkout's answers for it, then
// the copy `hooks install` left beside the hooks.
function configText(repo) {
  for (const path of [join(repo.top, CONFIG), repo.main && join(repo.main, CONFIG), join(repo.common, 'repo-law', 'config.json')]) {
    const text = path && readText(path);
    if (text) return text;
  }
  return null;
}
const loadConfig = repo => { const text = configText(repo); return text && parseConfig(text); };
const configured = repo => loadConfig(repo) ?? refuse('NOT-SET-UP', 'this repository has not adopted the law', 'repo-law setup');
const protectedBranches = (repo, config) => config.protected.length ? config.protected : [config.base || baseBranch(repo.top)];

// ------------------------------------------------------------------------------------------------------ register
// One file per worktree under the person's IA home, so any team on any host sees who is where. It holds paths, branch
// names and ids only: never a prompt, a message or a credential. The IA door's own session logs are left to the door.
function iaHome() {
  const value = process.env.IA_HOME;
  if (!value) return join(homedir(), '.ia');
  if (!isAbsolute(value)) refuse('HOME', `IA_HOME must be an absolute path: ${value}`);
  return resolve(value);
}
const register = repo => join(iaHome(), 'repo-law-v1', repo.id);
const laneFile = (repo, path) => join(register(repo), 'lanes', `${sha256(fold(real(path))).slice(0, 16)}.json`);
function readLane(repo, path) {
  const text = readText(laneFile(repo, path));
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}
function saveLane(repo, lane) { write(laneFile(repo, lane.path), json(lane)); return lane; }
function allLanes(repo) {
  const folder = join(register(repo), 'lanes');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => name.endsWith('.json')).flatMap(name => {
    try { return [JSON.parse(readFileSync(join(folder, name), 'utf8'))]; } catch { return []; }
  });
}
const HOST_HINTS = [
  ['claude-code', ['CLAUDECODE'], ['CLAUDE_CODE_SESSION_ID'], '/.claude/worktrees/'],
  ['codex', ['CODEX_THREAD_ID', 'CODEX_SANDBOX'], ['CODEX_THREAD_ID'], '/.codex/worktrees/'],
  ['cursor', ['CURSOR_AGENT', 'CURSOR_TRACE_ID'], ['CURSOR_TRACE_ID'], '/.cursor/worktrees/'],
  ['gemini-cli', ['GEMINI_CLI'], [], '/.gemini/'],
];
function whoami(options = {}, path = '') {
  const hint = HOST_HINTS.find(([, names]) => names.some(name => process.env[name]));
  const byPath = HOST_HINTS.find(([, , , part]) => path && slash(path).includes(part));
  const pick = names => names?.map(name => process.env[name]).find(Boolean);
  return {
    agent: options.agent ?? process.env.IA_AGENT ?? hint?.[0] ?? byPath?.[0] ?? null,
    session: options.session ?? process.env.IA_SESSION_ID ?? pick(hint?.[2]) ?? null,
  };
}
function touch(repo, path, extra = {}) {
  const now = new Date().toISOString();
  const lane = readLane(repo, path);
  const who = whoami({}, path);
  const tree = { path: real(path), branch: line(path, 'symbolic-ref', '--quiet', '--short', 'HEAD'), head: line(path, 'rev-parse', '--verify', '--quiet', 'HEAD') };
  if (lane && lane.state === 'open') return saveLane(repo, { ...lane, ...tree, agent: lane.agent ?? who.agent, session: who.session ?? lane.session, seenAt: now, ...extra });
  return saveLane(repo, {
    format: 1, id: `${basename(path)}-${randomUUID().slice(0, 8)}`, repo: repo.id, checkout: repo.main, machine: hostname(), ...tree,
    base: null, task: null, paths: [], ...who, housing: 'stray', registeredBy: 'hook', copied: [], state: 'open', createdAt: now, seenAt: now, ...extra,
  });
}
// Fenced coordination is a separate engine. Where a person has one, they name it in the IA home's config.json as
// { "repoLaw": { "coordination": "<absolute path to coordination.mjs>" } }, and `start` registers the lane's run there.
function coordinate(repo, lane) {
  let tool;
  try { tool = JSON.parse(readText(join(iaHome(), 'config.json')) ?? '{}')?.repoLaw?.coordination; } catch { return null; }
  if (!tool) return null;
  if (!isAbsolute(tool) || !existsSync(tool)) return { state: 'unavailable', reason: `${tool} is not there` };
  const slug = value => value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'none';
  const input = {
    projectId: slug(repo.id), taskId: slug(lane.task), runId: slug(lane.id), agent: lane.agent ?? 'unknown', host: lane.agent ?? 'unknown',
    machine: lane.machine, sessionId: lane.session ?? lane.id, summary: `${lane.task} on ${lane.branch}`,
  };
  const run = spawnSync(process.execPath, ['--no-warnings', tool, 'register', '--input', '-'], { input: JSON.stringify(input), encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  if (run.status === 0) return { state: 'registered', runId: input.runId };
  let code = 'COORD_OPERATION_FAILED';
  try { code = JSON.parse(run.stdout || run.stderr).error.code; } catch {}
  return { state: 'refused', reason: code };
}

// --------------------------------------------------------------------------------------------------------- lanes
export function slugOf(task) {
  const slug = task.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (!slug || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(slug)) refuse('TASK', `"${task}" does not make a folder name; name the task in a few plain words`);
  return slug;
}
// A person who keeps every repository's worktrees in one place names it in the IA home's config.json as
// { "repoLaw": { "worktrees": "<absolute folder>" } }. It is theirs alone, so nothing committed ever holds the path.
function ownRoot(repo) {
  const file = join(iaHome(), 'config.json'), text = readText(file);
  if (!text) return null;
  let value;
  try { value = JSON.parse(text)?.repoLaw?.worktrees; } catch (error) { refuse('HOME-CONFIG', `${file} is not JSON: ${error.message}`); }
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !isAbsolute(value)) refuse('HOME-CONFIG', `${file}: repoLaw.worktrees must be an absolute path`);
  if (samePath(real(value), real(repo.main)) || inside(real(repo.main), real(value))) refuse('HOME-CONFIG', `${file}: repoLaw.worktrees is a folder outside every repository; ${value} is in this one`);
  return join(resolve(value), basename(repo.main));
}
// Where new lanes go first. Lanes in the repository's own folder stay lanes after a person sets theirs.
function laneRoots(repo, config) {
  if (!repo.main) refuse('BARE', 'the main repository is bare, so it has no folder to hold worktrees');
  const roots = [ownRoot(repo), join(repo.main, config.worktrees.root)].filter(Boolean);
  for (const root of roots) if (linkAt(root)) refuse('ROOT-LINK', `${root} is a link; a lane folder is a real folder`);
  return roots;
}
const housed = (roots, path) => roots.some(root => inside(real(root), real(path)));
const rootName = (repo, config) => ownRoot(repo) ?? `${config.worktrees.root}/`;
const isIgnored = (cwd, path) => tryGit(cwd, ['check-ignore', '--quiet', '--no-index', '--', path]).status === 0;

function start(repo, config, task, options) {
  const slug = slugOf(task);
  const roots = laneRoots(repo, config), root = roots[0];
  const path = join(root, slug);
  if (roots.length === 1 && !isIgnored(repo.main, `${config.worktrees.root}/x`)) refuse('NOT-IGNORED', `${config.worktrees.root}/ is not ignored in the main checkout, so its lanes would show up as untracked files`, `${RUN} setup`);
  const open = allLanes(repo).filter(lane => lane.state === 'open' && present(lane.path));
  const paths = (options.paths ?? '').split(',').map(p => slash(p.trim()).replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
  const overlaps = (a, b) => a === '.' || b === '.' || a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
  const same = open.find(lane => lane.task && slugOf(lane.task) === slug);
  if (same) refuse('TASK-TAKEN', `${same.agent ?? 'another session'} already has this task open in ${same.path} (last seen ${same.seenAt})`, 'work with that lane, or name a different task');
  if (present(path)) refuse('EXISTS', `${path} already exists`, `${RUN} lanes`);
  if (!options['no-fetch'] && repo.remote) {
    const fetched = tryGit(repo.main, ['fetch', '--quiet', 'origin']);
    if (!fetched.ok) refuse('FETCH', `origin could not be fetched, so the lane would start from an unknown base: ${fetched.err}`, 'fix the remote, or pass --no-fetch to start from what is here');
  }
  const base = options.base ?? defaultBase(repo.main, config) ?? refuse('BASE', 'origin has no default branch here', 'pass --base <ref>');
  const commitAt = ref => line(repo.main, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
  const commit = (base.startsWith('origin/') ? commitAt(`refs/remotes/${base}`) : null) ?? commitAt(base) ?? refuse('BASE', `${base} names no commit`);
  const branch = options.branch ?? config.worktrees.branch.replace('{task}', slug);
  if (!tryGit(repo.main, ['check-ref-format', '--branch', branch]).ok || branch.startsWith('-')) refuse('BRANCH', `${branch} is not a branch name`);
  if (config.commits.forbid.some(pattern => new RegExp(pattern, 'im').test(branch))) refuse('BRANCH', `${branch} matches a pattern this repository forbids`);
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`])
    if (line(repo.main, 'rev-parse', '--verify', '--quiet', ref)) refuse('BRANCH-EXISTS', `${ref} already exists`, 'pass --branch <name>');
  mkdirSync(root, { recursive: true });
  // --no-track: a work branch that tracks main is one sync button away from pushing to main.
  const added = tryGit(repo.main, ['worktree', 'add', '--quiet', '--no-track', '-b', branch, '--', path, commit], { timeout: 600_000 });
  if (!added.ok) {
    // A post-checkout hook can fail after Git made the folder and the branch. Whoever wrote that hook meant it, so this
    // stops there, and removes nothing: the hook's own message may say what to do with them.
    const left = [present(path) && path, line(repo.main, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) && `branch ${branch}`].filter(Boolean);
    refuse('GIT', `git worktree add failed: ${added.err}`, left.length ? `Git left ${left.join(' and ')} behind; do what the error says, or remove them, before you start this task again` : undefined);
  }
  const lane = touch(repo, path, { task, base: base.replace('refs/remotes/', ''), baseCommit: commit, paths, housing: 'lane', registeredBy: 'start', ...whoami(options, path), copied: include(repo.main, path) });
  const coordination = coordinate(repo, lane);
  if (coordination) saveLane(repo, { ...lane, coordination });
  return { ...lane, coordination, overlapping: open.filter(other => other.paths?.some(a => paths.some(b => overlaps(a, b)))).map(o => ({ task: o.task, agent: o.agent, path: o.path, paths: o.paths })) };
}
// .worktreeinclude is the file two hosts already read for this: ignored files a new worktree needs, such as .env.
function include(from, to) {
  if (!existsSync(join(from, '.worktreeinclude'))) return [];
  const listed = nul(git(from, 'ls-files', '-z', '--others', '--ignored', `--exclude-from=${join(from, '.worktreeinclude')}`));
  const copied = [];
  for (const path of listed) {
    const source = join(from, path), target = join(to, path);
    if (!isIgnored(from, path) || linkAt(source) || !statSync(source).isFile() || present(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    copied.push({ path, sha256: sha256(readFileSync(target)) });
  }
  return copied;
}
function adopt(repo, config, path, options) {
  const tree = repo.trees.slice(1).find(t => samePath(real(t.path), real(path))) ?? refuse('NOT-A-LANE', `${path} is not a linked worktree of this repository`, `${RUN} lanes`);
  return touch(repo, tree.path, { housing: housed(laneRoots(repo, config), tree.path) ? 'lane' : 'in-place', registeredBy: 'adopt', ...(options.task ? { task: options.task } : {}), ...whoami(options, tree.path) });
}

// ------------------------------------------------------------------------------------------------------ teardown
// A worktree may go only when every one of these is known to be true. Anything unknown counts as not safe.
const globs = patterns => patterns.map(pattern => ({ whole: pattern.includes('/'), regex: new RegExp(`^${pattern.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`, 'i') }));
const disposable = (path, patterns) => {
  const parts = path.replace(/\/$/, '').split('/');
  return patterns.some(({ whole, regex }) => (whole ? parts.some((_, i) => parts.slice(0, i + 1).some((_, j) => regex.test(parts.slice(j, i + 1).join('/')))) : parts.some(part => regex.test(part))));
};
// Every link below a folder, never followed: a junction to a shared asset folder must be cut, not emptied.
function linksBelow(folder, found = []) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) found.push(path);
    else if (entry.isDirectory()) linksBelow(path, found);
  }
  return found;
}
const cutLink = path => { try { unlinkSync(path); } catch (error) { if (WINDOWS || error.code === 'EISDIR' || error.code === 'EPERM') rmdirSync(path); else throw error; } };
const ADMIN_STATE = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer'];

// `fetched` is null when nobody asked the remote in this run.
function inspect(repo, config, tree, { fetched, done, archive = false, batch = false }) {
  const lane = readLane(repo, tree.path);
  const blocks = [], notes = [], keep = [];
  const block = (code, message) => blocks.push({ code, message });
  const at = tree.path;
  const result = { path: real(at), branch: tree.branch, head: tree.head, lane, blocks, notes, keep, landed: false, orphans: [] };
  if (tree.locked) block('LOCKED', `Git holds a lock on it (${tree.locked})`);
  if (!present(at)) return inspectGone(repo, tree, result, block);
  if (!present(join(at, '.git'))) { block('DAMAGED', 'its folder is there but its .git file is not, so Git cannot say what it holds'); return result; }
  if (inside(at, process.cwd()) || samePath(at, process.cwd())) block('CURRENT', 'this command is running inside it; run it from the main checkout');
  const admin = resolve(at, git(at, 'rev-parse', '--absolute-git-dir').trim());
  for (const name of ADMIN_STATE) if (existsSync(join(admin, name))) block('IN-PROGRESS', `an unfinished Git operation is open (${name})`);
  if (existsSync(join(admin, 'index.lock'))) block('IN-PROGRESS', 'another Git process holds its index');
  const status = nul(git(at, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none', '--no-renames'));
  const changed = status.filter(row => !row.startsWith('??')), untracked = status.filter(row => row.startsWith('??')).map(row => row.slice(3));
  if (changed.length) block('UNCOMMITTED', `${changed.length} tracked file(s) have uncommitted changes, such as ${changed[0].slice(3)}`);
  if (untracked.length) block('UNTRACKED', `${untracked.length} file(s) were never added to Git, such as ${untracked[0]}`);
  // `git status` says nothing about a file someone marked assume-unchanged or skip-worktree.
  const hidden = nul(git(at, 'ls-files', '-v', '-z')).filter(row => /^[a-zS] /.test(row)).map(row => row.slice(2)).filter(path => {
    const file = join(at, path);
    if (!present(file)) return false;
    const now = linkAt(file) ? tryGit(at, ['hash-object', '--stdin'], { input: WINDOWS ? slash(readlinkSync(file)) : readlinkSync(file) }).out.trim() : line(at, 'hash-object', '--path', path, '--', path);
    return now !== line(at, 'rev-parse', '--verify', '--quiet', `:0:${path}`);
  });
  if (hidden.length) block('HIDDEN-CHANGES', `${hidden.length} changed file(s) are hidden from git status, such as ${hidden[0]}`);
  if (nul(git(at, 'ls-files', '-z', '--stage')).some(row => row.startsWith('160000') && readdirIf(join(at, row.split('\t')[1])))) block('SUBMODULE', 'it holds a checked-out submodule, which this version does not inspect');
  // Ignored files are what every host's own clean-up and `git worktree remove` delete without a word.
  const patterns = globs(config.worktrees.disposable);
  const copied = new Map((lane?.copied ?? []).map(file => [file.path, file.sha256]));
  for (const path of nul(git(at, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory'))) {
    if (disposable(path, patterns) || linkAt(join(at, path.replace(/\/$/, '')))) continue;
    // The same bytes still in the main checkout, or unchanged since `start` copied them, are not lost with the lane.
    const same = file => { try { return sha256(readFileSync(file)); } catch { return null; } };
    if (!path.endsWith('/') && [copied.get(path), repo.main && same(join(repo.main, path))].includes(same(join(at, path)) ?? '')) continue;
    keep.push(path);
  }
  if (keep.length && !archive) block('IGNORED-FILES', `${keep.length} ignored file(s) or folder(s) exist nowhere else, such as ${keep[0]}; --archive copies them to the IA home first`);
  // On the remote: ask the remote now, never trust yesterday's answer.
  if (fetched !== true) block('REMOTE-UNKNOWN', fetched === null ? 'the remote was not asked' : `origin could not be asked: ${fetched}`);
  const base = defaultBase(at, config);
  const pushed = tree.head && lines(git(at, 'for-each-ref', '--format=%(refname:lstrip=2)', `--contains=${tree.head}`, 'refs/remotes/origin')).filter(ref => ref !== 'origin/HEAD');
  if (base && tree.head) {
    result.landed = tryGit(at, ['merge-base', '--is-ancestor', tree.head, base]).ok;
    if (!result.landed) {
      // A squash or a rebase leaves other commits, so compare content: merging this branch into the base changes nothing.
      const merged = tryGit(at, ['merge-tree', '--write-tree', base, tree.head]);
      result.landed = merged.ok && lines(merged.out)[0] === line(at, 'rev-parse', `${base}^{tree}`);
    }
  }
  result.pushed = pushed ?? [];
  if (!result.landed && !pushed?.length) block('NOT-ON-REMOTE', `${line(at, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin') ?? 'some'} commit(s) are on no branch of origin`);
  if (!result.landed && !done) block('NOT-CONFIRMED', 'its work is not in the default branch yet; --done "<who confirmed>" says the task is finished anyway');
  // Commits an amend or a reset left behind are on no branch; they are saved, not refused.
  result.orphans = onNoBranch(at, 'HEAD').filter(commit => commit !== tree.head);
  if (result.landed && !pushed?.length && tree.head && !tryGit(at, ['merge-base', '--is-ancestor', tree.head, base]).ok) result.orphans.unshift(tree.head);
  if (result.orphans.length) notes.push(`${result.orphans.length} commit(s) are on no branch; they are saved as a bundle in the IA home`);
  const stashes = lines(tryGit(at, ['stash', 'list']).out).filter(row => tree.branch && row.includes(` ${tree.branch}:`));
  if (stashes.length) notes.push(`${stashes.length} stash(es) were made on this branch; a stash belongs to the whole clone, so teardown leaves it`);
  const quiet = lane?.seenAt ? (Date.now() - Date.parse(lane.seenAt)) / 60_000 : Infinity;
  // A lane with no commit of its own reads as landed, so say what it is: a task somebody has only just begun.
  if (lane?.baseCommit && lane.baseCommit === tree.head && !done) block('NOT-STARTED', 'it holds no commit yet; --done "<who confirmed>" says the task was dropped');
  const mine = !batch && (lane?.session ? whoami().session === lane.session : Boolean(done));
  if (quiet < config.worktrees.activeMinutes && !mine) block('ACTIVE', `${lane.agent ?? 'a session'} used it ${Math.round(quiet)} minute(s) ago`);
  return result;
}
const onNoBranch = (cwd, ref, extra = []) => [...new Set([...extra, ...lines(tryGit(cwd, ['reflog', 'show', '--format=%H', ref, '--']).out)])]
  .filter(commit => tryGit(cwd, ['cat-file', '-e', `${commit}^{commit}`]).ok && !lines(git(cwd, 'for-each-ref', '--count=1', '--format=%(refname)', `--contains=${commit}`)).length);
// Somebody deleted the folder by hand. Git still holds what the lane staged and committed until its entry goes.
function inspectGone(repo, tree, result, block) {
  result.gone = true;
  result.notes.push('its folder is already gone; closing it clears its entry in Git, and no other worktree\'s');
  const entries = join(repo.common, 'worktrees');
  const id = (existsSync(entries) ? readdirSync(entries) : []).find(name => {
    const gitdir = readText(join(entries, name, 'gitdir'))?.trim();
    return gitdir && samePath(dirname(resolve(join(entries, name), gitdir)), tree.path);
  });
  if (!id) { block('GONE-UNKNOWN', 'its entry in Git could not be read'); return result; }
  const admin = join(entries, id);
  for (const name of ADMIN_STATE) if (existsSync(join(admin, name))) block('IN-PROGRESS', `an unfinished Git operation was open in it (${name})`);
  result.orphans = onNoBranch(repo.common, `worktrees/${id}/HEAD`, tree.head && !/^0+$/.test(tree.head) ? [tree.head] : []);
  if (result.orphans.length) result.notes.push(`${result.orphans.length} commit(s) are on no branch; they are saved as a bundle in the IA home`);
  if (existsSync(join(admin, 'index')) && tree.head) {
    const staged = tryGit(repo.common, ['diff-index', '--cached', '--quiet', tree.head], { index: join(admin, 'index') });
    if (staged.status === 1) { result.staged = join(admin, 'index'); result.notes.push('it had staged files; they are saved as a commit in that bundle'); }
    else if (!staged.ok) block('GONE-UNKNOWN', `its staged files could not be read: ${staged.err}`);
  }
  return result;
}
const readdirIf = path => { try { return readdirSync(path).length > 0; } catch { return false; } };
function askRemote(repo) {
  if (!repo.remote) return 'there is no origin';
  const run = tryGit(repo.top, ['fetch', '--quiet', '--prune', 'origin'], { timeout: 300_000 });
  return run.ok ? true : run.err;
}
function copyTree(from, to, manifest, root) {
  const stat = lstatSync(from);
  if (stat.isSymbolicLink()) { manifest.push({ path: slash(relative(root, from)), link: readlinkSync(from) }); return; }
  if (stat.isDirectory()) { mkdirSync(to, { recursive: true }); for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name), manifest, root); return; }
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  const digest = sha256(readFileSync(from));
  if (sha256(readFileSync(to)) !== digest) refuse('ARCHIVE', `the copy of ${from} does not match; nothing was removed`);
  manifest.push({ path: slash(relative(root, from)), bytes: stat.size, sha256: digest });
}
function remove(repo, config, tree, options) {
  let found = inspect(repo, config, tree, options);
  if (found.blocks.length) return found;
  if (found.staged) {
    const saved = tryGit(repo.common, ['write-tree'], { index: found.staged });
    const commit = saved.ok && tryGit(repo.common, ['-c', 'user.name=repo-law', '-c', 'user.email=repo-law@localhost', 'commit-tree', saved.out.trim(), '-p', found.head, '-m', `Files staged in ${basename(found.path)}`]);
    if (!commit || !commit.ok) return { ...found, blocks: [{ code: 'STAGED', message: `its staged files could not be saved: ${(commit || saved).err}` }] };
    found.orphans.unshift(commit.out.trim());
  }
  const kept = join(register(repo), 'kept', `${basename(found.path)}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const files = [];
  for (const path of found.keep) copyTree(join(tree.path, path), join(kept, 'files', path), files, tree.path);
  if (found.orphans.length) {
    mkdirSync(kept, { recursive: true });
    // A bundle needs names, so the commits get temporary refs that are gone again before anything is removed.
    const refs = found.orphans.map((commit, i) => [`refs/repo-law/${randomUUID()}/${i}`, commit]);
    try {
      for (const [ref, commit] of refs) git(repo.main, 'update-ref', ref, commit);
      git(repo.main, 'bundle', 'create', join(kept, 'commits.bundle'), ...refs.map(([ref]) => ref), '--not', '--remotes=origin');
      git(repo.main, 'bundle', 'verify', '--quiet', join(kept, 'commits.bundle'));
    } finally { for (const [ref] of refs) tryGit(repo.main, ['update-ref', '-d', ref]); }
  }
  if (found.gone) {
    // Never `git worktree prune`: it clears every missing worktree's entry, and with it their only hold on a commit.
    const gone = tryGit(repo.main, ['worktree', 'remove', tree.path]);
    if (!gone.ok) return { ...found, blocks: [{ code: 'GIT', message: `git refused to clear its entry: ${gone.err}` }] };
    return closed(repo, tree, found, options, { kept, files, branchRemoved: false, linksCut: 0 });
  }
  // Rename first. It is one step, it fails whole when a program still holds the folder on Windows, and once it is done
  // no agent can write into the lane between the last look and the removal.
  const parked = join(dirname(tree.path), `.closing-${randomUUID().slice(0, 8)}`);
  const moved = tryGit(repo.main, ['worktree', 'move', tree.path, parked]);
  if (!moved.ok) return { ...found, blocks: [{ code: 'IN-USE', message: `the folder could not be moved, so something still uses it: ${moved.err}` }] };
  const back = blocks => { const undo = tryGit(repo.main, ['worktree', 'move', parked, tree.path]); return { ...found, path: undo.ok ? tree.path : parked, blocks }; };
  const again = inspect(repo, config, { ...tree, path: parked, head: line(parked, 'rev-parse', 'HEAD') }, { ...options, done: options.done ?? 'landed' });
  const late = again.blocks.concat(again.head !== found.head ? [{ code: 'CHANGED', message: 'its commit changed while it was being closed' }] : [], again.keep.join('\0') !== found.keep.join('\0') ? [{ code: 'CHANGED', message: 'its ignored files changed while it was being closed' }] : []);
  if (late.length) return back(late);
  let links = 0;
  for (const link of linksBelow(parked)) {
    if (tryGit(parked, ['ls-files', '--error-unmatch', '--', slash(relative(parked, link))]).ok) continue; // a tracked link is Git's to remove
    const target = resolve(dirname(link), readlinkSync(link));
    if (!inside(parked, target)) { cutLink(link); links += 1; }
  }
  const gone = tryGit(repo.main, ['worktree', 'remove', parked], { timeout: 600_000 });
  if (!gone.ok) return back([{ code: 'GIT', message: `git refused to remove it: ${gone.err}` }]);
  if (present(parked)) rmSync(parked, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  // The local branch goes only when its work is in the default branch, and only at the commit that was checked.
  const branchGone = Boolean(tree.branch && found.landed && !protectedBranches(repo, config).includes(tree.branch) && tryGit(repo.main, ['update-ref', '-d', `refs/heads/${tree.branch}`, found.head]).ok);
  return closed(repo, tree, found, options, { kept, files, branchRemoved: branchGone, linksCut: links });
}
function closed(repo, tree, found, options, { kept, files, branchRemoved, linksCut }) {
  const receipt = { closedAt: new Date().toISOString(), head: found.head, landed: found.landed, pushed: found.pushed ?? [], done: options.done ?? null, by: whoami(), branchRemoved, linksCut, kept: files.length || found.orphans.length ? kept : null, files, commits: found.orphans };
  if (receipt.kept) write(join(kept, 'receipt.json'), json(receipt));
  const lane = found.lane ?? { format: 1, id: basename(found.path), repo: repo.id, path: found.path, branch: tree.branch };
  saveLane(repo, { ...lane, path: found.path, state: 'closed', receipt: { ...receipt, files: files.length } });
  return { ...found, blocks: [], removed: true, receipt };
}
function find(repo, name) {
  const linked = repo.trees.slice(1);
  if (!name) return linked.find(t => samePath(real(t.path), repo.top)) ?? refuse('WHICH', 'name the lane to finish', `${RUN} lanes`);
  const hits = linked.filter(t => samePath(real(t.path), real(resolve(name))) || basename(t.path) === name || t.branch === name);
  if (hits.length !== 1) refuse('WHICH', hits.length ? `${name} names ${hits.length} worktrees; give the path` : `${name} is no worktree of this repository`, `${RUN} lanes`);
  return hits[0];
}
function survey(repo, config, options) {
  const roots = laneRoots(repo, config);
  return repo.trees.slice(1).map(tree => {
    const found = inspect(repo, config, tree, options);
    return { ...found, housing: housed(roots, found.path) ? 'lane' : found.lane?.housing === 'in-place' ? 'in-place' : 'stray' };
  });
}

// A host that clears its own worktrees tells nobody. The register still knows the last commit seen there.
function vanished(repo) {
  return allLanes(repo).filter(lane => lane.state === 'open' && lane.checkout && samePath(lane.checkout, repo.main ?? '') && !present(lane.path)).map(lane => {
    const known = lane.head && tryGit(repo.top, ['cat-file', '-e', `${lane.head}^{commit}`]).ok;
    const onRemote = Boolean(known && lines(tryGit(repo.top, ['for-each-ref', '--count=1', '--format=%(refname)', `--contains=${lane.head}`, 'refs/remotes/origin']).out).length);
    return saveLane(repo, { ...lane, state: onRemote ? 'closed' : 'vanished', vanishedAt: new Date().toISOString(), onRemote });
  });
}

// ---------------------------------------------------------------------------------------------------- projection
// The repository's own rules, read from its authored .ia records by a small reader: record header, then the two-token
// fields it needs. `ia validate` judges the records; this only copies their words, so an odd one is listed by name.
export function readRules(root, config) {
  const rules = [];
  const visit = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith('.ia')) scan(path);
    }
  };
  const scan = path => {
    const file = slash(relative(root, path));
    let rule = null;
    readFileSync(path, 'utf8').split(/\r?\n/).forEach((row, i) => {
      const head = /^@([a-z][a-z-]*) (\S+)/.exec(row);
      if (head) {
        rule = config.rules.words.includes(head[1]) && !config.rules.exclude.includes(head[2]) ? { word: head[1], name: head[2], file, line: i + 1 } : null;
        if (rule) rules.push(rule);
        return;
      }
      const field = rule && /^\s+(says|answers|requires|severity|status)\s+(?:is\s+)?(?:"((?:[^"\\]|\\.)*)"|([a-z-]+))\s*$/.exec(row);
      if (field && !(field[1] in rule)) rule[field[1]] = (field[2] ?? field[3]).replace(/\\(.)/g, '$1');
    });
  };
  const source = join(root, '.ia', 'src');
  if (existsSync(source)) visit(source);
  return rules.filter(rule => rule.severity === undefined || config.rules.severity.includes(rule.severity));
}
function lawText(config, root) {
  const enforced = config.mode === 'enforce' ? 'A Git hook and CI refuse what breaks them.' : 'For now Git hooks and CI only report what breaks them.';
  const rules = readRules(root, config);
  const out = [
    BEGIN,
    '## How agents work in this repository',
    '',
    `These rules bind every agent, on any host. ${enforced} Settings: \`${CONFIG}\`.`,
    '',
    `1. **Start in a lane.** \`${RUN} start "<task>"\` makes a worktree in \`${config.worktrees.root}/\`, or in the folder this person keeps lanes in, on its own branch and registers it in the person's \`~/.ia\`. Never edit the main checkout or another team's lane. \`${RUN} lanes\` shows who is where.`,
    `2. **A worktree your host made elsewhere** is registered by the Git hook. Move new work into a lane; run \`${RUN} adopt\` in it if it must stay.`,
    '3. **Commit small and often, on your branch only.** Never commit or push to the default branch, never `git stash` (every worktree shares it), never discard changes you did not make.',
    '4. **One pull request per task.** Say what changed and what you ran. It is ready when its remote checks are green.',
    `5. **Close the lane** once the task is confirmed and the work is on the remote: \`${RUN} finish <lane>\` shows what still holds it, \`--apply\` closes it. Never delete a worktree by hand: ignored files go with it.`,
    `6. **One IA version.** Run the \`@inventarch/cli\` this repository pins, never the \`ia\` on PATH. \`${RUN} versions\` shows anything out of step.`,
    `7. **Before you hand over**, run \`${RUN} check\`.`,
    '',
  ];
  if (rules.length) {
    out.push('### This repository\'s own rules', '', `From the records in \`.ia/src\`. Where a line names a file, read the rule there before you touch what it covers.`, '');
    let used = 0;
    for (const rule of rules) {
      const text = rule.requires ?? (rule.says && rule.says.length <= 400 ? rule.says : null);
      const where = `(\`${rule.file}\`)`;
      const full = text && `- **${rule.name}:** ${text}`;
      const short = `- **${rule.name}:** ${rule.answers ?? 'read it'} ${where}`;
      const row = full && used + Buffer.byteLength(full) <= config.rules.maxBytes ? full : short;
      used += Buffer.byteLength(row);
      out.push(row);
    }
    out.push('');
  }
  out.push(END);
  return out.join('\n');
}
function placeBlock(text, block, path) {
  if (/^ia-generated [0-9a-f]{64} /m.test(text ?? '')) refuse('GENERATED', `${path} is a machine-local packet that ia host or ia project wrote`, 'remove that registration, then run this again; ia position and the IA door still give the packet');
  const eol = /\r\n/.test(text ?? '') ? '\r\n' : '\n';
  const body = block.replace(/\n/g, eol);
  if (!text) return body + eol;
  const from = text.indexOf(BEGIN), to = text.indexOf(END);
  if (from < 0 && to < 0) return `${text.replace(/\s*$/, '')}${eol}${eol}${body}${eol}`;
  if (from < 0 || to < from || text.indexOf(BEGIN, from + 1) >= 0) refuse('BLOCK', `${path} holds a broken or repeated law block; repair it by hand`);
  return text.slice(0, from) + body + text.slice(to + END.length);
}
// AGENTS.md is the one projected file. Every other host file only points at it, so there is nothing to drift.
const POINTERS = { claude: ['CLAUDE.md', '@AGENTS.md'], gemini: ['GEMINI.md', '@./AGENTS.md'], copilot: ['.github/copilot-instructions.md', 'Follow [AGENTS.md](../AGENTS.md).'] };
function projection(root, config) {
  const files = [];
  const add = (path, before, after) => files.push({ path, before, after, action: before === after ? 'unchanged' : before === null ? 'create' : 'update' });
  const agents = readText(join(root, 'AGENTS.md'));
  add('AGENTS.md', agents, placeBlock(agents, lawText(config, root), 'AGENTS.md'));
  for (const host of config.hosts.filter(name => name !== 'agents')) {
    const [path, pointer] = POINTERS[host] ?? refuse('CONFIG', `${CONFIG}: hosts are agents, ${Object.keys(POINTERS).join(', ')}`);
    const before = readText(join(root, path));
    const has = before && (before.split(/\r?\n/).some(row => row.trim() === pointer) || (host === 'copilot' && before.includes('AGENTS.md')));
    const eol = /\r\n/.test(before ?? '') ? '\r\n' : '\n';
    add(path, before, has ? before : before ? `${pointer}${eol}${eol}${before}` : pointer + '\n');
  }
  return files;
}

// ------------------------------------------------------------------------------------------------------ versions
// The root importer's @inventarch/cli, read line by line: importers:, then "  .:", then the package and its version.
export function pnpmLocked(text) {
  let importers = false, root = false, cli = false;
  for (const row of text.split(/\r?\n/)) {
    const depth = row.length - row.trimStart().length, word = row.trim();
    if (!word) continue;
    if (depth === 0) { importers = word === 'importers:'; root = cli = false; }
    else if (depth === 2) { root = importers && word === '.:'; cli = false; }
    else if (depth <= 6) cli = root && depth === 6 && word === "'@inventarch/cli':";
    else if (cli && word.startsWith('version:')) return word.slice(8).trim().split('(')[0] || null;
  }
  return null;
}
// What a reader of the description sees: GitHub hides a comment, and everything after one that never ends.
export function withoutComments(text) {
  let out = '', at = 0;
  for (;;) {
    const from = text.indexOf('<!--', at);
    if (from < 0) return out + text.slice(at);
    out += text.slice(at, from);
    const to = text.indexOf('-->', from + 4);
    if (to < 0) return out;
    at = to + 3;
  }
}
const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm', pnpmLocked],
  ['package-lock.json', 'npm', text => JSON.parse(text).packages?.['node_modules/@inventarch/cli']?.version],
  ['yarn.lock', 'yarn', text => text.match(/^"?@inventarch\/cli@[^\n]*:\n\s+version:? "?([^"\s]+)/m)?.[1]],
  ['bun.lock', 'bun', text => text.match(/"@inventarch\/cli": \["@inventarch\/cli@([^"]+)"/)?.[1]],
];
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DOOR_FILES = ['.mcp.json', '.codex/config.toml', '.gemini/settings.json', '.agents/mcp_config.json', '.vscode/mcp.json', '.github/mcp.json', '.cursor/mcp.json'];
export function versionsOf(root) {
  const rows = [], problems = [];
  let manifest = null;
  try { manifest = JSON.parse(readText(join(root, 'package.json')) ?? 'null'); } catch { problems.push(['VERSION-MANIFEST', 'package.json is not JSON']); }
  const pin = manifest?.devDependencies?.['@inventarch/cli'] ?? manifest?.dependencies?.['@inventarch/cli'] ?? null;
  const isWorkspace = existsSync(join(root, '.ia', 'src'));
  if (isWorkspace && !pin) problems.push(['VERSION-NO-PIN', 'this is an IA workspace and no package.json here pins @inventarch/cli, so each machine uses whatever it has']);
  if (pin && !EXACT.test(pin)) problems.push(['VERSION-RANGE', `package.json asks for @inventarch/cli ${pin}; a pin is one exact version`]);
  if (pin) rows.push({ where: 'package.json', version: pin });
  const locks = LOCKFILES.filter(([name]) => existsSync(join(root, name)));
  if (pin && !locks.length) problems.push(['VERSION-NO-LOCKFILE', 'the pin has no lockfile beside it, so its dependencies float']);
  for (const [name, manager, read] of locks) {
    let version = null;
    try { version = read?.(readText(join(root, name))) ?? null; } catch {}
    if (version) rows.push({ where: name, version });
    if (pin && version && version !== pin) problems.push(['VERSION-LOCKFILE', `${name} locks ${version} and the pin is ${pin}, so ${manager} installs another IA than package.json names`, `run ${manager} install, or remove ${name} if this repository no longer uses ${manager}`]);
  }
  if (pin && locks.length > 1) problems.push(['VERSION-TWO-LOCKFILES', `${locks.map(([name]) => name).join(' and ')} are both committed, so two people can install two different sets`, 'keep the lockfile of the package manager package.json declares', true]);
  // A patch is tied to one exact version, so the repository cannot take a new release until someone redoes it.
  const patched = [...new Set([...(readText(join(root, 'pnpm-workspace.yaml')) ?? '').matchAll(/^\s+['"]?(@inventarch\/[^'":\s]+)['"]?:\s*\S+\.patch\s*$/gm)].map(([, name]) => name).concat(Object.keys(manifest?.pnpm?.patchedDependencies ?? {}).filter(name => name.startsWith('@inventarch/'))))];
  if (patched.length) problems.push(['VERSION-PATCHED', `this repository patches ${patched.join(', ')}, so no other ia can read it the same way and every upgrade waits on the patch`, 'move the change into IA or a kit check', true]);
  const installed = readText(join(root, 'node_modules', '@inventarch', 'cli', 'package.json'));
  if (installed) {
    const version = JSON.parse(installed).version;
    rows.push({ where: 'node_modules (this checkout)', version, local: true });
    if (pin && version !== pin) problems.push(['VERSION-INSTALLED', `this checkout has ${version} installed and the pin is ${pin}`, 'run the package manager\'s install', true]);
  }
  for (const file of DOOR_FILES) {
    const text = readText(join(root, file));
    if (!text) continue;
    for (const [, version] of text.matchAll(/@inventarch\/mcp-door@([^\s"',\]]+)/g)) {
      rows.push({ where: file, version });
      if (pin && version !== pin) problems.push(['VERSION-DOOR', `${file} starts the IA door at ${version} and the pin is ${pin}`, `${RUN} versions --sync`]);
    }
    // A registration ia host wrote holds this machine's paths; committed, it points every other machine at nothing.
    if (/[\\/]\.ia[\\/]+hosts[\\/]+[0-9a-f]{64}/i.test(text) && line(root, 'ls-files', '--error-unmatch', '--', file) !== null)
      problems.push(['VERSION-MACHINE-PATH', `${file} is committed with one machine's IA path in it, frozen at that build`, 'commit the bootstrap instead: ia host <host> --commit']);
  }
  return { pin, rows, problems, isWorkspace };
}
// Up to 3.12.0 a global ia hands a command to the workspace's own copy unless told not to; from 3.12.1 only when told to.
export function handsOver(version, env = process.env) {
  if (env.IA_NO_HANDOFF === '1') return false;
  if (env.IA_ALLOW_HANDOFF === '1') return true;
  const [major, minor, patch] = (version ?? '').split(/[.-]/).map(Number);
  return Number.isInteger(patch) && (major < 3 || (major === 3 && (minor < 12 || (minor === 12 && patch < 1))));
}
function globalCli() {
  const names = WINDOWS ? ['ia.cmd', 'ia.exe'] : ['ia'];
  for (const folder of (process.env.PATH ?? process.env.Path ?? '').split(WINDOWS ? ';' : ':').filter(Boolean)) for (const name of names) {
    if (!existsSync(join(folder, name))) continue;
    // npm's shim sits beside (Windows) or links into (elsewhere) the package it starts, so its version is read, never run.
    const near = [join(folder, 'node_modules', '@inventarch', 'cli'), dirname(dirname(real(join(folder, name))))];
    const manifest = near.map(path => readText(join(path, 'package.json'))).find(Boolean);
    let version = null;
    try { const parsed = JSON.parse(manifest); if (parsed.name === '@inventarch/cli') version = parsed.version; } catch {}
    return { path: join(folder, name), version, handoff: handsOver(version) };
  }
  return null;
}
function tracked() {
  try { return JSON.parse(readText(join(iaHome(), 'tracked-workspaces.json')) ?? '{"workspaces":[]}').workspaces ?? []; } catch { return []; }
}
function syncDoors(root) {
  const { pin } = versionsOf(root);
  if (!pin || !EXACT.test(pin)) refuse('VERSION-NO-PIN', 'package.json has no exact @inventarch/cli pin to follow');
  return DOOR_FILES.flatMap(file => {
    const text = readText(join(root, file));
    const next = text?.replace(/(@inventarch\/mcp-door@)[^\s"',\]]+/g, `$1${pin}`);
    if (!text || next === text) return [];
    write(join(root, file), next);
    return [file];
  });
}

// ------------------------------------------------------------------------------------------------------------ ci
const CHECKOUT = 'actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4';
const SETUP_NODE = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';
function installer(root) {
  const steps = {
    pnpm: ['corepack enable', 'pnpm install --frozen-lockfile --ignore-scripts'],
    npm: ['npm ci --ignore-scripts --no-audit --no-fund'],
    yarn: ['corepack enable', 'yarn install --immutable --mode=skip-build'],
  };
  let declared = null;
  try { declared = JSON.parse(readText(join(root, 'package.json'))).packageManager?.split('@')[0]; } catch {}
  const present = LOCKFILES.filter(([name]) => existsSync(join(root, name))).map(([, manager]) => manager);
  return steps[present.includes(declared) ? declared : present[0]] ?? null;
}
function workflow(root, config) {
  const { pin, isWorkspace } = versionsOf(root);
  const install = installer(root);
  const ia = config.ci.ia !== 'off' && isWorkspace && pin && install;
  const catalog = config.ci.catalog ? ` --catalog ${config.ci.catalog}` : '';
  const base = config.base || baseBranch(root);
  const out = [
    `# Written by repo-law ci (${VERSION}); edit ${CONFIG} and run it again.`,
    'name: IA repo law', '', 'on:', '  pull_request:', '    types: [opened, synchronize, reopened, edited, ready_for_review]', '  push:', `    branches: [${base}]`, '',
    'permissions:', '  contents: read', '', 'concurrency:', '  group: ia-repo-law-${{ github.event.pull_request.number || github.ref }}', '  cancel-in-progress: true', '',
    'jobs:', '  law:', '    name: Repo law', `    runs-on: ${config.ci.runner}`, '    timeout-minutes: 10', '    steps:',
    `      - uses: ${CHECKOUT}`, '        with:', '          fetch-depth: 0', '          persist-credentials: false',
    `      - uses: ${SETUP_NODE}`, '        with:', `          node-version: '${config.ci.node}'`,
    '      - name: Check worktrees, projections, versions, commits and the pull request', `        run: ${RUN} check --ci`,
  ];
  if (ia) out.push('', '  records:', '    name: IA records', `    runs-on: ${config.ci.runner}`, '    timeout-minutes: 20', '    env:', "      IA_NO_HANDOFF: '1'", "      IA_NO_UPDATE_CHECK: '1'", '    steps:',
    `      - uses: ${CHECKOUT}`, '        with:', '          persist-credentials: false',
    `      - uses: ${SETUP_NODE}`, '        with:', `          node-version: '${config.ci.node}'`,
    '      - name: Install the pinned IA CLI', '        run: |', ...install.map(step => `          ${step}`),
    '      - name: Restore what the lock names', '        run: node node_modules/@inventarch/cli/dist/main.js restore' + catalog + ' --apply --yes',
    '      - name: Validate the records', '        run: node node_modules/@inventarch/cli/dist/main.js validate --severity error');
  return out.join('\n') + '\n';
}

// --------------------------------------------------------------------------------------------------------- hooks
const MARK = '# ia-repo-law hook';
// Git skips a hook that is not executable, which is how people switch one off, so the shim asks for the same (-x).
const shim = name => `#!/bin/sh
${MARK} (managed: repo-law hooks remove takes it out)
hooks=$(dirname "$0")
${name === 'pre-push' ? 'input=$(cat)\n' : ''}if [ -x "$hooks/${name}.before-repo-law" ]; then
  ${name === 'pre-push' ? `printf '%s\\n' "$input" | ` : ''}"$hooks/${name}.before-repo-law" "$@" || exit $?
fi
tool="$hooks/../repo-law/repo-law.mjs"
[ -f "$tool" ] || exit 0
if ! command -v node >/dev/null 2>&1; then echo "repo-law: node is not on PATH, so ${name} was not checked" >&2; exit 0; fi
${name === 'pre-push' ? `printf '%s\\n' "$input" | ` : 'exec '}node "$tool" hook ${name} "$@"
`;
const MANAGERS = { lefthook: ['lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.lefthook.yaml'], husky: ['.husky'] };
function hookPlace(repo) {
  const root = repo.main ?? repo.top;
  for (const [name, files] of Object.entries(MANAGERS)) for (const file of files) if (existsSync(join(root, file))) return { manager: name, file };
  const path = line(root, 'config', '--get', 'core.hooksPath');
  if (path) return { manager: 'core.hooksPath', file: path };
  return { manager: null, folder: join(repo.common, 'hooks') };
}
const managerRun = name => `${RUN} hook ${name}`;
function lefthookFile() {
  // No {1}: Lefthook pastes a hook's arguments into a shell command, where a space in the path splits them.
  return ['# Written by repo-law setup. The repository\'s own lefthook file extends it.', ...HOOKS.flatMap(name => [`${name}:`, '  commands:', '    ia-repo-law:', ...(name === 'pre-push' ? ['      use_stdin: true'] : []), `      run: ${managerRun(name)}`])].join('\n') + '\n';
}
// A hook that came after this tool's, beside the one this tool moved aside: installing would lose one of them.
const hookClashes = place => (place.folder ? HOOKS : []).map(name => join(place.folder, name)).filter(path => { const text = readText(path); return text && !text.includes(MARK) && existsSync(`${path}.before-repo-law`); })
  .map(path => new Refusal('HOOK', `${path} and ${path}.before-repo-law both exist; keep one`));
function hooks(repo, action) {
  const place = hookPlace(repo);
  const state = name => {
    const text = place.folder && readText(join(place.folder, name));
    return !text ? 'absent' : text.includes(MARK) ? (text === shim(name) ? 'installed' : 'outdated') : 'foreign';
  };
  const copy = join(repo.common, 'repo-law', 'repo-law.mjs');
  if (action === 'install') {
    for (const clash of hookClashes(place)) throw clash;
    write(copy, readFileSync(SELF, 'utf8'));
    const config = readText(join(repo.top, CONFIG)) ?? (repo.main && readText(join(repo.main, CONFIG)));
    if (config) write(join(repo.common, 'repo-law', 'config.json'), config);
    if (place.folder) for (const name of HOOKS) {
      const path = join(place.folder, name);
      if (state(name) === 'foreign') renameSync(path, `${path}.before-repo-law`);
      write(path, shim(name));
      if (!WINDOWS) chmodSync(path, 0o755);
    }
  }
  if (action === 'remove' && place.folder) for (const name of HOOKS) {
    const path = join(place.folder, name), before = `${path}.before-repo-law`;
    if (!readText(path)?.includes(MARK)) continue;
    unlinkSync(path);
    if (existsSync(before)) renameSync(before, path);
  }
  const tool = readText(copy);
  return { manager: place.manager, file: place.file ?? null, hooks: place.folder ? Object.fromEntries(HOOKS.map(name => [name, state(name)])) : null, tool: tool === null ? 'absent' : sha256(tool) === sha256(readFileSync(SELF)) ? 'current' : 'outdated' };
}
export function messageProblems(message, config) {
  const text = message.split(/\r?\n/).filter(row => !row.startsWith('#')).join('\n').trim();
  const subject = text.split('\n')[0] ?? '';
  const found = [];
  if (!subject) return [['COMMIT-EMPTY', 'the commit message is empty']];
  if (/^(Merge|Revert) /.test(subject)) return forbidden(text, config, 'COMMIT-FORBIDDEN', 'the commit message');
  if (/^(fixup|squash|amend)! |^wip\b/i.test(subject)) found.push(['COMMIT-UNFINISHED', `"${subject}" is a work-in-progress subject`]);
  if (subject.length > config.commits.subjectMax) found.push(['COMMIT-SUBJECT', `the subject is ${subject.length} characters; the limit is ${config.commits.subjectMax}`]);
  if (config.commits.conventional && !/^[a-z]+(\([^)]+\))?!?: \S/.test(subject)) found.push(['COMMIT-SUBJECT', `"${subject}" does not read type(scope): summary`]);
  return found.concat(forbidden(text, config, 'COMMIT-FORBIDDEN', 'the commit message'));
}
const forbidden = (text, config, code, what) => config.commits.forbid.flatMap(pattern => { const hit = new RegExp(pattern, 'im').exec(text); return hit ? [[code, `${what} holds text this repository forbids: "${hit[0].trim().slice(0, 80)}"`]] : []; });

// The file Git hands to commit-msg. A hook manager may pass it split at a space or not at all; then it is whichever of
// the two message files Git wrote last, since `git merge` uses the other one.
function messageFile(repo, args) {
  const given = args.join(' ');
  if (given && existsSync(given) && statSync(given).isFile()) return given;
  const admin = git(repo.top, 'rev-parse', '--absolute-git-dir').trim();
  const written = ['COMMIT_EDITMSG', 'MERGE_MSG'].map(name => join(admin, name)).filter(existsSync).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return written[0] ?? refuse('MESSAGE', 'Git left no commit message to read');
}
// A fault in this tool is not a fault in the commit. Only a repository that enforces, or whose settings say so but
// cannot be read, is held up by one; and what runs after a checkout or a commit holds up nothing.
function safeHook(name, args) {
  try { return hook(name, args); } catch (error) {
    let enforce = false;
    try { enforce = /"mode"\s*:\s*"enforce"/.test(configText(repository()) ?? ''); } catch {}
    const refused = enforce && !name.startsWith('post-') && !process.env.REPO_LAW_OVERRIDE?.trim();
    say(`${refused ? 'refused' : 'let through'}: ${name} could not be checked: ${error.code ? `${error.code}: ` : ''}${error.message}`);
    return refused ? 1 : 0;
  }
}
// Hooks speak on stderr, refuse only in enforce mode, and let a person through with REPO_LAW_OVERRIDE="<why>".
function hook(name, args) {
  const repo = repository();
  const config = loadConfig(repo);
  if (!config) return 0;
  const linked = repo.main && !samePath(repo.top, repo.main);
  const guarded = protectedBranches(repo, config);
  const problems = [], notes = [];
  if (name === 'post-checkout' || name === 'post-commit') {
    if (!linked) return 0;
    const known = readLane(repo, repo.top)?.state === 'open';
    const lane = touch(repo, repo.top, known ? {} : { housing: housed(laneRoots(repo, config), repo.top) ? 'lane' : 'stray' });
    if (!known && lane.housing === 'stray') say(`this worktree is outside ${rootName(repo, config)}. It is registered in ${register(repo)}. New work belongs in a lane: ${RUN} start "<task>"`);
    return 0;
  }
  if (name === 'pre-commit') {
    const branch = line(repo.top, 'symbolic-ref', '--quiet', '--short', 'HEAD');
    if (!branch) problems.push(['DETACHED', 'HEAD is detached, so this commit would be on no branch; run git switch -c <branch> first']);
    else if (guarded.includes(branch)) problems.push(['PROTECTED', `${branch} takes changes only through a pull request`]);
    if (!linked && branch && !guarded.includes(branch)) notes.push(['MAIN-CHECKOUT', 'this is the main checkout, which other teams read; work in a lane']);
    if (linked && !housed(laneRoots(repo, config), repo.top) && readLane(repo, repo.top)?.housing !== 'in-place') notes.push(['STRAY', `this worktree is outside ${rootName(repo, config)}; ${RUN} adopt keeps it on the record`]);
    for (const row of nul(tryGit(repo.top, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { keepIndex: true }).out)) {
      if (row === config.worktrees.root || row.startsWith(config.worktrees.root + '/')) problems.push(['LANE-TRACKED', `${row} is inside the lane folder and must never be committed`]);
      const size = Number(tryGit(repo.top, ['cat-file', '-s', `:${row}`], { keepIndex: true }).out);
      if (size > config.commits.maxFileMB * 1048576) problems.push(['LARGE-FILE', `${row} is ${Math.round(size / 1048576)} MB; the limit is ${config.commits.maxFileMB} MB`]);
    }
    if (tryGit(repo.top, ['diff', '--cached', '--check'], { keepIndex: true }).out.includes('leftover conflict marker')) problems.push(['CONFLICT-MARKER', 'a staged file still holds conflict markers']);
  }
  if (name === 'commit-msg') problems.push(...messageProblems(readFileSync(messageFile(repo, args), 'utf8'), config));
  if (name === 'pre-push') for (const row of lines(readFileSync(0, 'utf8'))) {
    const [, localSha, remoteRef, remoteSha] = row.split(' ');
    const none = /^0+$/;
    const target = remoteRef.replace('refs/heads/', '');
    if (guarded.includes(target) && remoteRef.startsWith('refs/heads/')) { problems.push(['PROTECTED', `${target} takes changes only through a pull request, never a push`]); continue; }
    if (none.test(localSha)) continue;
    if (!none.test(remoteSha) && !tryGit(repo.top, ['merge-base', '--is-ancestor', remoteSha, localSha]).ok) notes.push(['REWRITE', `this push rewrites ${target}, or its remote commits are not here yet`]);
    problems.push(...rangeProblems(repo.top, [localSha, '--not', '--remotes=origin'], config));
    problems.push(...forbidden(target, config, 'BRANCH-FORBIDDEN', 'the branch name'));
  }
  const why = process.env.REPO_LAW_OVERRIDE?.trim();
  for (const [code, text] of notes) say(`${code}: ${text}`);
  for (const [code, text] of problems) say(`${config.mode === 'enforce' && !why ? 'refused' : 'would refuse'}: ${code}: ${text}`);
  if (problems.length && why) say(`let through: ${why}`);
  return problems.length && config.mode === 'enforce' && !why ? 1 : 0;
}
const say = text => process.stderr.write(`repo-law: ${text}\n`);
function rangeProblems(cwd, range, config) {
  const run = tryGit(cwd, ['log', '--format=%H%x00%ae%x00%B%x01', ...range]);
  if (!run.ok) return [['COMMITS-UNREAD', `the commits could not be read: ${run.err}`]];
  return run.out.split('\x01').map(row => row.trimStart()).filter(Boolean).flatMap(row => {
    const [commit, email, message] = row.split('\0');
    return messageProblems(message, config).concat(forbidden(email, config, 'COMMIT-AUTHOR', 'the author address')).map(([code, text]) => [code, `${commit.slice(0, 9)}: ${text}`]);
  });
}

// --------------------------------------------------------------------------------------------------------- check
function check(repo, options) {
  const root = repo.top, config = configured(repo), found = [];
  const add = (code, message, next = null) => found.push({ level: 'error', code, message, next });
  const warn = (code, message, next = null) => found.push({ level: 'warning', code, message, next });
  const step = (code, work) => { try { work(); } catch (error) { if (!(error instanceof Refusal)) throw error; add(code, error.message, error.next); } };
  const tool = readText(join(root, TOOL));
  if (!readText(join(root, CONFIG))) add('CONFIG-MISSING', `${CONFIG} is not in this checkout`, `${RUN} setup --apply`);
  if (tool === null) add('TOOL-MISSING', `${TOOL} is not in this checkout`, `${RUN} setup --apply`);
  else if (config.tool?.sha256 !== sha256(tool.replace(/\r\n/g, '\n'))) add('TOOL-CHANGED', `${TOOL} is not the copy set-up recorded`, 'run setup from the kit again; never edit the copy');
  if (!isIgnored(root, `${config.worktrees.root}/x`)) add('LANES-NOT-IGNORED', `${config.worktrees.root}/ is not in .gitignore`, `${RUN} setup --apply`);
  const trackedLanes = nul(git(root, 'ls-files', '-z', '--', config.worktrees.root));
  if (trackedLanes.length) add('LANES-TRACKED', `${trackedLanes.length} file(s) under ${config.worktrees.root}/ are committed`, `git rm -r --cached ${config.worktrees.root}`);
  step('PROJECTION', () => {
    for (const file of projection(root, config)) {
      if (file.action !== 'unchanged') add('PROJECTION-STALE', `${file.path} does not say what the records and settings say`, `${RUN} project --write`);
      if (isIgnored(root, file.path) && line(root, 'ls-files', '--error-unmatch', '--', file.path) === null) add('PROJECTION-IGNORED', `${file.path} is ignored, so no other clone or cloud agent gets the rules`, `${RUN} setup --apply`);
    }
    const size = Buffer.byteLength(readText(join(root, 'AGENTS.md')) ?? '');
    if (size > AGENTS_LIMIT) warn('AGENTS-SIZE', `AGENTS.md is ${Math.round(size / 1024)} KiB; a host that stops at ${AGENTS_LIMIT / 1024} KiB drops the end of it`);
  });
  for (const [name, reads] of [['CLAUDE.md', 'Claude Code'], ['GEMINI.md', 'Gemini CLI']]) {
    const own = (readText(join(root, name)) ?? '').replace(/^@\S+\s*$/gm, '').trim();
    if (own.length > 1500) warn('HOST-ONLY-GUIDANCE', `${name} holds ${own.length} characters only ${reads} reads`, 'move what every agent needs to AGENTS.md');
  }
  for (const file of DOOR_FILES) if (existsSync(join(root, file)) && isIgnored(root, file)) warn('DOOR-IGNORED', `${file} is ignored, so other clones and cloud agents have no IA door there`, `commit what ia host <host> --commit writes and stop ignoring ${file}`);
  if (readText(join(root, WORKFLOW))?.replace(/\r\n/g, '\n') !== workflow(root, config)) add('CI-STALE', `${WORKFLOW} is missing or does not match the settings`, `${RUN} ci --write`);
  for (const [code, message, next, local] of versionsOf(root).problems) (local ? warn : add)(code, message, next ?? null);
  let range = options.range ?? null, event = null;
  if (options.ci) {
    try { event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')); } catch {}
    if (event?.pull_request) range = `${event.pull_request.base.sha}..${event.pull_request.head.sha}`;
    else if (event?.before && !/^0+$/.test(event.before)) range = null; // a push to the default branch was judged in its pull request
    else if (!event && !range) add('CI-EVENT', 'GITHUB_EVENT_PATH could not be read, so no commit was checked');
  }
  if (range) for (const [code, message] of rangeProblems(root, [range], config)) add(code, message);
  if (event?.pull_request) {
    const { title, body, draft, head } = event.pull_request;
    const text = withoutComments(body ?? '');
    if (/(…|\.\.\.)\s*$/.test(title)) add('PR-TITLE', 'the title is cut short; write the whole sentence');
    for (const [code, message] of [...forbidden(title, config, 'PR-FORBIDDEN', 'the title'), ...forbidden(text, config, 'PR-FORBIDDEN', 'the description'), ...forbidden(head.ref, config, 'BRANCH-FORBIDDEN', 'the branch name')]) add(code, message);
    if (!draft && !text.trim()) add('PR-BODY', 'the description is empty; say what changed and what you ran');
    for (const section of config.pullRequests.sections) if (!draft && !new RegExp(`^#+\\s*${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n+\\s*[^#\\s]`, 'im').test(text)) add('PR-SECTION', `the description has nothing under "${section}"`);
  }
  if (!options.ci) {
    const state = hooks(repo, 'status');
    if (state.tool !== 'current' || (state.hooks && Object.values(state.hooks).some(value => value !== 'installed'))) warn('HOOKS', 'this clone\'s Git hooks are missing or older than the tool', `${RUN} hooks install`);
    for (const lane of survey(repo, config, { fetched: null })) if (lane.housing === 'stray') warn('STRAY', `${lane.path} is outside ${rootName(repo, config)}${lane.lane ? '' : ' and unregistered'}`, `${RUN} lanes`);
    const cli = globalCli();
    if (cli && !cli.handoff) warn('GLOBAL-CLI', `the ia on PATH${cli.version ? ` is ${cli.version} and` : ''} answers with its own version here`, 'set IA_ALLOW_HANDOFF=1 for your user, so it runs each repository\'s pinned copy');
  }
  return found;
}

// --------------------------------------------------------------------------------------------------------- setup
function setup(repo, options) {
  const root = repo.top;
  const existing = readText(join(root, CONFIG));
  const raw = existing ? JSON.parse(existing) : { format: 1 };
  if (options.mode) raw.mode = options.mode; else raw.mode ??= DEFAULTS.mode;
  if (options.hosts) raw.hosts = options.hosts.split(',').filter(Boolean);
  raw.base ??= baseBranch(root);
  const source = readFileSync(SELF, 'utf8').replace(/\r\n/g, '\n');
  // A repository that vendors its distributions restores them from there, with no registry to reach.
  if (!raw.ci?.catalog && existsSync(join(root, 'vendor/ia/catalog.json'))) raw.ci = { ...raw.ci, catalog: 'vendor/ia/catalog.json' };
  raw.tool = { version: VERSION, sha256: sha256(source) };
  const config = parseConfig(JSON.stringify(raw));
  // What stops: the rules cannot be projected, or a hook would be lost; then nothing is written. What only advises: a
  // choice this person made, or a line they must add to a file that is theirs; the rest is written all the same.
  const plan = [], conflicts = [];
  const stop = ({ code, message, next }) => conflicts.push({ code, stops: true, message, next });
  const advise = (code, message, next = null) => conflicts.push({ code: `REPO-LAW-${code}`, stops: false, message, next });
  const add = (path, after) => { const before = readText(join(root, path)); if (before?.replace(/\r\n/g, '\n') !== after.replace(/\r\n/g, '\n')) plan.push({ path, action: before === null ? 'create' : 'update', after }); };
  add(CONFIG, json(raw));
  add(TOOL, source);
  // The copy's digest is over LF bytes, so no checkout may rewrite its line endings.
  add(`${FOLDER}/.gitattributes`, '* text eol=lf\n');
  let ignore = readText(join(root, '.gitignore')) ?? '';
  const eol = /\r\n/.test(ignore) ? '\r\n' : '\n';
  const rows = ignore.split(/\r?\n/);
  if (!rows.some(row => [`/${config.worktrees.root}/`, `${config.worktrees.root}/`, `/${config.worktrees.root}`, config.worktrees.root].includes(row.trim())))
    ignore = `${ignore.replace(/\s*$/, '')}${ignore.trim() ? eol + eol : ''}# Agent worktrees (repo law): one folder per task, never committed.${eol}/${config.worktrees.root}/${eol}`;
  const files = [];
  try { files.push(...projection(root, config)); } catch (error) { if (!(error instanceof Refusal)) throw error; stop(error); }
  for (const name of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']) {
    if (!files.some(file => file.path === name) || !ignore.split(/\r?\n/).some(row => [`/${name}`, name].includes(row.trim()))) continue;
    if (options['keep-agents-ignored']) advise('IGNORED', `${name} stays ignored, so the rules reach only this machine`);
    else ignore = ignore.split(/\r?\n/).filter(row => ![`/${name}`, name].includes(row.trim())).join(eol);
  }
  add('.gitignore', ignore);
  for (const file of files) if (file.action !== 'unchanged') plan.push({ path: file.path, action: file.action, after: file.after });
  // The workflow reads the pin and the lockfile, which set-up never changes, so it can be planned before it is written.
  add(WORKFLOW, workflow(root, config));
  const place = hookPlace(repo);
  if (place.manager === 'lefthook') {
    add(`${FOLDER}/lefthook.yml`, lefthookFile());
    const text = readText(join(root, place.file));
    if (!text.includes(`${FOLDER}/lefthook.yml`)) {
      if (/^extends:/m.test(text)) advise('LEFTHOOK', `${place.file} already has an extends list`, `add ${FOLDER}/lefthook.yml to it`);
      else add(place.file, `extends:\n  - ${FOLDER}/lefthook.yml\n\n${text}`);
    }
  } else if (place.manager) advise('HOOK-MANAGER', `${place.manager} (${place.file}) owns this repository's hooks`, `call "${RUN} hook <name>" from its ${HOOKS.join(', ')}`);
  hookClashes(place).forEach(stop);
  const applied = Boolean(options.apply) && !conflicts.some(c => c.stops);
  if (applied) {
    for (const file of plan) write(join(root, file.path), file.after);
    if (place.manager !== 'husky') hooks(repo, 'install');
  }
  return { applied, mode: config.mode, files: plan.map(({ path, action }) => ({ path, action })), hooks: place.manager ?? 'this clone\'s .git/hooks', conflicts };
}

// ------------------------------------------------------------------------------------------------------- command
const FLAGS = {
  setup: { apply: 0, mode: 1, hosts: 1, 'keep-agents-ignored': 0, json: 0 }, start: { branch: 1, base: 1, paths: 1, agent: 1, session: 1, 'no-fetch': 0, json: 0 },
  adopt: { task: 1, agent: 1, session: 1, json: 0 }, lanes: { json: 0, fetch: 0 }, finish: { done: 1, archive: 0, apply: 0, json: 0 }, sweep: { archive: 0, apply: 0, plan: 1, json: 0 },
  project: { write: 0, json: 0 }, ci: { write: 0, json: 0 }, versions: { sync: 0, all: 0, json: 0 }, hooks: { json: 0 }, check: { ci: 0, range: 1, json: 0 },
};
function parse(command, argv) {
  const options = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { rest.push(arg); continue; }
    const [name, inline] = arg.slice(2).split(/=(.*)/s);
    const takes = FLAGS[command][name];
    if (takes === undefined) usage(`${command} has no --${name}`);
    if (!takes) options[name] = true;
    else { options[name] = inline ?? argv[++i]; if (options[name] === undefined) usage(`--${name} needs a value`); }
  }
  return { options, rest };
}
function usage(message) { throw Object.assign(new Error(message), { usage: true }); }
const print = text => process.stdout.write(text + '\n');
function printLane(found) {
  const who = found.lane ? `${found.lane.agent ?? 'unknown host'}${found.lane.task ? `, "${found.lane.task}"` : ''}, last seen ${found.lane.seenAt?.slice(0, 16)}Z` : 'not registered';
  print(`${found.housing ? `[${found.housing}] ` : ''}${found.path}`);
  print(`  ${found.branch ?? 'detached HEAD'} at ${found.head?.slice(0, 9)}; ${found.landed ? 'its work is in the default branch' : found.pushed?.length ? `pushed (${found.pushed[0]})` : 'not on the remote'}; ${who}`);
  for (const { code, message } of found.blocks) print(`  holds: ${code}: ${message}`);
  for (const note of found.notes) print(`  note: ${note}`);
}
function main(argv) {
  const [command, ...args] = argv;
  if (!command || command === '--help' || command === 'help') { print(readFileSync(SELF, 'utf8').split('\n').slice(1, 20).map(row => row.replace(/^\/\/ ?/, '')).join('\n')); return command ? 0 : 2; }
  if (command === '--version') { print(VERSION); return 0; }
  if (command === 'hook') return HOOKS.includes(args[0]) ? safeHook(args[0], args.slice(1)) : usage(`no hook is called ${args[0]}`);
  if (!FLAGS[command]) usage(`no command is called ${command}`);
  const { options, rest } = parse(command, args);
  const repo = repository();
  const out = (value, text) => { if (options.json) print(JSON.stringify(value, null, 2)); else text(); };
  if (command === 'setup') {
    const result = setup(repo, options);
    out(result, () => {
      const stopped = result.conflicts.some(c => c.stops);
      print(`${result.applied ? 'Wrote' : stopped ? 'Would write, once nothing stops it' : 'Would write'} (${result.mode} mode):`);
      for (const file of result.files) print(`  ${file.action} ${file.path}`);
      if (!result.files.length) print('  nothing; every file is in step');
      print(`Hooks: ${result.hooks}`);
      for (const c of result.conflicts) print(`${c.stops ? 'Stops set-up' : 'Yours to settle'}: ${c.message}${c.next ? `. Next: ${c.next}` : ''}`);
      if (stopped) print(`Nothing was written and no hook was installed${options.apply ? '' : ', and --apply would stop here too'}. Settle what stops set-up, then run it again.`);
      else if (!result.applied) print('Nothing was written. Add --apply to write it.');
    });
    return result.conflicts.length ? 1 : 0;
  }
  if (command === 'hooks') {
    const action = rest[0] ?? 'status';
    if (!['install', 'status', 'remove'].includes(action)) usage('hooks takes install, status or remove');
    const result = hooks(repo, action);
    out(result, () => print(result.hooks ? Object.entries(result.hooks).map(([k, v]) => `${k}: ${v}`).join('\n') + `\ntool copy: ${result.tool}` : `${result.manager} (${result.file}) runs the hooks; tool copy: ${result.tool}`));
    return 0;
  }
  if (command === 'versions') {
    if (options.sync) { const files = syncDoors(repo.top); print(files.length ? `Set to the pin: ${files.join(', ')}` : 'Every door entry already equals the pin.'); return 0; }
    const roots = options.all ? tracked().map(row => row.root) : [repo.top];
    const result = { global: globalCli(), workspaces: roots.map(root => ({ root, ...(existsSync(join(root, '.ia', 'src')) || samePath(root, repo.top) ? versionsOf(root) : { missing: true, rows: [], problems: [['VERSION-MISSING', 'no IA workspace is there now']] }) })) };
    out(result, () => {
      print(result.global ? `ia on PATH: ${result.global.version ?? 'unknown version'} (${result.global.path}); ${result.global.handoff ? 'hands over to each repository\'s pin' : 'answers itself: set IA_ALLOW_HANDOFF=1 for your user'}` : 'ia on PATH: none');
      if (options.all && !roots.length) print('No workspace is tracked. ia workspaces find <folder> --apply lists yours once.');
      for (const w of result.workspaces) { print(`${w.root}: ${w.pin ?? 'no pin'}`); for (const [code, message] of w.problems) print(`  ${code}: ${message}`); }
    });
    return result.workspaces.some(w => w.problems.length) ? 1 : 0;
  }
  if (command === 'check') {
    const found = check(repo, options), errors = found.filter(f => f.level === 'error');
    // While a repository only observes, its pipeline shows what it would refuse and stays green.
    const watching = options.ci && errors.length > 0 && loadConfig(repo)?.mode === 'observe';
    out({ ok: !errors.length, findings: found }, () => {
      for (const f of found) {
        print(`${f.level}: ${f.code}: ${f.message}${f.next ? ` -> ${f.next}` : ''}`);
        if (options.ci) print(`::${watching ? 'warning' : f.level} title=${f.code}::${f.message.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
      }
      print(`${errors.length} error(s), ${found.length - errors.length} warning(s)${watching ? '; observe mode reports them and passes' : ''}`);
    });
    return errors.length && !watching ? 1 : 0;
  }
  const config = configured(repo);
  if (command === 'start') {
    const lane = start(repo, config, rest.join(' ') || usage('start needs the task in a few words'), options);
    out(lane, () => {
      print(lane.path);
      print(`  branch ${lane.branch} from ${lane.base} (${lane.baseCommit.slice(0, 9)})${lane.copied.length ? `; copied ${lane.copied.length} file(s) from .worktreeinclude` : ''}`);
      if (lane.coordination) print(`  coordination: ${lane.coordination.state}${lane.coordination.reason ? ` (${lane.coordination.reason})` : ''}`);
      for (const o of lane.overlapping) print(`  overlaps "${o.task}" (${o.agent ?? 'unknown host'}) on ${o.paths.join(', ')}: agree who writes first`);
      print('  Work only in that folder.');
    });
    return 0;
  }
  if (command === 'adopt') { const lane = adopt(repo, config, resolve(rest[0] ?? '.'), options); out(lane, () => print(`Registered ${lane.path} (${lane.housing}).`)); return 0; }
  if (command === 'lanes') {
    const found = survey(repo, config, { fetched: options.fetch ? askRemote(repo) : null });
    for (const f of found) if (!options.fetch) f.blocks = f.blocks.filter(b => b.code !== 'REMOTE-UNKNOWN');
    const lost = vanished(repo);
    out({ lanes: found, vanished: lost }, () => {
      if (!found.length) print('No worktree but the main checkout.');
      found.forEach(printLane);
      for (const lane of lost) print(`[gone] ${lane.path} (last used by ${lane.agent ?? 'an unknown host'}); its last commit ${lane.head?.slice(0, 9)} is ${lane.onRemote ? 'on the remote' : 'NOT on the remote (git branch <name> ' + lane.head + ' keeps it)'}`);
    });
    return 0;
  }
  if (command === 'finish') {
    const tree = find(repo, rest[0]);
    if (!repo.main) refuse('BARE', 'the main repository is bare');
    const at = { fetched: askRemote(repo), done: options.done, archive: options.archive };
    const result = options.apply ? remove(repo, config, tree, at) : inspect(repo, config, tree, at);
    out(result, () => {
      printLane(result);
      if (result.removed) print(`Closed.${result.receipt?.branchRemoved ? ' Its local branch is gone too; the remote branch is untouched.' : ''}${result.receipt?.kept ? ` Kept: ${result.receipt.kept}` : ''}`);
      else if (result.blocks.length) print('Nothing was removed.');
      else print('Nothing holds it. Add --apply to close it.');
    });
    return result.blocks.length ? 1 : 0;
  }
  if (command === 'project') {
    const files = projection(repo.top, config);
    if (options.write) for (const file of files) if (file.action !== 'unchanged') write(join(repo.top, file.path), file.after);
    out(files.map(({ path, action }) => ({ path, action })), () => files.forEach(f => print(`${f.path}: ${f.action}${options.write || f.action === 'unchanged' ? '' : ' (not written; add --write)'}`)));
    return 0;
  }
  if (command === 'ci') {
    const text = workflow(repo.top, config);
    if (options.write) { write(join(repo.top, WORKFLOW), text); print(`Wrote ${WORKFLOW}`); } else print(text);
    return 0;
  }
  if (command === 'sweep') {
    const at = { fetched: askRemote(repo), archive: options.archive, batch: true };
    const found = survey(repo, config, at);
    const ready = found.filter(f => !f.blocks.length);
    const digest = sha256(ready.map(f => `${f.path}\0${f.head}\0${f.keep.join(',')}`).join('\n')).slice(0, 12);
    if (options.apply && options.plan !== digest) refuse('PLAN', options.plan ? 'the worktrees changed since that plan' : 'a sweep closes many lanes, so it needs the plan a person agreed to', `${RUN} sweep, then --apply --plan <digest>`);
    const results = options.apply ? ready.map(f => remove(repo, config, repo.trees.find(t => samePath(real(t.path), f.path)) ?? f, at)) : [];
    out({ plan: digest, ready: ready.map(f => f.path), held: found.filter(f => f.blocks.length), results }, () => {
      found.forEach(printLane);
      if (options.apply) print(`Closed ${results.filter(r => r.removed).length} of ${ready.length}.`);
      else print(`${ready.length} can go, ${found.length - ready.length} stay.${!ready.length ? '' : ` To close the ${ready.length}: ${RUN} sweep${options.archive ? ' --archive' : ''} --apply --plan ${digest}`}`);
    });
    return results.some(r => !r.removed) ? 1 : 0;
  }
  return 2;
}

if (process.argv[1] && samePath(real(process.argv[1]), real(SELF))) {
  process.stdout.on('error', error => { if (error.code === 'EPIPE') process.exit(0); throw error; }); // piped into head
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) {
    if (error.usage) { process.stderr.write(`repo-law: ${error.message}\nrepo-law --help lists the commands\n`); process.exitCode = 2; }
    else if (error instanceof Refusal) { process.stderr.write(`repo-law: ${error.code}: ${error.message}${error.next ? `\n  next: ${error.next}` : ''}\n`); process.exitCode = 1; }
    else throw error;
  }
}
