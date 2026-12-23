// The repo-law tool (kits/ia-repo-law) on real Git repositories in a temporary folder, with its own IA home. Every
// teardown case checks both sides: what it refuses, and that a refusal leaves every byte where it was.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handsOver, messageProblems, pnpmLocked, repoId, slugOf, withoutComments } from '../kits/ia-repo-law/scripts/repo-law.mjs';

const TOOL = fileURLToPath(new URL('../kits/ia-repo-law/scripts/repo-law.mjs', import.meta.url));
const COPY = '.ia/repo-law/repo-law.mjs';
const made = [];
after(() => { for (const path of made) rmSync(path, { recursive: true, force: true, maxRetries: 5 }); });

const cleaned = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|IA_|CLAUDE|CODEX_|CURSOR_|GEMINI_|REPO_LAW_)/i.test(key)));
function world({ files = {}, mode = 'enforce', config = {}, name = 'repo-law-' } = {}) {
  // .native, because a Windows temporary folder can carry an 8.3 name that only the native call spells out.
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), name)));
  made.push(folder);
  const env = {
    ...cleaned, IA_HOME: join(folder, 'home'), IA_SESSION_ID: 'session-one', IA_AGENT: 'agent-one', GIT_CONFIG_GLOBAL: join(folder, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  writeFileSync(join(folder, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
  const run = (cwd, program, args, extra = {}) => {
    const done = spawnSync(program, args, { cwd, env: { ...env, ...extra }, encoding: 'utf8' });
    return { status: done.status, out: done.stdout, err: done.stderr };
  };
  const main = join(folder, 'repo');
  const git = (cwd, ...args) => { const done = run(cwd, 'git', args, { REPO_LAW_OVERRIDE: 'test set-up' }); assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.err}`); return done.out.trim(); };
  run(folder, 'git', ['init', '--quiet', '--bare', 'origin.git']);
  run(folder, 'git', ['clone', '--quiet', 'origin.git', 'repo']);
  const put = (cwd, all) => { for (const [path, text] of Object.entries(all)) { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), text); } };
  put(main, { 'a.txt': 'one\n', '.gitignore': 'node_modules/\nSaved/\n.env\n', ...files });
  git(main, 'add', '-A'); git(main, 'commit', '--quiet', '-m', 'first'); git(main, 'push', '--quiet', '-u', 'origin', 'HEAD:main'); git(main, 'remote', 'set-head', 'origin', 'main');
  const law = (cwd, ...args) => run(cwd, process.execPath, [TOOL, ...args]);
  const result = law(main, 'setup', '--apply', '--mode', mode);
  if (Object.keys(config).length) {
    const path = join(main, '.ia/repo-law/config.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...config }));
    law(main, 'setup', '--apply'); law(main, 'project', '--write'); law(main, 'ci', '--write');
  }
  // --allow-empty, because a set-up that stops writes nothing to commit.
  git(main, 'add', '-A'); git(main, 'commit', '--quiet', '--allow-empty', '-m', 'adopt'); git(main, 'push', '--quiet', 'origin', 'HEAD:main');
  const lane = task => { const done = law(main, 'start', task, '--json'); assert.equal(done.status, 0, done.err); return JSON.parse(done.out).path; };
  const commit = (path, all, message = 'work') => { put(path, all); git(path, 'add', '-A'); git(path, 'commit', '--quiet', '-m', message); };
  const finish = (name, ...args) => { const done = law(main, 'finish', name, '--json', ...args); return { status: done.status, err: done.err, ...(done.out ? JSON.parse(done.out) : {}) }; };
  const codes = found => found.blocks.map(b => b.code).sort();
  return { folder, env, main, run, git, put, law, setup: result, lane, commit, finish, codes, home: env.IA_HOME };
}

test('set-up previews first, then a clean check passes, and a second set-up changes nothing', () => {
  const w = world();
  assert.equal(w.setup.status, 0, w.setup.err);
  assert.equal(w.law(w.main, 'check').status, 0, w.law(w.main, 'check').out);
  assert.deepEqual(JSON.parse(w.law(w.main, 'setup', '--json').out).files, []);
  assert.equal(readFileSync(join(w.main, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  assert.match(w.law(w.main, 'check').out, /^0 error/m);
});

test('a lane starts in .worktrees on an untracked branch and is on record in the IA home', () => {
  const w = world({ files: { '.worktreeinclude': '.env\n' } });
  w.put(w.main, { '.env': 'KEY=1\n' });
  const path = w.lane('Fix the snow shader');
  assert.equal(path, join(w.main, '.worktrees', 'fix-the-snow-shader'));
  assert.equal(w.git(path, 'branch', '--show-current'), 'work/fix-the-snow-shader');
  assert.notEqual(w.run(path, 'git', ['rev-parse', '--abbrev-ref', '@{upstream}']).status, 0, 'a work branch must not track main');
  assert.equal(readFileSync(join(path, '.env'), 'utf8'), 'KEY=1\n');
  assert.equal(w.git(w.main, 'status', '--porcelain'), '');
  const [folder] = readdirSync(join(w.home, 'repo-law-v1'));
  const [row] = readdirSync(join(w.home, 'repo-law-v1', folder, 'lanes')).map(name => JSON.parse(readFileSync(join(w.home, 'repo-law-v1', folder, 'lanes', name), 'utf8')));
  assert.deepEqual([row.task, row.agent, row.session, row.housing, row.state], ['Fix the snow shader', 'agent-one', 'session-one', 'lane', 'open']);
  const taken = w.law(w.main, 'start', 'fix the SNOW shader');
  assert.equal(taken.status, 1); assert.match(taken.err, /TASK-TAKEN/);
});

test('a worktree any host makes with git alone is registered and named a stray', () => {
  const w = world();
  const stray = join(w.folder, 'elsewhere');
  const added = w.run(w.main, 'git', ['worktree', 'add', '--detach', stray]);
  assert.equal(added.status, 0); assert.match(added.err, /outside \.worktrees/);
  const { lanes } = JSON.parse(w.law(w.main, 'lanes', '--json').out);
  assert.deepEqual([lanes[0].housing, lanes[0].lane.registeredBy], ['stray', 'hook']);
  w.put(stray, { 'b.txt': 'b' }); w.git(stray, 'add', '-A');
  const refused = w.run(stray, 'git', ['commit', '-m', 'lost']);
  assert.equal(refused.status, 1); assert.match(refused.err, /DETACHED/);
});

test('teardown refuses uncommitted, untracked, hidden, ignored, unpushed and unconfirmed work, and removes nothing', () => {
  const w = world();
  const path = w.lane('one');
  assert.deepEqual(w.codes(w.finish('one', '--apply')), ['NOT-STARTED']);
  w.commit(path, { 'b.txt': 'b\n' });
  assert.deepEqual(w.codes(w.finish('one', '--apply')), ['NOT-CONFIRMED', 'NOT-ON-REMOTE']);
  assert.deepEqual(w.codes(w.finish('one', '--apply', '--done', 'x')), ['NOT-ON-REMOTE'], 'a word never stands in for the remote');
  w.git(path, 'push', '--quiet', 'origin', 'HEAD');
  assert.deepEqual(w.codes(w.finish('one', '--apply')), ['NOT-CONFIRMED']);
  w.put(path, { 'a.txt': 'changed\n' });
  assert.deepEqual(w.codes(w.finish('one', '--apply', '--done', 'x')), ['UNCOMMITTED']);
  w.git(path, 'update-index', '--assume-unchanged', 'a.txt');
  assert.deepEqual(w.codes(w.finish('one', '--apply', '--done', 'x')), ['HIDDEN-CHANGES']);
  w.git(path, 'update-index', '--no-assume-unchanged', 'a.txt'); w.git(path, 'checkout', '--quiet', '--', 'a.txt');
  w.put(path, { 'new.txt': 'n' });
  assert.deepEqual(w.codes(w.finish('one', '--apply', '--done', 'x')), ['UNTRACKED']);
  rmSync(join(path, 'new.txt'));
  w.put(path, { 'Saved/run.log': 'evidence', 'node_modules/x/index.js': 'x' });
  const ignored = w.finish('one', '--apply', '--done', 'x');
  assert.deepEqual([w.codes(ignored), ignored.keep], [['IGNORED-FILES'], ['Saved/']]);
  assert.equal(readFileSync(join(path, 'Saved/run.log'), 'utf8'), 'evidence');
  assert.deepEqual(readdirSync(join(w.main, '.worktrees')), ['one']);
});

test('a finished lane closes, its ignored files are kept with digests, and only a landed branch is deleted', () => {
  const w = world();
  const path = w.lane('two');
  w.commit(path, { 'b.txt': 'b\n' }); w.git(path, 'push', '--quiet', 'origin', 'HEAD');
  w.put(path, { 'Saved/deep/run.log': 'evidence' });
  const closed = w.finish('two', '--apply', '--archive', '--done', 'the owner');
  assert.equal(closed.removed, true, JSON.stringify(closed));
  assert.equal(existsSync(path), false);
  assert.equal(readFileSync(join(closed.receipt.kept, 'files/Saved/deep/run.log'), 'utf8'), 'evidence');
  assert.equal(closed.receipt.branchRemoved, false);
  assert.equal(w.git(w.main, 'branch', '--list', 'work/two').trim(), 'work/two');
  w.put(w.main, { '.env': 'same' });
  const other = w.lane('three'); w.put(other, { '.env': 'same' });
  w.commit(other, { 'c.txt': 'c\n' }); w.git(other, 'push', '--quiet', 'origin', 'HEAD:main');
  const landed = w.finish('three', '--apply');
  assert.deepEqual([landed.removed, landed.receipt.branchRemoved], [true, true], JSON.stringify(landed));
});

test('a squash merge whose branch is gone from the remote counts as landed, and its own commits are bundled', () => {
  const w = world();
  const path = w.lane('squash');
  w.commit(path, { 'b.txt': 'b\n' }, 'first half'); w.commit(path, { 'c.txt': 'c\n' }, 'second half');
  const head = w.git(path, 'rev-parse', 'HEAD');
  w.git(w.main, 'merge', '--quiet', '--squash', 'work/squash'); w.git(w.main, 'commit', '--quiet', '-m', 'squashed'); w.git(w.main, 'push', '--quiet', 'origin', 'HEAD:main');
  const closed = w.finish('squash', '--apply');
  assert.equal(closed.removed, true, JSON.stringify(closed));
  const bundle = w.git(w.main, 'bundle', 'list-heads', join(closed.receipt.kept, 'commits.bundle'));
  assert.ok(bundle.includes(head));
});

test('commits a reset left on no branch are saved before the lane goes', () => {
  const w = world();
  const path = w.lane('reset');
  w.commit(path, { 'b.txt': 'b\n' }); w.commit(path, { 'lost.txt': 'lost\n' }, 'thrown away');
  const lost = w.git(path, 'rev-parse', 'HEAD');
  w.git(path, 'reset', '--quiet', '--hard', 'HEAD~1'); w.git(path, 'push', '--quiet', 'origin', 'HEAD');
  const closed = w.finish('reset', '--apply', '--done', 'x');
  assert.equal(closed.removed, true, JSON.stringify(closed));
  assert.deepEqual(closed.receipt.commits, [lost]);
  assert.ok(w.git(w.main, 'bundle', 'list-heads', join(closed.receipt.kept, 'commits.bundle')).includes(lost));
  assert.equal(w.git(w.main, 'for-each-ref', 'refs/repo-law'), '');
});

test('an unreachable remote, a lock, an open merge and another session each hold the lane', () => {
  const w = world();
  const path = w.lane('held');
  w.commit(path, { 'b.txt': 'b\n' }); w.git(path, 'push', '--quiet', 'origin', 'HEAD');
  w.git(w.main, 'worktree', 'lock', path);
  assert.deepEqual(w.codes(w.finish('held', '--done', 'x')), ['LOCKED']);
  w.git(w.main, 'worktree', 'unlock', path);
  const other = w.run(w.main, process.execPath, [TOOL, 'finish', 'held', '--done', 'x', '--json'], { IA_SESSION_ID: 'session-two' });
  assert.deepEqual(JSON.parse(other.out).blocks.map(b => b.code), ['ACTIVE']);
  writeFileSync(join(w.git(path, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), w.git(path, 'rev-parse', 'HEAD') + '\n');
  assert.ok(w.codes(w.finish('held', '--done', 'x')).includes('IN-PROGRESS'));
  rmSync(join(w.git(path, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'));
  w.git(w.main, 'remote', 'set-url', 'origin', join(w.folder, 'nowhere.git'));
  assert.ok(w.codes(w.finish('held', '--apply', '--done', 'x')).includes('REMOTE-UNKNOWN'));
  assert.ok(existsSync(path));
});

test('a hidden change is seen whatever the file is called, and when the file is a link', { skip: process.platform === 'win32' && 'neither name nor link can be made here' }, () => {
  const w = world({ files: { 'tab\there.txt': 'one\n' } });
  symlinkSync('a.txt', join(w.main, 'link')); w.git(w.main, 'add', '-A'); w.git(w.main, 'commit', '--quiet', '-m', 'link'); w.git(w.main, 'push', '--quiet', 'origin', 'HEAD:main');
  const path = w.lane('hidden');
  const held = () => w.finish('hidden', '--apply', '--done', 'x');
  w.git(path, 'update-index', '--assume-unchanged', 'tab\there.txt', 'link');
  w.put(path, { 'tab\there.txt': 'mine\n' });
  assert.deepEqual(w.codes(held()), ['HIDDEN-CHANGES']);
  w.put(path, { 'tab\there.txt': 'one\n' });
  rmSync(join(path, 'link')); symlinkSync('elsewhere', join(path, 'link'));
  assert.deepEqual(w.codes(held()), ['HIDDEN-CHANGES']);
  rmSync(join(path, 'link')); symlinkSync('a.txt', join(path, 'link'));
  assert.equal(held().removed, true);
});

test('a local branch that carries the remote branch\'s name never stands in for it', () => {
  const w = world();
  const path = w.lane('named');
  w.commit(path, { 'b.txt': 'b\n' });
  const head = w.git(path, 'rev-parse', 'HEAD');
  w.git(w.main, 'update-ref', 'refs/heads/origin/main', head);
  assert.deepEqual(w.codes(w.finish('named', '--apply', '--done', 'x')), ['NOT-ON-REMOTE']);
  assert.equal(w.git(w.main, 'rev-parse', 'refs/heads/work/named'), head);
  assert.notEqual(w.git(w.lane('next'), 'rev-parse', 'HEAD'), head, 'a lane starts from the remote branch');
});

test('closing a lane whose folder is gone saves what Git still held, and leaves every other entry', () => {
  const w = world();
  const detached = (name, text) => {
    const path = join(w.main, '.worktrees', name);
    w.git(w.main, 'worktree', 'add', '--quiet', '--detach', path); w.commit(path, { 'b.txt': text });
    return { path, head: w.git(path, 'rev-parse', 'HEAD') };
  };
  const one = detached('one', 'one\n'), two = detached('two', 'two\n'), three = detached('three', 'three\n');
  w.put(one.path, { 'staged.txt': 'only in the index\n' }); w.git(one.path, 'add', '-A');
  w.git(w.main, 'worktree', 'lock', three.path);
  for (const { path } of [one, two, three]) rmSync(path, { recursive: true });
  const closed = w.finish('one', '--apply');
  assert.equal(closed.removed, true, closed.err);
  const bundle = join(closed.receipt.kept, 'commits.bundle');
  assert.ok(closed.receipt.commits.includes(one.head));
  const heads = w.git(w.main, 'bundle', 'list-heads', bundle);
  for (const commit of closed.receipt.commits) assert.ok(heads.includes(commit));
  const staged = closed.receipt.commits.find(commit => commit !== one.head);
  w.git(w.main, 'fetch', '--quiet', bundle, `${heads.split('\n').find(row => row.startsWith(staged)).split(' ')[1]}:refs/heads/back`);
  assert.equal(w.git(w.main, 'show', 'back:staged.txt'), 'only in the index');
  const left = w.git(w.main, 'worktree', 'list', '--porcelain');
  assert.ok(!left.includes(one.head) && left.includes(two.head) && left.includes(three.head));
  assert.deepEqual(w.codes(w.finish('three', '--apply')), ['LOCKED']);
  mkdirSync(two.path);
  assert.deepEqual(w.codes(w.finish('two', '--apply')), ['DAMAGED'], 'an empty folder in its place is not the lane');
});

test('a link in a lane is cut, and the folder it leads to keeps its files', () => {
  const w = world({ files: { '.gitignore': 'Content\n' } });
  const shared = join(w.folder, 'shared'); w.put(shared, { 'asset.bin': 'big' });
  const path = w.lane('linked');
  symlinkSync(shared, join(path, 'Content'), 'junction');
  w.commit(path, { 'b.txt': 'b\n' }); w.git(path, 'push', '--quiet', 'origin', 'HEAD');
  const closed = w.finish('linked', '--apply', '--done', 'x');
  assert.equal(closed.removed, true, JSON.stringify(closed));
  assert.equal(readFileSync(join(shared, 'asset.bin'), 'utf8'), 'big');
});

test('a sweep takes only the plan that was shown', () => {
  const w = world();
  const path = w.lane('swept');
  w.commit(path, { 'b.txt': 'b\n' }); w.git(path, 'push', '--quiet', 'origin', 'HEAD:main');
  assert.deepEqual(JSON.parse(w.law(w.main, 'sweep', '--json').out).ready, [], 'used a moment ago');
  const [folder] = readdirSync(join(w.home, 'repo-law-v1')); const lanes = join(w.home, 'repo-law-v1', folder, 'lanes');
  for (const name of readdirSync(lanes)) { const row = JSON.parse(readFileSync(join(lanes, name), 'utf8')); writeFileSync(join(lanes, name), JSON.stringify({ ...row, seenAt: '2020-01-01T00:00:00.000Z' })); }
  const plan = JSON.parse(w.law(w.main, 'sweep', '--json').out);
  assert.deepEqual(plan.ready, [path]);
  assert.match(w.law(w.main, 'sweep', '--apply').err, /PLAN/);
  assert.equal(w.law(w.main, 'sweep', '--apply', '--plan', plan.plan).status, 0);
  assert.equal(existsSync(path), false);
});

test('the hooks refuse a commit and a push to main, forbidden text and a large file; observe mode only says so', () => {
  const w = world({ config: { commits: { forbid: ['^Generated by '], maxFileMB: 1 } } });
  w.put(w.main, { 'b.txt': 'b' }); w.run(w.main, 'git', ['add', '-A']);
  assert.match(w.run(w.main, 'git', ['commit', '-m', 'x']).err, /refused: PROTECTED/);
  w.git(w.main, 'reset', '--quiet', '--hard');
  const path = w.lane('rules');
  w.put(path, { 'b.txt': 'b' }); w.git(path, 'add', '-A');
  assert.match(w.run(path, 'git', ['commit', '-m', 'work\n\nGenerated by a tool']).err, /COMMIT-FORBIDDEN/);
  assert.equal(w.run(path, 'git', ['commit', '-m', 'work']).status, 0);
  assert.match(w.run(path, 'git', ['push', 'origin', 'HEAD:main']).err, /PROTECTED/);
  assert.equal(w.run(path, 'git', ['push', 'origin', 'HEAD']).status, 0);
  writeFileSync(join(path, 'big.bin'), Buffer.alloc(2 * 1048576)); w.git(path, 'add', '-A');
  assert.match(w.run(path, 'git', ['commit', '-m', 'big']).err, /LARGE-FILE/);
  const soft = world({ mode: 'observe' });
  soft.put(soft.main, { 'b.txt': 'b' }); soft.run(soft.main, 'git', ['add', '-A']);
  const said = soft.run(soft.main, 'git', ['commit', '-m', 'x']);
  assert.equal(said.status, 0); assert.match(said.err, /would refuse: PROTECTED/);
});

test('a hook that was there before still runs, and remove puts it back', () => {
  const w = world();
  w.law(w.main, 'hooks', 'remove');
  const hook = join(w.main, '.git/hooks/pre-push');
  assert.equal(existsSync(hook), false);
  writeFileSync(hook, '#!/bin/sh\ncat > "$(git rev-parse --git-common-dir)/saw"\n', { mode: 0o755 });
  w.law(w.main, 'hooks', 'install');
  const path = w.lane('chain'); w.commit(path, { 'b.txt': 'b' });
  assert.equal(w.run(path, 'git', ['push', '--quiet', 'origin', 'HEAD']).status, 0);
  assert.match(readFileSync(join(w.main, '.git/saw'), 'utf8'), /refs\/heads\/work\/chain/);
  w.law(w.main, 'hooks', 'remove');
  assert.match(readFileSync(hook, 'utf8'), /saw/);
});

test('a hook Git was skipping stays skipped', { skip: process.platform === 'win32' && 'Windows has no executable bit' }, () => {
  const w = world({ mode: 'observe' });
  w.law(w.main, 'hooks', 'remove');
  const hook = join(w.main, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o644);
  w.law(w.main, 'hooks', 'install');
  const path = w.lane('quiet'); w.put(path, { 'b.txt': 'b' }); w.git(path, 'add', '-A');
  const done = w.run(path, 'git', ['commit', '-m', 'work']);
  assert.equal(done.status, 0, done.err);
  chmodSync(join(w.main, '.git/hooks/pre-commit.before-repo-law'), 0o755);
  w.put(path, { 'c.txt': 'c' }); w.git(path, 'add', '-A');
  assert.equal(w.run(path, 'git', ['commit', '-m', 'work']).status, 1, 'switched on again, it runs');
});

test('Lefthook runs the hooks in a lane whose path holds a space and a bracket', () => {
  const w = world({ mode: 'observe', name: 'repo law (x) ', files: { 'lefthook.yml': 'no_tty: true\n' }, config: { commits: { forbid: ['^Generated by '] } } });
  assert.equal(w.setup.status, 0, w.setup.err);
  assert.doesNotMatch(readFileSync(join(w.main, '.ia/repo-law/lefthook.yml'), 'utf8'), /[{}]/, 'no argument goes through a shell');
  const lefthook = createRequire(import.meta.url)('lefthook/get-exe.js').getExePath();
  const installed = w.run(w.main, lefthook, ['install']);
  assert.equal(installed.status, 0, installed.err);
  const env = { LEFTHOOK_BIN: lefthook };
  const path = w.lane('spaced'); w.put(path, { 'b.txt': 'b' }); w.git(path, 'add', '-A');
  const done = w.run(path, 'git', ['commit', '-m', 'work\n\nGenerated by a tool'], env);
  assert.equal(done.status, 0, done.err);
  assert.match(done.out + done.err, /would refuse: COMMIT-FORBIDDEN/);
});

test('the message is found when a manager splits its path or leaves it out, in a merge too', () => {
  const w = world({ config: { commits: { forbid: ['^Generated by '] } } });
  const path = w.lane('message'), admin = w.git(path, 'rev-parse', '--absolute-git-dir');
  const judge = (...args) => w.law(path, 'hook', 'commit-msg', ...args);
  writeFileSync(join(admin, 'COMMIT_EDITMSG'), 'work\n\nGenerated by a tool\n');
  for (const args of [[join(admin, 'COMMIT_EDITMSG')], [], [w.folder, 'half/COMMIT_EDITMSG']]) assert.match(judge(...args).err, /refused: COMMIT-FORBIDDEN/);
  writeFileSync(join(admin, 'MERGE_MSG'), 'Merge branch x\n'); utimesSync(join(admin, 'MERGE_MSG'), new Date(), new Date(Date.now() + 5000));
  assert.equal(judge().status, 0);
});

test('a fault in the tool lets a commit through unless the repository enforces', () => {
  for (const [mode, status] of [['observe', 0], ['enforce', 1]]) {
    const w = world({ mode });
    const path = w.lane('fault');
    const config = join(path, '.ia/repo-law/config.json');
    writeFileSync(config, readFileSync(config, 'utf8') + '}');
    const judged = w.law(path, 'hook', 'pre-commit');
    assert.equal(judged.status, status); assert.match(judged.err, /pre-commit could not be checked: REPO-LAW-CONFIG/);
    assert.equal(w.law(path, 'hook', 'post-checkout').status, 0);
    assert.equal(w.run(path, process.execPath, [TOOL, 'hook', 'pre-commit'], { REPO_LAW_OVERRIDE: 'broken settings' }).status, 0);
  }
});

test('the repository\'s laws reach AGENTS.md, and a changed law makes the check fail until it is projected again', () => {
  const law = says => `#! ia 1.0\n\n@law one-rule\n  meaning\n    says "${says}"\n    answers "What is the rule?"\n  governance\n    severity blocking\n    requires "${says}"\n\n@law soft-rule\n  governance\n    severity advisory\n    requires "Not this one."\n`;
  const w = world({ files: { '.ia/src/laws.ia': law('Never flatten the \\"old\\" road.'), 'package.json': '{"devDependencies":{"@inventarch/cli":"3.11.1"}}', 'package-lock.json': '{}', 'CLAUDE.md': '# Mine\r\n\r\nKeep this.\r\n' } });
  const agents = () => readFileSync(join(w.main, 'AGENTS.md'), 'utf8');
  assert.match(agents(), /- \*\*one-rule:\*\* Never flatten the "old" road\./);
  assert.doesNotMatch(agents(), /Not this one/);
  assert.equal(readFileSync(join(w.main, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\r\n\r\n# Mine\r\n\r\nKeep this.\r\n');
  assert.equal(w.law(w.main, 'check').status, 0, w.law(w.main, 'check').out);
  w.put(w.main, { '.ia/src/laws.ia': law('Never move the road.') });
  assert.match(w.law(w.main, 'check').out, /PROJECTION-STALE/);
  w.law(w.main, 'project', '--write');
  assert.match(agents(), /Never move the road/);
  assert.equal(w.law(w.main, 'check').status, 0);
  assert.match(readFileSync(join(w.main, '.github/workflows/ia-repo-law.yml'), 'utf8'), /validate --severity error/);
});

test('versions finds a door behind the pin, sync moves it, and a range is no pin', () => {
  const w = world({ files: { '.ia/src/w.ia': '#! ia 1.0\n', 'package.json': '{"devDependencies":{"@inventarch/cli":"3.13.0"}}', 'package-lock.json': '{}', '.mcp.json': '{"mcpServers":{"ia":{"command":"npx","args":["-y","@inventarch/mcp-door@3.11.1"]}}}' } });
  assert.match(w.law(w.main, 'check').out, /VERSION-DOOR/);
  w.law(w.main, 'versions', '--sync');
  assert.match(readFileSync(join(w.main, '.mcp.json'), 'utf8'), /mcp-door@3\.13\.0"/);
  assert.equal(w.law(w.main, 'check').status, 0, w.law(w.main, 'check').out);
  w.put(w.main, { 'package.json': '{"devDependencies":{"@inventarch/cli":"^3.13.0"}}' });
  assert.match(w.law(w.main, 'check').out, /VERSION-RANGE/);
});

test('versions names a lockfile that disagrees with the pin, two lockfiles and a patched IA package', () => {
  const pnpm = version => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      '@inventarch/cli':\n        specifier: 3.13.0\n        version: ${version}(patch_hash=abc)\n\n  packages/a:\n    dependencies: {}\n`;
  const npm = version => JSON.stringify({ packages: { 'node_modules/@inventarch/cli': { version } } });
  const w = world({ files: { '.ia/src/w.ia': '#! ia 1.0\n', 'vendor/ia/catalog.json': '[]', 'package.json': '{"packageManager":"pnpm@11.0.0","devDependencies":{"@inventarch/cli":"3.13.0"}}', 'package-lock.json': npm('3.4.1'), 'pnpm-lock.yaml': pnpm('3.13.0'), 'pnpm-workspace.yaml': "patchedDependencies:\n  '@inventarch/db@3.13.0': patches/db.patch\n" } });
  const said = w.law(w.main, 'check').out;
  assert.match(said, /error: VERSION-LOCKFILE: package-lock\.json locks 3\.4\.1/);
  assert.doesNotMatch(said, /pnpm-lock\.yaml locks/);
  assert.match(said, /warning: VERSION-TWO-LOCKFILES/); assert.match(said, /warning: VERSION-PATCHED: .*@inventarch\/db@3\.13\.0/);
  const workflow = readFileSync(join(w.main, '.github/workflows/ia-repo-law.yml'), 'utf8');
  assert.match(workflow, /pnpm install --frozen-lockfile/); assert.match(workflow, /restore --catalog vendor\/ia\/catalog\.json --apply --yes/);
  w.put(w.main, { 'pnpm-lock.yaml': pnpm('3.11.1') });
  assert.match(w.law(w.main, 'check').out, /pnpm-lock\.yaml locks 3\.11\.1/);
});

test('guidance only one host reads, and an ignored door file, are named', () => {
  const w = world({ files: { 'CLAUDE.md': `# Mine\n\n${'Everyone needs this. '.repeat(100)}\n`, '.gitignore': '.codex/\n', '.codex/config.toml': 'x = 1\n' } });
  w.put(w.main, { '.codex/config.toml': 'x = 1\n' });
  const said = w.law(w.main, 'check');
  assert.equal(said.status, 0, said.out);
  assert.match(said.out, /warning: HOST-ONLY-GUIDANCE: CLAUDE\.md/); assert.match(said.out, /warning: DOOR-IGNORED: \.codex\/config\.toml/);
});

test('CI judges the commits and the pull request it was given', () => {
  const w = world({ config: { commits: { forbid: ['^Generated by '] }, pullRequests: { sections: ['How it was checked'] } } });
  const path = w.lane('pr'); w.commit(path, { 'b.txt': 'b' }, 'work\n\nGenerated by a tool');
  const event = (title, body, head = w.git(path, 'rev-parse', 'HEAD')) => {
    writeFileSync(join(w.folder, 'event.json'), JSON.stringify({ pull_request: { title, body, draft: false, base: { sha: w.git(w.main, 'rev-parse', 'HEAD') }, head: { sha: head, ref: 'work/pr' } } }));
    return w.run(path, process.execPath, [COPY, 'check', '--ci'], { GITHUB_EVENT_PATH: join(w.folder, 'event.json') });
  };
  const bad = event('Cut sho…', '');
  assert.equal(bad.status, 1);
  for (const code of ['COMMIT-FORBIDDEN', 'PR-TITLE', 'PR-BODY', 'PR-SECTION']) assert.match(bad.out, new RegExp(code));
  w.git(path, 'commit', '--quiet', '--amend', '-m', 'work');
  const good = event('A whole title', '## How it was checked\n\nRan the tests.');
  assert.equal(good.status, 0, good.out);
  w.put(path, { '.ia/repo-law/config.json': readFileSync(join(path, '.ia/repo-law/config.json'), 'utf8').replace('"enforce"', '"observe"') });
  const watched = event('Cut sho…', '');
  assert.equal(watched.status, 0, watched.out); assert.match(watched.out, /error: PR-TITLE/); assert.doesNotMatch(watched.out, /^::error/m);
});

test('an edited tool copy, a tracked lane and a generated AGENTS.md are refused', () => {
  const w = world();
  writeFileSync(join(w.main, COPY), readFileSync(join(w.main, COPY), 'utf8') + '// edit\n');
  assert.match(w.law(w.main, 'check').out, /TOOL-CHANGED/);
  const packet = world({ files: { 'AGENTS.md': `# IA position packet: x\n\nia-generated ${'a'.repeat(64)} ${'b'.repeat(64)} ia-codex\n` } });
  assert.equal(packet.setup.status, 1); assert.match(packet.setup.out, /machine-local packet/);
});

// Every file set-up could write, with its bytes and mode: the checkout, this clone's hooks and the hooks' own copy of the tool.
function written(main) {
  const found = {};
  const visit = path => {
    if (!existsSync(path)) return;
    const at = lstatSync(path);
    if (at.isDirectory()) { for (const name of readdirSync(path)) if (join(path, name) !== join(main, '.git')) visit(join(path, name)); return; }
    found[path.slice(main.length + 1)] = `${at.mode.toString(8)} ${readFileSync(path).toString('base64')}`;
  };
  for (const path of [main, join(main, '.git/hooks'), join(main, '.git/repo-law')]) visit(path);
  return found;
}

test('set-up that cannot project the rules writes nothing and installs no hook, the first time and later', () => {
  const packet = `# IA position packet: x\n\nia-generated ${'a'.repeat(64)} ${'b'.repeat(64)} ia-codex\n`;
  const fresh = world({ files: { 'AGENTS.md': packet } });
  assert.equal(fresh.setup.status, 1);
  assert.match(fresh.setup.out, /Stops set-up: AGENTS\.md is a machine-local packet/);
  assert.match(fresh.setup.out, /Nothing was written and no hook was installed/);
  assert.doesNotMatch(fresh.setup.out, /^Wrote/m);
  for (const path of ['.ia', '.github', 'CLAUDE.md', '.git/repo-law', '.git/hooks/pre-commit']) assert.equal(existsSync(join(fresh.main, path)), false, path);
  assert.equal(readFileSync(join(fresh.main, 'AGENTS.md'), 'utf8'), packet);

  const w = world({ mode: 'observe' });
  const agents = join(w.main, 'AGENTS.md');
  writeFileSync(agents, readFileSync(agents, 'utf8').replace('<!-- END IA REPO LAW -->', ''));
  rmSync(join(w.main, 'CLAUDE.md')); rmSync(join(w.main, '.git/hooks/pre-push'));
  writeFileSync(join(w.main, '.git/repo-law/repo-law.mjs'), '// an older copy\n');
  const before = written(w.main);
  const preview = w.law(w.main, 'setup', '--mode', 'enforce', '--json'), applied = w.law(w.main, 'setup', '--mode', 'enforce', '--apply', '--json');
  assert.deepEqual([preview.status, applied.status], [1, 1]);
  assert.deepEqual(JSON.parse(applied.out), JSON.parse(preview.out), 'a preview says what an apply would stop on');
  assert.equal(JSON.parse(applied.out).applied, false);
  assert.deepEqual(JSON.parse(applied.out).conflicts.map(c => [c.code, c.stops]), [['REPO-LAW-BLOCK', true]]);
  assert.deepEqual(written(w.main), before);
});

test('set-up that would have to overwrite a hook stops before the first file, and so does hooks install', () => {
  const w = world({ mode: 'observe' });
  const hook = join(w.main, '.git/hooks/pre-push');
  writeFileSync(hook, '#!/bin/sh\nexit 0\n'); writeFileSync(`${hook}.before-repo-law`, '#!/bin/sh\nexit 1\n');
  rmSync(join(w.main, 'CLAUDE.md')); rmSync(join(w.main, '.git/hooks/pre-commit'));
  const before = written(w.main);
  const preview = w.law(w.main, 'setup', '--json'), applied = w.law(w.main, 'setup', '--apply', '--json');
  assert.deepEqual([preview.status, applied.status], [1, 1], applied.err);
  assert.deepEqual(JSON.parse(applied.out), JSON.parse(preview.out));
  assert.deepEqual(JSON.parse(applied.out).conflicts.map(c => [c.code, c.stops]), [['REPO-LAW-HOOK', true]]);
  assert.deepEqual(written(w.main), before);
  const installed = w.law(w.main, 'hooks', 'install');
  assert.equal(installed.status, 1); assert.match(installed.err, /REPO-LAW-HOOK: .*both exist; keep one/);
  assert.deepEqual(written(w.main), before);
});

test('advice about a hook manager or an ignored AGENTS.md is given, and set-up still applies', () => {
  const cases = [
    [{ 'lefthook.yml': 'extends:\n  - other.yml\n' }, [], 'REPO-LAW-LEFTHOOK'],
    [{ '.husky/pre-commit': 'exit 0\n' }, [], 'REPO-LAW-HOOK-MANAGER'],
    [{ '.gitignore': '/AGENTS.md\n' }, ['--keep-agents-ignored'], 'REPO-LAW-IGNORED'],
  ];
  for (const [files, flags, code] of cases) {
    const w = world({ mode: 'observe', files });
    const own = Object.keys(files)[0], text = readFileSync(join(w.main, own), 'utf8');
    if (flags.length) w.put(w.main, files);
    rmSync(join(w.main, 'CLAUDE.md'));
    const done = w.law(w.main, 'setup', '--apply', '--json', ...flags), result = JSON.parse(done.out);
    assert.equal(done.status, 1, 'a step is left for a person');
    assert.deepEqual([result.applied, result.conflicts.map(c => [c.code, c.stops])], [true, [[code, false]]]);
    assert.equal(readFileSync(join(w.main, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
    if (!flags.length) assert.equal(readFileSync(join(w.main, own), 'utf8'), text, `${own} is the person's to change`);
    assert.match(w.law(w.main, 'setup', '--apply', ...flags).out, /Yours to settle: /);
  }
});

test('a hostile lockfile and a hostile description are read in linear time', () => {
  const start = Date.now();
  assert.equal(pnpmLocked(`importers:\n  .:\n${'\n'.repeat(200_000)}`), null);
  assert.equal(pnpmLocked("importers:\n\n  a:\n    devDependencies:\n      '@inventarch/cli':\n        version: 1.0.0\n\n  .:\n    devDependencies:\n      x:\n        version: 2.0.0\n      '@inventarch/cli':\n        specifier: 3.0.0\n        version: 3.0.0(peer@1)\n"), '3.0.0');
  assert.equal(withoutComments('<!--'.repeat(200_000)), '');
  assert.equal(withoutComments('a<!-- b -->c<!<!-- x -->-- d'), 'ac<!-- d');
  assert.ok(Date.now() - start < 2000);
});

test('names, repository ids and messages', () => {
  assert.deepEqual(['3.11.0', '3.12.0', '3.12.1', '3.13.0', null].map(version => handsOver(version, {})), [true, true, false, false, false]);
  assert.equal(handsOver('3.13.0', { IA_ALLOW_HANDOFF: '1' }), true); assert.equal(handsOver('3.11.0', { IA_NO_HANDOFF: '1' }), false);
  assert.equal(slugOf('Fix: the  Snow/shader!'), 'fix-the-snow-shader');
  assert.throws(() => slugOf('CON')); assert.throws(() => slugOf('../..'));
  for (const url of ['https://github.com/Acme/Thing.git', 'git@github.com:acme/thing.git', 'ssh://git@github.com:22/acme/thing']) assert.equal(repoId(url, '/x/.git'), 'acme-thing');
  assert.match(repoId('G:\\repos\\thing.git', '/x/thing/.git'), /^thing-[0-9a-f]{8}$/);
  const config = { commits: { subjectMax: 20, conventional: true, forbid: [] } };
  assert.deepEqual(messageProblems('fix(a): short', config), []);
  assert.deepEqual(messageProblems('wip', config).map(p => p[0]), ['COMMIT-UNFINISHED', 'COMMIT-SUBJECT']);
  assert.deepEqual(messageProblems('# only a comment\n', config).map(p => p[0]), ['COMMIT-EMPTY']);
});

test('a person can keep every lane in one folder of their own, and the repository says nothing about it', () => {
  const w = world(), home = join(w.folder, 'lanes');
  const older = w.lane('Before the setting');
  w.put(w.home, { 'config.json': JSON.stringify({ repoLaw: { worktrees: home } }) });
  const path = w.lane('Fix the snow shader');
  assert.equal(path, join(home, 'repo', 'fix-the-snow-shader'));
  const rows = JSON.parse(w.law(w.main, 'lanes', '--json').out), lanes = Array.isArray(rows) ? rows : rows.lanes;
  assert.deepEqual(lanes.map(l => l.housing), ['lane', 'lane'], 'lanes made before the setting stay lanes');
  const check = w.law(w.main, 'check');
  assert.equal(check.status, 0, check.out); assert.doesNotMatch(check.out, /STRAY/);
  w.put(path, { 'b.txt': 'b\n' }); w.git(path, 'add', '-A');
  assert.doesNotMatch(w.run(path, 'git', ['commit', '-m', 'work']).err, /STRAY/);
  assert.doesNotMatch(readFileSync(join(w.main, 'AGENTS.md'), 'utf8') + readFileSync(join(w.main, '.ia/repo-law/config.json'), 'utf8'), /[\\/]lanes[\\/]repo/);
  assert.equal(w.finish('before-the-setting', '--apply', '--done', 'someone').removed, true);
  assert.ok(!existsSync(older) && existsSync(path));
  const stray = join(w.folder, 'elsewhere');
  assert.match(w.run(w.main, 'git', ['worktree', 'add', '-b', 'odd', stray]).err, /outside .*lanes/);
});

test('a worktree folder of one\'s own that cannot be used is refused before anything is made', () => {
  const w = world();
  for (const value of ['lanes', 7, join(w.main, 'inside'), w.main, '']) {
    w.put(w.home, { 'config.json': JSON.stringify({ repoLaw: { worktrees: value } }) });
    const done = w.law(w.main, 'start', 'A task');
    assert.notEqual(done.status, 0, `accepted ${value}`); assert.match(done.err + done.out, /repoLaw\.worktrees/);
  }
  w.put(w.home, { 'config.json': '{ not json' });
  assert.match(w.law(w.main, 'start', 'A task').err, /config\.json/);
  assert.equal(w.git(w.main, 'worktree', 'list').split('\n').length, 1);
});

test('start stops with Git\'s own words when git worktree add fails, though the folder was made', () => {
  const w = world();
  // A computer's own post-checkout guard: Git makes the worktree first, then reports the guard's refusal.
  w.law(w.main, 'hooks', 'remove');
  writeFileSync(join(w.main, '.git/hooks/post-checkout'), '#!/bin/sh\necho "guard: this worktree is in the wrong place" >&2\nexit 1\n', { mode: 0o755 });
  w.law(w.main, 'hooks', 'install');
  const path = join(w.main, '.worktrees', 'a-task');
  const done = w.law(w.main, 'start', 'A task', '--json');
  assert.equal(done.status, 1, done.out);
  assert.equal(done.out, '', 'nothing is reported as started');
  assert.match(done.err, /REPO-LAW-GIT: git worktree add failed: guard: this worktree is in the wrong place/, 'the reason comes first, with no progress output before it');
  assert.ok(existsSync(path), 'what Git made is left for a person to look at');
  assert.ok(done.err.includes(path) && done.err.includes('work/a-task'), 'the folder and the branch left behind are named');
  const { lanes } = JSON.parse(w.law(w.main, 'lanes', '--json').out);
  assert.notEqual(lanes[0].lane?.task, 'A task', 'the task is not on record as started');
});

test('the tool names the kit version it ships in', () => {
  const w = world(), release = JSON.parse(readFileSync(new URL('../kits/ia-repo-law/.ia/release.json', import.meta.url), 'utf8'));
  assert.equal(w.law(w.main, '--version').out.trim(), release.version);
});
