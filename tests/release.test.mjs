// Release notes and plugin releases (tools/release.mjs, decision public-automatic-releases): a pull request adds a
// note, and the Release workflow stamps the notes new since the last release into each plugin's next version.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CHANGESET_FORMAT, check, LATEST_FORMAT, main, mentions, NOTE_FORMAT } from '../tools/release.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (root, rel) => readFileSync(join(root, rel), 'utf8');
const json = (root, rel) => JSON.parse(read(root, rel));

// What the release tool reads and writes, with no note pending.
function copy(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'release-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const rel of ['.claude-plugin/marketplace.json', 'sources.lock.json', 'plugins/ia/.claude-plugin/plugin.json', 'plugins/ia/.codex-plugin/plugin.json', 'plugins/ia/.codex-mcp.json', 'plugins/ia/CHANGELOG.md', 'packages/public-kits/package.json']) cpSync(join(ROOT, rel), join(dir, rel), { recursive: true });
  return dir;
}
// The same as a Git repository whose first commit is tagged as the last release made before stable existed.
function repository(t) {
  const root = copy(t);
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = name => { git('add', '-A'); git('commit', '--quiet', '--allow-empty', '-m', name); return git('rev-parse', 'HEAD'); };
  git('init', '--quiet', '--initial-branch=main');
  commit('last release');
  git('tag', 'seed');
  // What the workflow does: stamp the checked-out main commit, and commit it on stable beside that commit.
  const release = base => {
    const main = git('rev-parse', 'HEAD');
    const result = run(root, 'stamp', '--base', base);
    assert.equal(result.status, 0, result.err);
    git('add', '-A');
    const parents = base === 'seed' ? ['-p', main] : ['-p', git('rev-parse', base), '-p', main];
    git('branch', '--force', 'stable', git('commit-tree', git('write-tree'), ...parents, '-m', 'Release'));
    git('reset', '--quiet', '--hard', main);
    return JSON.parse(result.out);
  };
  return { root, git, commit, release };
}
const run = (root, ...argv) => { let out = '', err = ''; const status = main(argv, root, t => { out += t; }, t => { err += t; }); return { status, out, err }; };
const note = (root, id, fields) => {
  mkdirSync(join(root, 'releases/pending'), { recursive: true });
  writeFileSync(join(root, `releases/pending/${id}.json`), `${JSON.stringify({ format: NOTE_FORMAT, bump: 'patch', title: 'A change', summary: 'What a user sees.', plugins: ['ia'], ...fields }, null, 2)}\n`);
};

test('the repository\'s own notes and changesets are well formed', () => {
  assert.deepEqual(check(ROOT), []);
});

test('note writes a pending note named after its title, and refuses a duplicate', t => {
  const root = copy(t);
  const first = run(root, 'note', '--plugin', 'ia', '--bump', 'minor', '--title', 'Add the upkeep agent', '--summary', 'It keeps derived files current.');
  assert.equal(first.status, 0, first.err);
  assert.deepEqual(json(root, 'releases/pending/add-the-upkeep-agent.json'), { format: NOTE_FORMAT, bump: 'minor', title: 'Add the upkeep agent', summary: 'It keeps derived files current.', plugins: ['ia'] });
  const again = run(root, 'note', '--plugin', 'ia', '--bump', 'minor', '--title', 'Add the upkeep agent', '--summary', 'Again.');
  assert.equal(again.status, 1);
  assert.match(again.err, /already pending; pass --id/);
});

test('a bare @word is a GitHub mention and is refused; one in backticks is not', t => {
  assert.deepEqual(mentions('records `@decision` and @decision, mail a@b.c'), ['@decision']);
  const root = copy(t);
  const refused = run(root, 'note', '--plugin', 'ia', '--bump', 'patch', '--title', 'Read @spec records', '--summary', 'Fine.');
  assert.equal(refused.status, 1);
  assert.match(refused.err, /title names @spec bare; put it in backticks/);
  assert.equal(existsSync(join(root, 'releases/pending')), false);
});

