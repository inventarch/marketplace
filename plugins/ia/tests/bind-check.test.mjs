// bind.mjs check (decision public-systems-and-kits-custody): where each kit the bindings name gets its bytes, as one of
// four states. It reads the bindings and the lock, writes nothing and runs nothing: no CLI, no network.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { kitRoutes, ROUTE_STATES } from '../scripts/lib/kit.mjs';
import { readBindings } from '../scripts/lib/binding.mjs';
import { cliCalls, envFor, fakeCli, makeKit, makeRepo, run, sandbox } from './helpers/fixtures.mjs';

const LANGUAGE = { id: 'inventarch/language', version: '3.2.0', archive: 'b'.repeat(64) };
const OPEN = 'inventarch/alpha-kit', CLOSED = 'inventarch/closed-kit', OWN = 'acme/own-kit', ABSENT = 'inventarch/absent-kit';
const row = (id, version = '0.1.0') => ({ id, version, archive: 'c'.repeat(64) });
const hosted = (id, version = '0.9.0') => ({ kind: 'hosted', hosted: true, id, version, archive: 'd'.repeat(64), manifest: 'e'.repeat(64) });
const carrier = (kits, name = '@inventarch/public-kits') => ({ kind: 'package', name, version: '1.0.1', integrity: 'sha512-' + 'E'.repeat(86) + '==', kits });
const bind = (kit, capability = 'operate') => ({ kit, capability });
const bindings = keys => ({ format: 1, bindings: keys, precedence: [], defaults: {} });

// A plugin whose public-kits package carries one kit (alpha), and a stand-in CLI the check must never call.
function setup(t) {
  const dir = sandbox(t, 'ia-core-bindcheck-');
  const kitsDir = join(dir, 'kits');
  makeKit(kitsDir, { folder: 'alpha', id: OPEN, capability: 'operate' });
  const cli = fakeCli(dir, '3.11.1');
  const manifestPath = join(dir, 'public-kits.json');
  writeFileSync(manifestPath, JSON.stringify({ package: '@inventarch/public-kits', version: '1.0.1' }));
  const env = envFor({ cli, kitsDir, temp: dir, extra: { IA_CORE_PUBLIC_KITS: manifestPath } });
  const repo = (name, o) => makeRepo(join(dir, name), o);
  return { dir, env, cli, repo, check: (...args) => run('bind.mjs', ['check', ...args], env) };
}
const stateOf = (json, kit) => json.kits.find(k => k.kit === kit)?.state;

