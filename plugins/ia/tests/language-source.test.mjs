// Decision public-language-source-kits: the repository that authors the IA language can install no kit, so a kit it binds
// runs from the plugin's own copy. Everything runs against the stand-in CLI.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLanguageSource } from '../scripts/lib/workbench-source.mjs';
import { unlockedBoundKits } from '../scripts/bootstrap.mjs';
import { cliCalls, envFor, fakeCli, makeKit, makeRepo, run, sandbox } from './helpers/fixtures.mjs';

function makeSource(dir, { pkg = { name: '@inventarch/workspace', private: true }, workspace = 'language-workspace', schema = 'kernel-kind' } = {}) {
  makeRepo(dir);
  mkdirSync(join(dir, '.ia', 'src', 'floor'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  writeFileSync(join(dir, '.ia', 'src', 'workspace.ia'), `#! ia 1.0\n\n@workspace ${workspace}\n  meaning\n    says "The language."\n`);
  writeFileSync(join(dir, '.ia', 'src', 'floor', 'kernel.schema.ia'), `#! ia 1.0\n\n@schema ${schema}\n`);
  return dir;
}

function setup(t) {
  const dir = sandbox(t, 'ia-core-langsource-');
  const kitsDir = join(dir, 'kits'), home = join(dir, 'ia-home');
  const recommend = kit => writeFileSync(join(kit.dir, 'bindings.json'), JSON.stringify({ format: 1, recommend: { 'work.*': { capability: kit.capability } } }) + '\n');
  const alpha = makeKit(kitsDir, { folder: 'alpha', id: 'inventarch/alpha-kit', capability: 'alpha-operate', checks: ['alpha-gate'], recorded: false });
  const homeKit = makeKit(join(home, 'kits', 'homely'), { folder: '0.1.0', id: 'inventarch/homely-kit', capability: 'homely-operate', recorded: false });
  return { dir, kitsDir, home, alpha, homeKit, recommend };
}

async function ready(t) {
  const { recordSources } = await import('./helpers/fixtures.mjs');
  const s = setup(t);
  for (const kit of [s.alpha, s.homeKit]) { s.recommend(kit); recordSources(kit.dir); }
  const cli = fakeCli(s.dir, '3.13.0', {});
  const env = { ...envFor({ cli, kitsDir: s.kitsDir, temp: s.dir }), IA_HOME: s.home };
  delete env.IA_CORE_NO_HOME_KITS;
  const repo = makeSource(join(s.dir, 'source'));
  const resolve = (root = repo) => run('resolve.mjs', ['--entry', 'work', '--activity', 'task', '--root', root, '--no-pin', '--json'], env);
  return { ...s, cli, env, repo, resolve, kit: (...args) => run('kit.mjs', args, env), bind: (...args) => run('bind.mjs', args, env), bindings: join(repo, '.ia', 'bindings.json'), lock: join(repo, '.ia', 'distributions.lock.json') };
}

test('the language source is known by all of its marks, and only without a lock', t => {
  const dir = sandbox(t, 'ia-core-langmark-');
  assert.equal(isLanguageSource(makeSource(join(dir, 'yes'))), true);
  for (const [name, change] of Object.entries({ package: { pkg: { name: 'other', private: true } }, public: { pkg: { name: '@inventarch/workspace' } }, workspace: { workspace: 'other' }, schema: { schema: 'other' } })) assert.equal(isLanguageSource(makeSource(join(dir, name), change)), false, name);
  const locked = makeSource(join(dir, 'locked'));
  writeFileSync(join(locked, '.ia', 'distributions.lock.json'), '{}');
  assert.equal(isLanguageSource(locked), false);
  assert.equal(isLanguageSource(join(dir, 'missing')), false);
});

test('a carried kit binds, resolves and runs its check with no lock written and no install run', async t => {
  const s = await ready(t);
  const none = s.resolve();
  assert.equal(none.json.error.code, 'IA-CORE-NO-METHOD');
  assert.deepEqual(none.json.error.candidates.map(c => c.kit), [s.alpha.id], 'a home kit, which could not run here, is not offered');
  assert.doesNotMatch(none.json.error.message, /--install/);
  for (const flags of [[], ['--install']]) {
    const preview = s.kit('bind', s.alpha.id, s.repo, ...flags);
    assert.equal(preview.status, 0, preview.stdout);
    assert.equal(preview.json.install.route, 'bundled');
    assert.ok(!existsSync(s.bindings));
  }
  const applied = s.kit('bind', s.alpha.id, s.repo, '--apply');
  assert.equal(applied.status, 0, applied.stdout);
  assert.ok(!existsSync(s.lock));
  assert.ok(!cliCalls(s.cli).some(c => ['install', 'restore'].includes(c[0])));
  const packet = s.resolve();
  assert.equal(packet.status, 0, packet.stdout);
  const checked = run('check.mjs', ['alpha-gate', '--root', s.repo], s.env);
  assert.notEqual(checked.json?.error?.code, 'IA-CORE-KIT-NOT-INSTALLED', checked.stdout);
  const report = s.bind('check', s.repo);
  assert.equal(report.status, 0, report.stdout);
  assert.equal(report.json.kits[0].state, 'bundled');
});

test('a kit from the IA home is refused before anything is written', async t => {
  const s = await ready(t);
  for (const [command, key] of [['set', 'work.task'], ['default', 'work']]) {
    const denied = s.bind(command, key, s.homeKit.id, s.homeKit.capability, s.repo);
    assert.equal(denied.json.error?.code, 'IA-CORE-LANGUAGE-SOURCE', denied.stdout);
  }
  for (const args of [['bind', s.homeKit.id, s.repo, '--apply'], ['bind', s.homeKit.id, s.repo, '--install', '--apply'], ['add', s.homeKit.id, s.repo, '--apply'], ['add', s.alpha.id, s.repo]]) {
    const refused = s.kit(...args);
    assert.equal(refused.status, 1, refused.stdout);
    assert.equal(refused.json.error.code, 'IA-CORE-LANGUAGE-SOURCE', refused.stdout);
  }
  assert.equal(s.bind('recommend', s.homeKit.id, s.repo, '--apply').json.error.code, 'IA-CORE-LANGUAGE-SOURCE');
  for (const path of [s.bindings, s.lock, join(s.repo, 'vendor')]) assert.ok(!existsSync(path), path);
  assert.deepEqual(cliCalls(s.cli), []);
  writeFileSync(s.bindings, JSON.stringify({ format: 1, bindings: { 'work.*': { kit: s.homeKit.id, capability: s.homeKit.capability } } }));
  assert.equal(s.resolve().json.error.code, 'IA-CORE-KIT-NOT-INSTALLED');
  assert.equal(s.bind('check', s.repo).json.kits[0].state, 'no-route');
});

test('a carried kit whose bytes are not its recorded release does not run', async t => {
  const s = await ready(t);
  assert.equal(s.kit('bind', s.alpha.id, s.repo, '--apply').status, 0);
  appendFileSync(join(s.alpha.dir, '.ia', 'src', 'workspace.ia'), '\n# altered\n');
  assert.equal(s.resolve().json.error.code, 'IA-CORE-KIT-NOT-INSTALLED');
});

test('every other repository keeps the lock rule', async t => {
  const s = await ready(t);
  const other = makeRepo(join(s.dir, 'other'));
  assert.equal(s.kit('bind', s.alpha.id, other, '--apply').json.error.code, 'IA-CORE-KIT-NOT-INSTALLED');
  writeFileSync(join(other, '.ia', 'bindings.json'), JSON.stringify({ format: 1, bindings: { 'work.*': { kit: s.alpha.id, capability: s.alpha.capability } } }));
  assert.equal(s.resolve(other).json.error.code, 'IA-CORE-KIT-NOT-INSTALLED');
  const bindings = { bindings: { 'work.*': [{ kit: s.alpha.id }] } };
  assert.deepEqual(unlockedBoundKits(other, bindings), [s.alpha.id]);
  assert.ok(readFileSync(join(other, '.ia', 'bindings.json')));
});
