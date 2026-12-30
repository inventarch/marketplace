// kit.mjs upgrade (decision public-kit-lookup): a kit installed through the public-kits package entry moves with the
// package, upgrade only goes forward, and a lock that runs another version than this plugin carries is said out loud.
// Everything runs against the stand-in CLI: no network, no npm.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareVersions } from '../scripts/lib/releases.mjs';
import { cliCalls, envFor, fakeCli, makeKit, makeRepo, run, sandbox } from './helpers/fixtures.mjs';

const NAME = '@inventarch/public-kits';
const LANGUAGE = { id: 'inventarch/language', version: '3.2.0', archive: 'b'.repeat(64) };
const row = (kit, version = kit.version, archive = kit.archive) => ({ id: kit.id, version, archive });
const lockWith = ({ packages = [], entry } = {}) => ({
  engine: '0.1.1', formatVersion: 1, packages: [LANGUAGE, ...packages], requests: [{ id: LANGUAGE.id, range: '^3.2.0' }],
  ...(entry ? { entries: [{ kind: 'package', name: entry.name ?? NAME, version: entry.version, integrity: 'sha512-x', kits: entry.kits }] } : {}),
});

function setup(t, fake = {}) {
  const dir = sandbox(t, 'ia-core-upgrade-');
  const kitsDir = join(dir, 'kits'), home = join(dir, 'ia-home');
  mkdirSync(home, { recursive: true });
  const alpha = makeKit(kitsDir, { folder: 'alpha', id: 'inventarch/alpha-kit', capability: 'alpha-operate', version: '0.2.0' });
  const beta = makeKit(kitsDir, { folder: 'beta', id: 'inventarch/beta-kit', capability: 'beta-operate' });
  writeFileSync(join(alpha.dir, 'bindings.json'), JSON.stringify({ format: 1, recommend: { 'work.*': { capability: 'alpha-operate' } } }) + '\n');
  const cli = fakeCli(dir, '3.13.0', { packageKits: [alpha, beta].map(k => row(k)), ...fake });
  const manifest = join(dir, 'public-kits.json');
  writeFileSync(manifest, JSON.stringify({ package: NAME, version: '1.1.0' }));
  const env = { ...envFor({ cli, kitsDir, temp: dir, extra: { IA_CORE_PUBLIC_KITS: manifest, CLAUDE_PLUGIN_ROOT: '<plugin>' } }), IA_HOME: home };
  delete env.IA_CORE_NO_HOME_KITS;
  const older = { version: '1.0.0', kits: [row(alpha, '0.1.0', 'e'.repeat(64)), row(beta)] };
  return { dir, kitsDir, alpha, beta, env, older, calls: () => cliCalls(cli), kit: (...args) => run('kit.mjs', args, env) };
}
const lockText = repo => readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8');

test('a package-installed kit upgrades with its package, and the preview says which kits move', t => {
  const s = setup(t);
  const repo = makeRepo(join(s.dir, 'repo'), { lock: lockWith({ entry: s.older }) });
  // An installed workspace has an active generation (a fresh clone, below, does not).
  mkdirSync(join(repo, '.ia', 'distributions'), { recursive: true });
  writeFileSync(join(repo, '.ia', 'distributions', 'active.json'), '{}');
  const before = lockText(repo);
  const preview = s.kit('upgrade', s.alpha.id, repo);
  assert.equal(preview.status, 0, preview.stdout);
  assert.deepEqual(preview.json.package, { name: NAME, from: '1.0.0', to: '1.1.0', kits: [{ kit: s.alpha.id, from: '0.1.0', to: '0.2.0' }] });
  assert.deepEqual(preview.json.wouldUpgrade, [s.alpha.id]);
  assert.deepEqual(s.calls(), []);
  assert.equal(lockText(repo), before);
  const applied = s.kit('upgrade', repo, '--apply');
  assert.equal(applied.status, 0, applied.stdout);
  assert.deepEqual(s.calls().map(c => c.slice(0, 5)), [['install', '--package', `${NAME}@1.1.0`, '--apply', '--yes']]);
  assert.deepEqual(applied.json.upgraded, [{ kit: s.alpha.id, version: '0.2.0' }]);
  const lock = JSON.parse(lockText(repo));
  assert.deepEqual(lock.entries.map(e => e.version), ['1.1.0']);
  assert.deepEqual(lock.packages.map(p => p.id), [LANGUAGE.id], 'no direct row is added beside the package entry');
});

