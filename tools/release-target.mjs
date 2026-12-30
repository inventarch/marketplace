// Which main commit a release may take, and whether everything it names is there (decision public-automatic-releases).
//   node tools/release-target.mjs select <base ref> <main ref>   the newest main commit after the last release whose push
//                                                                passed every gate, or nothing
//   node tools/release-target.mjs ready                          what the checked-out release still lacks, as JSON
// Built-ins only, as tools/release.mjs. Exit 0 with an answer, 1 on a refusal.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lastRelease, plugins } from './release.mjs';

const fullSha = /^[0-9a-f]{40}$/;
const REGISTRY = 'https://registry.npmjs.org';
const MAX_CANDIDATES = 30;

// Main's first-parent commits after the last released one, newest first. A release never goes back: a main that does not
// contain the last released commit is refused.
export function candidates(root, base, head) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const { source } = lastRelease(root, base);
  const history = git('rev-list', '--first-parent', head).split('\n');
  const at = history.indexOf(source);
  if (at < 0) throw new Error(`The last released commit ${source} is not on ${head}`);
  return history.slice(0, at);
}

export async function select(root, base, head, api) {
  for (const sha of candidates(root, base, head).slice(0, MAX_CANDIDATES)) if (await gateState(sha, api) === 'success') return sha;
  return null;
}

// The npm versions and sign-in endpoints the plugins name. `packages` a workflow can publish are told apart from the rest.
export function requirements(root) {
  const json = rel => JSON.parse(readFileSync(join(root, rel), 'utf8'));
  const cli = json('sources.lock.json').released.cli;
  const kits = json('plugins/ia/config/public-kits.json');
  const endpoints = new Set();
  for (const plugin of plugins(root)) {
    let servers = {};
    try { servers = json(`plugins/${plugin}/.mcp.json`).mcpServers; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // An address may name a plugin option (${user_config.<option>}). Its default is what a person who chose nothing uses.
    const option = (_, name) => {
      const value = json(`plugins/${plugin}/.claude-plugin/plugin.json`).userConfig?.[name]?.default;
      if (typeof value !== 'string') throw new Error(`plugins/${plugin} names the option ${name} in an address, but gives it no default`);
      return value;
    };
    for (const server of Object.values(servers)) if (server.type === 'http') endpoints.add(server.url.replace(/\$\{user_config\.(\w+)\}/g, option));
  }
  return { packages: [['@inventarch/cli', cli], ['@inventarch/mcp-door', cli], [kits.package, kits.version]], publicKits: kits.package, endpoints: [...endpoints] };
}

const INITIALIZE = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'release-check', version: '1' } } });

async function attempt(call, accept, wait) {
  let last = 'no answer';
  for (let i = 0; i < 3; i++) {
    if (i) await wait(i * 2000);
    try {
      const { status } = await call();
      if (accept(status)) return null;
      last = `HTTP ${status}`;
      if (status === 404) return last;
    } catch (error) { last = error.cause?.code ?? error.name; }
  }
  return last;
}

// An MCP endpoint is live when it answers initialize: 200, or 401 when it asks for a sign-in. A page that loads is not enough.
export async function ready(root, { fetchImpl = fetch, wait = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  const needs = requirements(root);
  const blocked = [];
  let publishKits = false;
  await Promise.all([
    ...needs.packages.map(async ([name, version]) => {
      const why = await attempt(() => fetchImpl(`${REGISTRY}/${name}/${version}`, { signal: AbortSignal.timeout(15_000) }), s => s === 200, wait);
      if (why === 'HTTP 404' && name === needs.publicKits) publishKits = true;
      else if (why) blocked.push(`${name}@${version} is not on npm (${why})`);
    }),
    ...needs.endpoints.map(async url => {
      const why = await attempt(() => fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: INITIALIZE, redirect: 'manual', signal: AbortSignal.timeout(15_000) }), s => s === 200 || s === 401, wait);
      if (why) blocked.push(`${url} does not answer as an MCP server (${why})`);
    }),
  ]);
  return { ready: !blocked.length && !publishKits, publishKits: publishKits && !blocked.length, blocked: blocked.sort() };
}

export function qualifiedJobs(jobs) {
  const platforms = ['ubuntu-latest', 'windows-latest', 'macos-latest'];
  return platforms.every(os => ['Gates', 'Native verified'].every(check => {
    const matches = jobs.filter(job => job.name === check + ' (' + os + ')');
    return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
  }));
}

export async function gateState(target, api) {
  if (!fullSha.test(target)) throw new Error('Invalid qualification SHA');
  const query = 'actions/workflows/gates.yml/runs?head_sha=' + target + '&branch=main&event=push&per_page=100';
  const { workflow_runs: runs } = await api(query);
  const exact = runs.filter(run => run.head_sha === target && run.head_branch === 'main' && run.event === 'push');
  for (const run of exact.filter(run => run.status === 'completed' && run.conclusion === 'success')) {
    const { jobs, total_count: count } = await api('actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
    if (jobs.length === count && qualifiedJobs(jobs)) return 'success';
  }
  if (exact.some(run => run.status !== 'completed')) return 'running';
  return exact.length ? 'failed' : 'absent';
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/' + path], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  if (mode === 'select' && args.length === 2) {
    const sha = await select(process.cwd(), args[0], args[1], api);
    if (sha) console.log(sha);
    return;
  }
  if (mode === 'ready' && args.length === 0) {
    console.log(JSON.stringify(await ready(process.cwd())));
    return;
  }
  throw new Error('usage: release-target.mjs select <base ref> <main ref> | ready');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
