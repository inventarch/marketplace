import assert from 'node:assert/strict';
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeKit } from './helpers/fixtures.mjs';
import { publishBindings, readBindings } from '../scripts/lib/binding.mjs';
import { run } from '../scripts/kit.mjs';
import { byName, catalogue } from '../scripts/lib/catalogue.mjs';
import { DEFAULT_KITS_DIR, findKit, listKits } from '../scripts/lib/kit.mjs';

const local = { kit: 'private/notes', capability: 'local' };
function fixture(t, bindings = null) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ia-preset-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.ia');
  mkdirSync(join(dir, 'src'), { recursive: true });
  const file = join(dir, 'bindings.json');
  const lock = join(dir, 'distributions.lock.json');
  const packages = listKits(DEFAULT_KITS_DIR).map(({ id, latest: { version, archive, manifest } }) => ({ id, version, archive, manifest }));
  packages.push({ id: 'inventarch/language', version: '3.2.0' }, { id: local.kit, version: '1.0.0' });
  const save = data => writeFileSync(lock, JSON.stringify(data ?? { packages }));
  save();
  if (bindings) writeFileSync(file, JSON.stringify({ format: 1, bindings: {}, ...bindings }));
  return { root, file, packages, save, agent: (...args) => run(['agent', root, ...args]) };
}

test('nine public names resolve to unique existing releases', () => {
  assert.equal(new Set(catalogue.map(row => row.id)).size, 9);
  for (const row of catalogue) {
    assert.match(row.name, /^ia-[a-z]+$/);
    assert.equal(findKit(row.name, DEFAULT_KITS_DIR).id, row.id);
  }
  assert.throws(() => findKit('ia-git', DEFAULT_KITS_DIR + '-missing'));
});

test('clean preview, guarded apply, repeat, and later repository selection', t => {
  const { agent, file } = fixture(t);
  const p = agent();
  assert.deepEqual(p.blockers, []);
  assert.equal(p.routes.length, 51);
  assert.equal(p.kits.filter(k => k.selected).length, 3);
  assert.equal(existsSync(file), false);
  assert.throws(() => agent('--apply'), /digest/);
  assert.throws(() => agent('--with', 'ia-repo', '--apply', '--digest', p.digest), /Stale/);
  assert.equal(agent('--apply', '--digest', p.digest).applied, true);
  const bytes = readFileSync(file);
  assert.equal(JSON.parse(bytes).bindings['knowledge.vocabulary'].kit, byName('ia-method').id);
  const again = agent();
  assert.equal(agent('--apply', '--digest', again.digest).status, 'unchanged');
  assert.deepEqual(readFileSync(file), bytes);
  const repo = agent('--with', 'ia-repo', '--require', 'check-layers');
  assert.deepEqual(repo.routes.filter(r => r.reason === 'add').map(r => r.key), ['delivery.repo-structure']);
  assert.equal(repo.routes.find(r => r.key === 'delivery.repo-structure').after.kit, byName('ia-repo').id);
});

test('existing private wildcards and defaults survive exact recommendations', t => {
  const { agent, file } = fixture(t, { bindings: { 'knowledge.*': local }, defaults: { delivery: local } });
  const p = agent('--with', 'ia-repo');
  for (const key of ['knowledge.vocabulary', 'delivery.repo-structure']) {
    const route = p.routes.find(r => r.key === key);
    assert.equal(route.reason, 'preserve');
    assert.equal(route.after.kit, local.kit);
  }
  agent('--with', 'ia-repo', '--apply', '--digest', p.digest);
  const data = JSON.parse(readFileSync(file));
  assert.equal(data.bindings['knowledge.vocabulary'], undefined);
  assert.equal(data.bindings['delivery.*'], undefined);
  assert.deepEqual(data.defaults.delivery, local);
});

test('unranked conflicts refuse without touching the sidecar', t => {
  const { agent, file } = fixture(t, { bindings: { 'work.*': [local, { ...local, kit: 'other' }] } });
  const original = readFileSync(file);
  assert.throws(agent, { code: 'IA-CORE-CONFLICT' });
  assert.deepEqual(readFileSync(file), original);
});