test('check names every malformed note', t => {
  const root = copy(t);
  note(root, 'Bad_Id', {});
  note(root, 'unknown-plugin', { plugins: ['nope'] });
  note(root, 'bad-bump', { bump: 'huge', extra: 1 });
  const problems = check(root);
  assert.ok(problems.some(p => /Bad_Id\.json: the id must be lower-case/.test(p)), problems.join('\n'));
  assert.ok(problems.some(p => /unknown-plugin\.json: no plugin nope/.test(p)));
  assert.ok(problems.some(p => /bad-bump\.json: bump must be one of/.test(p)));
  assert.ok(problems.some(p => /bad-bump\.json: keys must be exactly/.test(p)));
  assert.equal(run(root, 'plan', '--base', 'seed').status, 1);
});

const versionOf = root => json(root, 'plugins/ia/.claude-plugin/plugin.json').version;
const nextMinor = version => { const [major, minor] = version.split('.').map(Number); return `${major}.${minor + 1}.0`; };

test('notes that are all bump none start no release', t => {
  const { root, git } = repository(t);
  note(root, 'tests-only', { bump: 'none' });
  const result = run(root, 'stamp', '--base', 'seed');
  assert.equal(result.status, 0, result.err);
  assert.equal(JSON.parse(result.out).action, 'none');
  assert.equal(git('status', '--porcelain', '-uall'), '?? releases/pending/tests-only.json');
});

test('stamp takes the highest bump and moves every version the consistency check compares', t => {
  const { root } = repository(t);
  const previous = versionOf(root), next = nextMinor(previous);
  note(root, 'a-fix', { bump: 'patch', title: 'Fix a thing', summary: 'It works now.' });
  note(root, 'a-feature', { bump: 'minor', title: 'Add a thing', summary: 'You can do more.' });
  note(root, 'tests-only', { bump: 'none', title: 'Cover a thing', summary: 'No user-facing change.' });
  const planned = JSON.parse(run(root, 'plan', '--base', 'seed').out);
  assert.equal(versionOf(root), previous, 'plan writes nothing');
  const result = run(root, 'stamp', '--base', 'seed');
  assert.equal(result.status, 0, result.err);
  const stamped = JSON.parse(result.out);
  assert.deepEqual({ ...stamped, stamped: false }, planned);
  assert.equal(stamped.title, `ia ${next}`);
  assert.deepEqual(stamped.releases, [{ plugin: 'ia', tag: `ia-v${next}`, previous, version: next, bump: 'minor', notes: ['a-feature', 'a-fix', 'tests-only'] }]);
  for (const host of ['.claude-plugin', '.codex-plugin']) assert.equal(json(root, `plugins/ia/${host}/plugin.json`).version, next);
  assert.equal(json(root, 'sources.lock.json').pluginVersion.ia, next);
  assert.equal(json(root, 'plugins/ia/.codex-mcp.json').mcpServers.ia.args[2], next);
  const changelog = read(root, 'plugins/ia/CHANGELOG.md');
  assert.ok(changelog.startsWith(`# Changelog\n\n## ${next}\n\nAdd a thing; Fix a thing.\n\n- **Add a thing.** You can do more.\n`), changelog.slice(0, 200));
  assert.ok(changelog.includes(`\n- **Cover a thing.** No user-facing change.\n\n## ${previous}\n`));
  const changeset = json(root, `releases/changesets/ia-${next}.json`);
  assert.equal(changeset.format, CHANGESET_FORMAT);
  assert.deepEqual(changeset.notes.map(n => n.id), ['a-feature', 'a-fix', 'tests-only']);
  const latest = json(root, 'releases/latest.json');
  assert.equal(latest.format, LATEST_FORMAT);
  assert.deepEqual(latest.plugins, { ia: next });
  assert.equal(latest.cli, json(root, 'sources.lock.json').released.cli);
  assert.equal(latest.publicKits, json(root, 'packages/public-kits/package.json').version);
  assert.equal(existsSync(join(root, 'releases/pending/a-fix.json')), false);
  assert.deepEqual(check(root), []);
  const shown = run(root, 'show', `ia-v${next}`).out;
  assert.match(shown, new RegExp(`^ia ${next.replaceAll('.', '\\.')} \\(minor, from ${previous.replaceAll('.', '\\.')}\\)`));
  assert.equal(run(root, 'notes', join(root, `releases/changesets/ia-${next}.json`)).out, shown);
});