test('upgrade never goes back: a newer kit, a newer package and other bytes of the same version stay, and are named', t => {
  const s = setup(t);
  for (const [name, lock] of [
    ['direct-newer', lockWith({ packages: [row(s.alpha, '0.9.0', 'e'.repeat(64))] })],
    ['direct-same', lockWith({ packages: [row(s.alpha, '0.2.0', 'e'.repeat(64))] })],
    ['package-newer', lockWith({ entry: { version: '2.0.0', kits: [row(s.alpha, '0.9.0', 'e'.repeat(64)), row(s.beta)] } })],
    ['other-package', lockWith({ entry: { name: '@other/kits', version: '0.0.1', kits: [row(s.alpha, '0.1.0', 'e'.repeat(64))] } })],
  ]) {
    const repo = makeRepo(join(s.dir, name), { lock });
    const out = s.kit('upgrade', repo, '--apply');
    assert.equal(out.status, 0, out.stdout);
    assert.deepEqual(out.json.upgraded, [], name);
    assert.ok(out.json.skipped.some(k => k.kit === s.alpha.id && k.reason), `${name}: ${out.stdout}`);
    assert.equal(out.json.plan.find(p => p.kit === s.alpha.id).behind, false, name);
  }
  assert.deepEqual(s.calls(), []);
});

test('bind --install and add on an older installation name the upgrade and do not move it', t => {
  const s = setup(t);
  for (const [name, lock] of [['entry', lockWith({ entry: s.older })], ['direct', lockWith({ packages: [row(s.alpha, '0.1.0', 'e'.repeat(64))] })]]) {
    const repo = makeRepo(join(s.dir, name), { lock });
    const before = lockText(repo);
    const bound = s.kit('bind', s.alpha.id, repo, '--install', '--apply');
    assert.equal(bound.status, 0, bound.stdout);
    assert.equal(bound.json.install.already, true);
    assert.match(bound.json.install.upgrade.command, new RegExp(`^node ".*kit\\.mjs" upgrade ${s.alpha.id} ".*" --apply$`), name);
    assert.equal(lockText(repo), before);
  }
  const repo = makeRepo(join(s.dir, 'add'), { lock: lockWith({ entry: s.older }) });
  const added = s.kit('adopt', s.alpha.id, repo);
  assert.equal(added.status, 1, added.stdout);
  assert.match(added.json.error.message, new RegExp(`kit\\.mjs" upgrade ${s.alpha.id} ".*" --apply`));
  assert.deepEqual(s.calls(), []);
});

test('a lock that installs another version than the one that runs is said by resolve, status and the bootstrap', t => {
  const s = setup(t);
  const repo = makeRepo(join(s.dir, 'repo'), { bindings: { format: 1, bindings: { 'work.*': { kit: s.alpha.id, capability: 'alpha-operate' } }, precedence: [], defaults: {} }, lock: lockWith({ entry: s.older }) });
  const packet = run('resolve.mjs', ['--entry', 'work', '--activity', 'task', '--root', repo, '--json'], s.env);
  assert.equal(packet.status, 0, packet.stdout);
  const note = packet.json.missing.find(m => m.kind === 'kit-lock');
  assert.deepEqual([note.installed, note.running], ['0.1.0', '0.2.0'], packet.stdout);
  assert.match(note.message, /kit\.mjs" upgrade inventarch\/alpha-kit ".*" --apply/);
  assert.match(s.kit('status', s.alpha.id, repo).json.drift, /0\.1\.0.*0\.2\.0/);
  const boot = run('bootstrap.mjs', [], s.env, { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: repo }) });
  assert.match(boot.json.hookSpecificOutput.additionalContext, /alpha-kit: lock 0\.1\.0, this plugin runs 0\.2\.0.*kit\.mjs" upgrade/);
  // A lock newer than the plugin: update the plugin, never the other way.
  const ahead = makeRepo(join(s.dir, 'ahead'), { bindings: { format: 1, bindings: { 'work.*': { kit: s.alpha.id, capability: 'alpha-operate' } }, precedence: [], defaults: {} }, lock: lockWith({ packages: [row(s.alpha, '0.9.0', 'e'.repeat(64))] }) });
  const newer = run('resolve.mjs', ['--entry', 'work', '--activity', 'task', '--root', ahead, '--json'], s.env).json.missing.find(m => m.kind === 'kit-lock');
  assert.match(newer.message, /update the ia plugin/);
  assert.doesNotMatch(newer.message, /kit\.mjs/);
});