test('each bound kit is reported in exactly one of the four states', t => {
  const s = setup(t);
  const repo = s.repo('repo', {
    bindings: bindings({ 'work.*': bind(OPEN), 'delivery.change': bind(CLOSED), 'delivery.review': bind(CLOSED, 'review'), 'knowledge.*': bind('inventarch/hosted-kit'), 'knowledge.find': bind(ABSENT) }),
    lock: { packages: [LANGUAGE, row(CLOSED, '0.9.2')], entries: [carrier([row(OPEN)]), hosted('inventarch/hosted-kit')] },
  });
  const before = readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8');
  const ran = s.check(repo);
  assert.equal(ran.status, 1, ran.stdout);
  assert.equal(ran.json.ok, false);
  assert.deepEqual(ran.json.kits.map(k => k.kit), [ABSENT, OPEN, CLOSED, 'inventarch/hosted-kit'], 'one row per kit, sorted by id');
  assert.equal(stateOf(ran.json, OPEN), 'installed');
  assert.equal(stateOf(ran.json, 'inventarch/hosted-kit'), 'hosted');
  assert.equal(stateOf(ran.json, CLOSED), 'proprietary-installed-locally');
  assert.equal(stateOf(ran.json, ABSENT), 'no-route');
  assert.deepEqual(ran.json.counts, { installed: 1, hosted: 1, 'proprietary-installed-locally': 1, 'no-route': 1 });
  assert.deepEqual(Object.keys(ran.json.counts), ROUTE_STATES);
  assert.deepEqual(ran.json.failing, [ABSENT]);
  const closed = ran.json.kits.find(k => k.kit === CLOSED);
  assert.deepEqual(closed.keys, ['delivery.change', 'delivery.review'], 'every key that names the kit');
  assert.equal(closed.version, '0.9.2');
  assert.equal(closed.via, 'package');
  assert.equal(closed.publisher, 'inventarch');
  assert.match(ran.json.kits.find(k => k.kit === ABSENT).remedy, /ia install --hosted inventarch\/absent-kit@<version>/);
  assert.equal(readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8'), before, 'the lock is untouched');
  assert.deepEqual(cliCalls(s.cli), [], 'the check never runs the CLI');
});

test('installed, hosted and locally installed kits pass; only a kit with no route fails', t => {
  const s = setup(t);
  const repo = s.repo('repo', {
    bindings: bindings({ 'work.*': bind(OPEN), 'delivery.*': bind(CLOSED), 'knowledge.*': bind('inventarch/hosted-kit') }),
    lock: { packages: [LANGUAGE, row(CLOSED)], entries: [carrier([row(OPEN)]), hosted('inventarch/hosted-kit')] },
  });
  const ran = s.check(repo);
  assert.equal(ran.status, 0, ran.stdout);
  assert.equal(ran.json.ok, true);
  assert.deepEqual(ran.json.failing, []);
});

test('--strict fails a locally installed kit the package does not carry, unless --allow-local names its publisher', t => {
  const s = setup(t);
  const repo = s.repo('repo', {
    bindings: bindings({ 'work.*': bind(OPEN), 'delivery.*': bind(CLOSED), 'knowledge.*': bind(OWN) }),
    lock: { packages: [LANGUAGE, row(CLOSED), row(OWN)], entries: [carrier([row(OPEN)])] },
  });
  assert.equal(s.check(repo).status, 0, 'without --strict both pass');
  const strict = s.check(repo, '--strict');
  assert.equal(strict.status, 1);
  assert.deepEqual(strict.json.failing, [OWN, CLOSED]);
  const own = s.check(repo, '--strict', '--allow-local', 'acme');
  assert.equal(own.status, 1);
  assert.deepEqual(own.json.failing, [CLOSED], "the repository's own publisher is allowed; the other is not");
  assert.deepEqual(own.json.allowLocal, ['acme']);
  assert.equal(stateOf(own.json, OWN), 'proprietary-installed-locally', 'allowing a publisher changes the verdict, never the state');
  const both = s.check(repo, '--strict', '--allow-local=acme, inventarch');
  assert.equal(both.status, 0, both.stdout);
});

test('a direct row for a kit the package carries is installed; a carrier of another name is not the public route', t => {
  const s = setup(t);
  const direct = s.repo('direct', { bindings: bindings({ 'work.*': bind(OPEN) }), lock: { packages: [LANGUAGE, row(OPEN)] } });
  assert.equal(stateOf(s.check(direct).json, OPEN), 'installed');
  const other = s.repo('other', { bindings: bindings({ 'delivery.*': bind(CLOSED) }), lock: { packages: [LANGUAGE], entries: [carrier([row(CLOSED)], '@acme/private-kits')] } });
  const ran = s.check(other);
  assert.equal(stateOf(ran.json, CLOSED), 'proprietary-installed-locally');
  assert.equal(ran.json.kits[0].via, 'entry');
});

test('a hosted pin wins over a local row, and defaults count as bindings', t => {
  const s = setup(t);
  const repo = s.repo('repo', {
    bindings: { ...bindings({ 'delivery.*': bind(CLOSED) }), defaults: { work: bind(ABSENT) } },
    lock: { packages: [LANGUAGE, row(CLOSED, '0.9.0')], entries: [hosted(CLOSED)] },
  });
  const ran = s.check(repo);
  assert.equal(stateOf(ran.json, CLOSED), 'hosted');
  assert.equal(stateOf(ran.json, ABSENT), 'no-route');
  assert.deepEqual(ran.json.kits.find(k => k.kit === ABSENT).keys, ['defaults.work']);
});

test('a kit the package carries with no lock row names the package install as its remedy', t => {
  const s = setup(t);
  const repo = s.repo('repo', { bindings: bindings({ 'work.*': bind(OPEN) }), lock: { packages: [LANGUAGE] } });
  const ran = s.check(repo);
  assert.equal(ran.status, 1);
  assert.match(ran.json.kits[0].remedy, /bind inventarch\/alpha-kit --install --apply/);
});

test('no lock file: every bound kit has no route', t => {
  const s = setup(t);
  const repo = s.repo('repo', { bindings: bindings({ 'delivery.*': bind(CLOSED) }), lock: null });
  const ran = s.check(repo);
  assert.equal(ran.status, 1);
  assert.deepEqual(ran.json.counts, { installed: 0, hosted: 0, 'proprietary-installed-locally': 0, 'no-route': 1 });
});

test('no bindings file: nothing is bound, so the check passes with no kits', t => {
  const s = setup(t);
  const ran = s.check(s.repo('repo'));
  assert.equal(ran.status, 0, ran.stdout);
  assert.deepEqual(ran.json.kits, []);
  assert.equal(ran.json.path, null);
  assert.equal(ran.json.ok, true);
});

test('a malformed lock or hosted pin refuses instead of reporting a state', t => {
  const s = setup(t);
  const twice = s.repo('twice', { bindings: bindings({ 'delivery.*': bind(CLOSED) }), lock: { packages: [LANGUAGE], entries: [hosted(CLOSED), hosted(CLOSED, '0.9.1')] } });
  const ran = s.check(twice);
  assert.equal(ran.status, 1);
  assert.equal(ran.json.error.code, 'IA-CORE-LOCK-MALFORMED');
  const broken = s.repo('broken', { bindings: bindings({ 'delivery.*': bind(CLOSED) }) });
  writeFileSync(join(broken, '.ia', 'distributions.lock.json'), '{ not json');
  assert.equal(s.check(broken).json.error.code, 'IA-CORE-LOCK-MALFORMED');
});

test('usage: an unknown option is exit 2, and outside a workspace the check refuses', t => {
  const s = setup(t);
  const repo = s.repo('repo');
  assert.equal(s.check(repo, '--fix').status, 2);
  assert.equal(s.check(repo, 'extra').status, 2);
  assert.equal(s.check(s.dir).json.error.code, 'IA-CORE-USAGE');
});

test('kitRoutes answers the same rows in process', t => {
  const s = setup(t);
  const repo = s.repo('repo', { bindings: bindings({ 'work.*': bind(OPEN), 'delivery.*': bind(ABSENT) }), lock: { packages: [LANGUAGE], entries: [carrier([row(OPEN)])] } });
  const rows = kitRoutes(repo, readBindings(repo), s.env);
  assert.deepEqual(rows.map(r => [r.kit, r.state]), [[ABSENT, 'no-route'], [OPEN, 'installed']]);
  assert.deepEqual(kitRoutes(repo, null, s.env), []);
});
