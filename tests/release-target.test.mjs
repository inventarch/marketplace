import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { candidates, gateState, qualifiedJobs, ready, requirements, select } from '../tools/release-target.mjs';

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'release-target-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--quiet', '--initial-branch=main');
  const commit = name => { git('add', '.'); git('commit', '--quiet', '--allow-empty', '-m', name); return git('rev-parse', 'HEAD'); };
  return { root, git, commit };
}
const write = (root, file, content) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), typeof content === 'string' ? content : JSON.stringify(content)); };
const passed = ['ubuntu-latest', 'windows-latest', 'macos-latest'].flatMap(os =>
  ['Gates', 'Native verified'].map(check => ({ name: `${check} (${os})`, status: 'completed', conclusion: 'success' })));

test('select takes the newest qualified main commit, and never one at or before the last release', async t => {
  const { root, git, commit } = repository(t);
  commit('one');
  git('tag', 'ia-v1.0.0');
  const two = commit('two'), three = commit('three'), four = commit('four');
  const api = ok => async path => {
    const sha = path.match(/head_sha=([0-9a-f]{40})/)?.[1];
    if (!sha) return { jobs: passed, total_count: passed.length };
    return { workflow_runs: [{ head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: ok.includes(sha) ? 'success' : 'failure', id: 1, run_attempt: 1 }] };
  };
  assert.deepEqual(candidates(root, 'ia-v1.0.0', 'main'), [four, three, two]);
  assert.equal(await select(root, 'ia-v1.0.0', 'main', api([two, three])), three);
  assert.equal(await select(root, 'ia-v1.0.0', 'main', api([])), null);
  // stable holds a stamped commit whose last parent is the main commit it released.
  write(root, 'releases/latest.json', '{}');
  git('add', '.');
  git('branch', 'stable', git('commit-tree', git('write-tree'), '-p', git('rev-parse', 'ia-v1.0.0'), '-p', three, '-m', 'Release'));
  assert.deepEqual(candidates(root, 'stable', 'main'), [four]);
  assert.equal(await select(root, 'stable', 'main', api([two, three])), null);
  git('checkout', '--quiet', '--force', '-b', 'side', two);
  assert.throws(() => candidates(root, 'stable', 'side'), /is not on side/);
});

test('ready names what a release lacks, and asks for a publish only when that is all it lacks', async t => {
  const root = mkdtempSync(join(tmpdir(), 'release-ready-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, '.claude-plugin/marketplace.json', { plugins: [{ name: 'ia' }] });
  write(root, 'sources.lock.json', { released: { cli: '3.0.0' } });
  write(root, 'plugins/ia/config/public-kits.json', { package: '@inventarch/public-kits', version: '2.0.0' });
  write(root, 'plugins/ia/.mcp.json', { mcpServers: { ia: { command: 'node' }, account: { type: 'http', url: 'https://api.example.invalid/mcp' } } });
  assert.deepEqual(requirements(root).endpoints, ['https://api.example.invalid/mcp']);
  // An address that comes from a plugin option is checked at the option's default.
  write(root, 'plugins/ia/.mcp.json', { mcpServers: { account: { type: 'http', url: '${user_config.server}/mcp' } } });
  write(root, 'plugins/ia/.claude-plugin/plugin.json', { version: '1.0.0', userConfig: { server: { type: 'string', default: 'https://api.example.invalid' } } });
  assert.deepEqual(requirements(root).endpoints, ['https://api.example.invalid/mcp']);
  write(root, 'plugins/ia/.claude-plugin/plugin.json', { version: '1.0.0', userConfig: { server: { type: 'string' } } });
  assert.throws(() => requirements(root), /gives it no default/);
  write(root, 'plugins/ia/.mcp.json', { mcpServers: { ia: { command: 'node' }, account: { type: 'http', url: 'https://api.example.invalid/mcp' } } });
  const kits = 'https://registry.npmjs.org/@inventarch/public-kits/2.0.0';
  const mcp = 'https://api.example.invalid/mcp';
  const answer = async (statuses, calls = []) => ready(root, {
    wait: async () => {},
    fetchImpl: async (url, init) => {
      calls.push(url);
      if (url === mcp) assert.equal(JSON.parse(init.body).method, 'initialize');
      const status = [statuses[url] ?? (url === mcp ? 401 : 200)].flat();
      const next = status[Math.min(calls.filter(c => c === url).length, status.length) - 1];
      if (next === 'down') throw new TypeError('fetch failed');
      return { status: next };
    },
  });
  assert.deepEqual(await answer({}), { ready: true, publishKits: false, blocked: [] });
  assert.deepEqual(await answer({ [mcp]: ['down', 503, 200] }), { ready: true, publishKits: false, blocked: [] });
  assert.deepEqual(await answer({ [kits]: 404 }), { ready: false, publishKits: true, blocked: [] });
  const both = await answer({ [kits]: 404, [mcp]: 404 });
  assert.equal(both.ready, false);
  assert.equal(both.publishKits, false);
  assert.match(both.blocked.join(), /api\.example\.invalid\/mcp does not answer as an MCP server \(HTTP 404\)/);
  assert.equal((await answer({ [mcp]: 302 })).ready, false, 'a redirect to a page is not an MCP server');
  // npm being unreachable is not the same as the version being absent, so nothing is published on that account.
  assert.deepEqual((await answer({ [kits]: 503 })).publishKits, false);
});

test('an exact successful push still needs completed gates and native verification for all three platforms', () => {
  const jobs = ['ubuntu-latest','macos-latest','windows-latest'].flatMap(os =>
    ['Gates','Native verified'].map(check => ({ name:check+' ('+os+')',status:'completed',conclusion:'success' })));
  assert.equal(qualifiedJobs(jobs), true);
  assert.equal(qualifiedJobs(jobs.slice(1)), false);
  assert.equal(qualifiedJobs([...jobs, jobs[0]]), false);
  assert.equal(qualifiedJobs(jobs.map((v,i)=>i===0?{...v,conclusion:'skipped'}:v)), false);
});

test('qualification reads only jobs from a completed main push for the exact SHA and attempt', async () => {
  const sha = 'a'.repeat(40);
  const exact = {head_sha:sha,head_branch:'main',event:'push',status:'completed',conclusion:'success',id:41,run_attempt:2};
  const jobs = ['ubuntu-latest','windows-latest','macos-latest'].flatMap(os =>
    ['Gates','Native verified'].map(check => ({name:check+' ('+os+')',status:'completed',conclusion:'success'})));
  const check = (runs, count = jobs.length) => gateState(sha, async path => {
    if (path.includes('/workflows/gates.yml/')) return {workflow_runs:runs};
    assert.equal(path, 'actions/runs/41/attempts/2/jobs?per_page=100');
    return {jobs,total_count:count};
  });
  assert.equal(await check([exact]), 'success');
  assert.equal(await check([{...exact,event:'workflow_dispatch'}]), 'absent');
  assert.equal(await check([{...exact,head_sha:'b'.repeat(40)}]), 'absent');
  assert.equal(await check([{...exact,head_branch:'feature'}]), 'absent');
  assert.equal(await check([{...exact,status:'in_progress',conclusion:null}]), 'running');
  assert.equal(await check([exact], 101), 'failed');
});