test('versions compare as semver: a prerelease is older than its release', () => {
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta.1'), 1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.10'), -1);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
});

test('upgrade --apply on a fresh clone restores first, and says the command when that fails', t => {
  const s = setup(t, { needsRestore: true });
  const repo = makeRepo(join(s.dir, 'repo'), { lock: lockWith({ entry: s.older }) });
  const applied = s.kit('upgrade', repo, '--apply');
  assert.equal(applied.status, 0, applied.stdout);
  assert.deepEqual(s.calls().map(c => c[0]), ['restore', 'install']);
  const f = setup(t, { needsRestore: true, restoreUnavailable: true });
  const other = makeRepo(join(f.dir, 'repo'), { lock: lockWith({ entry: f.older }) });
  const before = lockText(other);
  const refused = f.kit('upgrade', other, '--apply');
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.json.error.message, /ia restore --apply --yes/);
  assert.equal(lockText(other), before);
  assert.deepEqual(f.calls().map(c => c[0]), ['restore']);
});

test('a mistyped kit id is refused, not read as a repository', t => {
  const s = setup(t);
  const out = run('kit.mjs', ['upgrade', 'inventarch/alpha-kbb-kit'], s.env, { cwd: makeRepo(join(s.dir, 'repo'), { lock: lockWith({ entry: s.older }) }) });
  assert.equal(out.status, 1, out.stdout);
  assert.equal(out.json.error.code, 'IA-CORE-KIT-UNKNOWN');
});

test('the command an upgrade notice names runs as written', t => {
  const s = setup(t);
  const repo = makeRepo(join(s.dir, 'repo'), { lock: lockWith({ entry: s.older }) });
  const command = s.kit('bind', s.alpha.id, repo, '--install').json.install.upgrade.command;
  const parts = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
  assert.equal(parts[0], 'node');
  const ran = spawnSync(process.execPath, parts.slice(1), { env: s.env, cwd: s.dir, encoding: 'utf8' });
  assert.equal(ran.status, 0, `${command}\n${ran.stdout}${ran.stderr}`);
  assert.equal(JSON.parse(lockText(repo)).entries[0].version, '1.1.0');
});

test('a step that fails after the package moved says what already moved', t => {
  const s = setup(t);
  const gamma = makeKit(s.kitsDir, { folder: 'gamma', id: 'inventarch/gamma-kit', capability: 'gamma-operate', version: '0.2.0' });
  const repo = makeRepo(join(s.dir, 'repo'), { lock: lockWith({ packages: [row(gamma, '0.1.0', 'e'.repeat(64))], entry: s.older }) });
  const out = s.kit('upgrade', repo, '--apply');
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.json.error.message, /already upgraded: inventarch\/alpha-kit@0\.2\.0/);
});

test('the lock is put back by rename, never written in place', t => {
  const s = setup(t, { install: 'refuse' });
  const repo = makeRepo(join(s.dir, 'repo'), { lock: lockWith({ entry: s.older }) });
  const path = join(repo, '.ia', 'distributions.lock.json'), held = join(s.dir, 'held.json'), before = lockText(repo);
  linkSync(path, held);
  assert.equal(s.kit('upgrade', repo, '--apply').status, 1);
  assert.equal(lockText(repo), before);
  assert.notEqual(statSync(path).ino, statSync(held).ino);
});