test('the next release counts from stable and takes only notes no release used', t => {
  const { root, commit, release } = repository(t);
  const previous = versionOf(root), first = nextMinor(previous);
  note(root, 'a-feature', { bump: 'minor', title: 'Add a thing' });
  note(root, 'reworded', { bump: 'patch', title: 'Say it once' });
  commit('merge two notes');
  release('seed');
  assert.equal(versionOf(root), previous, 'main keeps its version');
  assert.ok(existsSync(join(root, 'releases/pending/a-feature.json')), 'main keeps its notes');
  assert.equal(JSON.parse(run(root, 'plan', '--base', 'stable').out).action, 'none', 'the same commit has nothing left to release');

  note(root, 'reworded', { bump: 'patch', title: 'Say it once', summary: 'A typo is fixed.' });
  commit('reword a released note');
  assert.equal(JSON.parse(run(root, 'plan', '--base', 'stable').out).action, 'none', 'rewording a released note releases nothing');
  note(root, 'a-fix', { title: 'Fix it' });
  commit('merge a new note');
  const second = release('stable');
  const version = first.replace(/0$/, '1');
  assert.deepEqual(second.releases.map(r => [r.previous, r.version, r.notes]), [[first, version, ['a-fix']]]);

  execFileSync('git', ['-C', root, 'checkout', '--quiet', 'stable']);
  assert.ok(existsSync(join(root, `releases/changesets/ia-${first}.json`)), 'earlier changesets are carried forward');
  assert.equal(existsSync(join(root, 'releases/pending')), false, 'stable holds no pending note');
  assert.match(read(root, 'plugins/ia/CHANGELOG.md'), new RegExp(`## ${version.replaceAll('.', '\\.')}[^]*## ${first.replaceAll('.', '\\.')}[^]*## ${previous.replaceAll('.', '\\.')}`));
});

test('prune removes only the notes a release used, and changes no later release', t => {
  const { root, commit, release } = repository(t);
  note(root, 'used', { title: 'Used' });
  commit('merge');
  release('seed');
  note(root, 'waiting', { title: 'Waiting' });
  const before = run(root, 'plan', '--base', 'stable').out;
  assert.deepEqual(JSON.parse(run(root, 'prune', '--base', 'stable').out), { removed: ['releases/pending/used.json'] });
  assert.ok(existsSync(join(root, 'releases/pending/waiting.json')));
  assert.equal(run(root, 'plan', '--base', 'stable').out, before);
});

test('prune against main itself removes no unreleased note', t => {
  const { root, commit } = repository(t);
  note(root, 'waiting', {});
  commit('merge');
  assert.deepEqual(JSON.parse(run(root, 'prune', '--base', 'HEAD').out).removed, []);
});

test('a plugin the last release does not hold is released from its own version, and never stops the others', t => {
  const { root, commit, release } = repository(t);
  const catalogue = json(root, '.claude-plugin/marketplace.json');
  catalogue.plugins.push({ ...catalogue.plugins[0], name: 'ib' });
  writeFileSync(join(root, '.claude-plugin/marketplace.json'), JSON.stringify(catalogue, null, 2));
  for (const host of ['.claude-plugin', '.codex-plugin']) {
    mkdirSync(join(root, `plugins/ib/${host}`), { recursive: true });
    writeFileSync(join(root, `plugins/ib/${host}/plugin.json`), '{\n  "name": "ib",\n  "version": "0.1.0"\n}\n');
  }
  writeFileSync(join(root, 'plugins/ib/CHANGELOG.md'), '# Changelog\n\n## 0.1.0\n\nFirst.\n');
  const lock = read(root, 'sources.lock.json');
  writeFileSync(join(root, 'sources.lock.json'), lock.replace(/("pluginVersion": \{\s*)/, '$1"ib": "0.1.0", '));
  note(root, 'only-ia', { title: 'Change ia' });
  commit('add a plugin');
  assert.deepEqual(release('seed').releases.map(r => r.plugin), ['ia']);
  note(root, 'now-ib', { plugins: ['ib'], title: 'Change ib' });
  commit('change it');
  assert.deepEqual(release('stable').releases.map(r => [r.plugin, r.previous, r.version]), [['ib', '0.1.0', '0.1.1']]);
});

test('bad usage exits 2', t => {
  const root = copy(t);
  assert.equal(run(root).status, 2);
  assert.equal(run(root, 'note', '--plugin', 'ia').status, 2);
  assert.equal(run(root, 'plan').status, 2);
  assert.equal(run(root, 'stamp', '--force').status, 2);
});
