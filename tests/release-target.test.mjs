import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gateState, planTags, qualifiedJobs } from '../tools/release-target.mjs';

test('delayed recovery uses the corrected ancestor and refuses different shipped bytes under the same version', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-target-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('config', 'core.autocrlf', 'false');
  const write = (file, content) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), content); };
  const commit = name => { git('add', '.'); git('commit', '--quiet', '-m', name); return git('rev-parse', 'HEAD'); };
  const tag = 'ia-v1.8.0';
  write('plugins/ia/tool.mjs', 'version one\n');
  const before = commit('before release');
  write('releases/changesets/ia-1.8.0.json', JSON.stringify({plugin:'ia',version:'1.8.0'}));
  write('export-selection.json', JSON.stringify({files:[{path:'plugins/ia/tool.mjs'}]}));
  const released = commit('record release');
  write('plugins/ia/tests/fixture.mjs', 'correct test setup\n');
  const fixed = commit('qualify identical release contents');
  write('plugins/ia/tool.mjs', 'unreleased change\n');
  const later = commit('change shipped bytes without changing the old selection file');
  assert.deepEqual(planTags(root, later, fixed, tag), [tag]);
  assert.deepEqual(planTags(root, later, released, ''), [tag]);
  assert.deepEqual(planTags(root, later, later, ''), []);
  assert.throws(() => planTags(root, later, later, tag), /shipp/i);
  assert.throws(() => planTags(root, later, before, tag), /precede|absent|record/i);
  git('checkout', '--quiet', '--detach', released);
  write('only-on-side', 'branch\n');
  const side = commit('side branch');
  assert.throws(() => planTags(root, later, side, tag), /first.parent/i);
  git('tag', tag, released);
  assert.throws(() => planTags(root, later, fixed, tag), /Existing tag/);
  assert.deepEqual(planTags(root, later, released, tag), [tag]);
  assert.equal(git('rev-parse', 'refs/tags/'+tag), released);
  assert.deepEqual(planTags(root, later, released, ''), [tag], 'retry can finish a release after the tag was created');
  assert.deepEqual(planTags(root, later, later, ''), [], 'old tags do not become due on unrelated pushes');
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