test('required checks cannot fall through to general delivery', t => {
  const { agent, file } = fixture(t);
  assert.equal(agent('--require', 'check-layers').status, 'refused');
  assert.equal(agent('--with', 'ia-repo', '--require', 'check-layers').status, 'preview');
  assert.throws(() => agent('--with', 'ia-connect'), /Unknown/);
  assert.equal(existsSync(file), false);
});

test('a private kit folder still resolves when a public alias has the same name', t => {
  const { root } = fixture(t);
  const folder = join(root, 'kits');
  makeKit(folder, { folder: 'ia-repo-law', id: 'inventarch/ia-repo-law-kit' });
  makeKit(folder, { folder: 'ia-git', id: 'acme/ia-git-kit' });
  assert.equal(findKit('ia-git', folder).id, 'acme/ia-git-kit');
  assert.equal(findKit('inventarch/ia-repo-law-kit', folder).id, 'inventarch/ia-repo-law-kit');
});

test('an unrelated unselected replacement does not block the core preset', t => {
  const { agent, packages, save } = fixture(t);
  save({ packages: [...packages.filter(k => k.id !== byName('ia-git').id), { id: 'inventarch/ia-git-kit' }] });
  assert.equal(agent().status, 'preview');
  assert.equal(agent('--with', 'ia-git').status, 'refused');
});

test('a binding writer cannot race the last preset comparison', t => {
  const { root, file } = fixture(t, { bindings: {} });
  const pending = readBindings(root);
  publishBindings(root, pending, { beforeWrite() {
    const second = readBindings(root);
    second.bindings['work.task'] = [local];
    assert.throws(() => publishBindings(root, second, { timeoutMs: 0 }), /timed out/);
  } });
  assert.deepEqual(JSON.parse(readFileSync(file)).bindings, {});
});

test('package carrier works, mismatched release and mixed identity block', t => {
  const { agent, packages, save } = fixture(t);
  save({ packages: packages.slice(9), entries: [{ kind: 'package', kits: packages.slice(0, 9) }] });
  assert.equal(agent('--with', 'ia-git,ia-slack').status, 'preview');
  packages.push({ id: 'inventarch/ia-git-kit' });
  save();
  assert.equal(agent().status, 'refused');
  packages.pop();
  packages.find(k => k.id === byName('ia-method').id).archive = '0'.repeat(64);
  save();
  assert.equal(agent().status, 'refused');
});

test('a task pin is reported and a revision change invalidates apply', t => {
  const { agent, file, root } = fixture(t);
  const original = process.env.IA_CORE_RUN_ROOT;
  process.env.IA_CORE_RUN_ROOT = root;
  t.after(() => {
    if (original === undefined) delete process.env.IA_CORE_RUN_ROOT;
    else process.env.IA_CORE_RUN_ROOT = original;
  });
  const pin = revision => writeFileSync(join(root, 'binding.json'), JSON.stringify({
    format: 3, revision, workspace: { root }, kits: { [local.kit]: { version: '1.0.0' } },
    keys: { 'work.task': local },
  }));
  pin(1);
  const p = agent();
  assert.equal(p.routes.find(r => r.key === 'work.task').task.kit, local.kit);
  pin(2);
  assert.throws(() => agent('--apply', '--digest', p.digest), /Stale/);
  assert.equal(existsSync(file), false);
});

test('private metadata survives refusal and byte changes invalidate a preview', t => {
  const { agent, file } = fixture(t, { privateMetadata: { retain: true } });
  const original = readFileSync(file);
  assert.throws(agent, /unsupported private fields/);
  assert.deepEqual(readFileSync(file), original);
  const minimal = JSON.stringify({ format: 1, bindings: {} });
  writeFileSync(file, minimal);
  const { digest } = agent();
  writeFileSync(file, minimal + ' ');
  assert.throws(() => agent('--apply', '--digest', digest), /Stale/);
  assert.equal(readFileSync(file, 'utf8'), minimal + ' ');
});

test('unavailable private provider and duplicate package both block activation', t => {
  const { agent, packages, save } = fixture(t, { bindings: { 'knowledge.*': local } });
  const entry = packages.pop();
  save();
  assert.ok(agent().blockers.includes('Missing bound provider: ' + local.kit));
  packages.push(entry, entry);
  save();
  assert.ok(agent().blockers.includes('Duplicate bound provider: ' + local.kit));
});
