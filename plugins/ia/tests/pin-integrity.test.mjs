import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { doorProjects, readPin, writePin } from '../scripts/lib/pin.mjs';
import { sameWorkspace } from '../scripts/lib/workspace.mjs';
import { sandbox } from './helpers/fixtures.mjs';

const moduleUrl = new URL('../scripts/lib/pin.mjs', import.meta.url).href;
const record = root => ({ workspace: { root }, task: 'task', kits: {}, keys: {} });

test('concurrent writers with one expected revision have one CAS winner and immutable history', async t => {
  const root = sandbox(t, 'ia-pin-cas-'), initial = writePin(root, record(root));
  const before = readFileSync(join(root, 'binding.json'));
  const script = join(root, 'writer.mjs');
  writeFileSync(script, `import { writePin } from ${JSON.stringify(moduleUrl)};
try { writePin(process.argv[2], JSON.parse(process.argv[3]), JSON.parse(process.argv[4])); } catch (error) { process.stdout.write(error.code); process.exit(1); }
`);
  const attempt = marker => new Promise(done => {
    const child = spawn(process.execPath, [script, root, JSON.stringify({ ...record(root), marker }), JSON.stringify(initial)], { windowsHide: true });
    let stdout = '';
    child.stdout.on('data', bytes => { stdout += bytes; });
    child.on('close', code => done({ code, stdout }));
  });
  const results = await Promise.all([attempt('one'), attempt('two')]);
  assert.deepEqual(results.map(result => result.code).sort(), [0, 1]);
  assert.equal(results.find(result => result.code === 1).stdout, 'IA-CORE-PIN-CONFLICT');
  assert.deepEqual(readFileSync(join(root, 'binding.1.json')), before);
  assert.equal(JSON.parse(readFileSync(join(root, 'binding.json'))).revision, 2);
  assert.equal(existsSync(join(root, '.binding.lock')), false);
});

test('a stale writer cannot discard keys; sequential updates preserve complete history', t => {
  const root = sandbox(t, 'ia-pin-sequential-'), one = writePin(root, record(root));
  const two = writePin(root, { ...record(root), keys: { first: { kit: 'a', capability: 'one' } } }, one);
  const secondBytes = readFileSync(join(root, 'binding.json'));
  assert.throws(() => writePin(root, { ...record(root), keys: {} }, one), error => error.code === 'IA-CORE-PIN-CONFLICT');
  assert.deepEqual(readFileSync(join(root, 'binding.json')), secondBytes);
  const three = writePin(root, { ...record(root), keys: { ...two.keys, second: { kit: 'b', capability: 'two' } } }, two);
  assert.equal(three.revision, 3);
  assert.deepEqual(Object.keys(three.keys), ['first', 'second']);
  assert.deepEqual(readFileSync(join(root, 'binding.2.json')), secondBytes);
});

test('pinRootFor uses IA_HOME', async t => {
  const { pinRootFor } = await import('../scripts/lib/pin.mjs'), root = sandbox(t, 'ia-pin-home-');
  assert.equal(pinRootFor({ env: { IA_HOME: root }, project: 'p', task: 't' }), join(root, 'work-v1', 'p', 't'));
});

test('an explicit home keeps .ia appended', async t => {
  const { pinRootFor } = await import('../scripts/lib/pin.mjs'), root = sandbox(t, 'ia-pin-home-'), h = join(root, 'h');
  assert.equal(pinRootFor({ env: { IA_HOME: root }, project: 'p', task: 't', home: h }), join(h, '.ia', 'work-v1', 'p', 't'));
});

test('IA_CORE_RUN_ROOT and IA_CORE_CLOSURES_DIR beat IA_HOME', async t => {
  const { pinRootFor } = await import('../scripts/lib/pin.mjs'), { closureStore } = await import('../scripts/lib/home.mjs'), root = sandbox(t, 'ia-pin-home-');
  const env = { IA_HOME: root, IA_CORE_RUN_ROOT: join(root, 'run'), IA_CORE_CLOSURES_DIR: join(root, 'closures') };
  assert.equal(pinRootFor({ env, project: 'p', task: 't' }), join(root, 'run'));
  assert.equal(closureStore(env), join(root, 'closures'));
});

// A volume described by hand, so every platform tests every volume: path -> { real, dev, ino, file }.
const volume = entries => ({
  real: path => { if (!entries[path]?.real) throw new Error(`no real path for ${path}`); return entries[path].real; },
  stat: path => { const at = entries[path]; if (!at || at.unreadable) throw new Error(`cannot stat ${path}`); return { dev: at.dev ?? 1n, ino: at.ino, isDirectory: () => !at.file }; },
});

test('sameWorkspace compares directories, never spellings', () => {
  const ones = 2n ** 64n - 1n;
  const probe = volume({
    '/a/proj': { real: '/a/proj', ino: 7n }, '/a/PROJ': { real: '/a/PROJ', ino: 7n }, '/link': { real: '/a/proj', ino: 7n },
    '/b/Proj': { real: '/b/Proj', ino: 8n }, '/b/proj': { real: '/b/proj', ino: 9n }, '/other/proj': { real: '/other/proj', dev: 2n, ino: 7n },
    '/file': { real: '/file', ino: 7n, file: true }, '/unreadable': { real: '/unreadable', unreadable: true }, '/unresolved': { ino: 7n },
    '/zero/x': { real: '/zero/x', ino: 0n }, '/zero/link': { real: '/zero/x', ino: 0n }, '/zero/X': { real: '/zero/X', ino: 0n }, '/ones/x': { real: '/ones/x', ino: ones }, '/ones/y': { real: '/ones/y', ino: ones },
    '/signed-ones/link': { real: '/ones/x', ino: -1n },
  });
  const same = (a, b) => sameWorkspace(a, b, probe);
  assert.equal(same('/a/proj', '/a/PROJ'), true, 'one directory under two spellings');
  assert.equal(same('/link', '/a/proj'), true, 'a link to the directory');
  assert.equal(same('/b/Proj', '/b/proj'), false, 'two directories whose names differ only by case');
  assert.equal(same('/a/proj', '/other/proj'), false, 'one inode number on two devices');
  assert.equal(same('/a/proj', '/missing'), false);
  assert.equal(same('/missing', '/missing'), false, 'a missing folder is no workspace, even its own');
  assert.equal(same('/a/proj', '/file'), false, 'a file is no workspace');
  assert.equal(same('/a/proj', '/unreadable'), false);
  assert.equal(same('/a/proj', '/unresolved'), false);
  assert.equal(same('/zero/x', '/zero/link'), true, 'no inode: one exact real path');
  assert.equal(same('/zero/x', '/zero/X'), false, 'no inode: the real path is never folded');
  assert.equal(same('/ones/x', '/ones/y'), false, 'an all-ones inode is no identity');
  const signedProbe = { ...probe, stat: path => ({ ...probe.stat(path), ino: -1n }) };
  assert.equal(sameWorkspace('/signed-ones/link', '/ones/x', signedProbe), true, 'signed all-ones admits an exact real path');
  assert.equal(sameWorkspace('/ones/x', '/ones/y', signedProbe), false, 'unavailable file identity requires the same canonical path');
  assert.equal(sameWorkspace(undefined, '/a/proj'), false);
});

const folders = (t, ...names) => {
  const dir = realpathSync.native(sandbox(t, 'ia-pin-owner-'));
  for (const name of names) mkdirSync(join(dir, name), { recursive: true });
  return { dir, pinRoot: join(dir, 'pin'), at: name => join(dir, name) };
};
const snapshot = folder => Object.fromEntries(readdirSync(folder).sort().map(name => [name, readFileSync(join(folder, name), 'utf8')]));
const mismatch = error => error.code === 'IA-CORE-RUN-MISMATCH';

test('readPin refuses a pin of another directory and reads its own through a link', t => {
  const { pinRoot, at } = folders(t, 'a/proj', 'b/proj');
  symlinkSync(at('a/proj'), at('alias'), 'junction');
  writePin(pinRoot, record(at('a/proj')));
  assert.equal(readPin(pinRoot, at('a/proj')).revision, 1);
  assert.equal(readPin(pinRoot, at('alias')).revision, 1);
  assert.throws(() => readPin(pinRoot, at('b/proj')), error => mismatch(error) && error.pinnedRoot === at('a/proj'));
  rmSync(at('a/proj'), { recursive: true });
  assert.throws(() => readPin(pinRoot, at('b/proj')), mismatch, 'a pin whose workspace is gone belongs to nobody else');
});

test('two workspaces whose folder names differ only by case do not share a pin', t => {
  const { pinRoot, at } = folders(t, 'Proj');
  if (existsSync(at('proj'))) return t.skip('this volume folds case');
  mkdirSync(at('proj'));
  const one = writePin(pinRoot, record(at('Proj'))), before = snapshot(pinRoot);
  assert.throws(() => readPin(pinRoot, at('proj')), mismatch);
  assert.throws(() => writePin(pinRoot, record(at('proj')), one), mismatch);
  assert.deepEqual(snapshot(pinRoot), before);
});

test('writePin refuses when the pin on disk belongs to another workspace, and writes nothing', t => {
  const { pinRoot, at } = folders(t, 'a/proj', 'b/proj');
  const mine = writePin(pinRoot, record(at('a/proj')));
  // Replaced after the read by a pin at the same revision, so only the owner tells them apart.
  writeFileSync(join(pinRoot, 'binding.json'), JSON.stringify({ ...mine, workspace: { root: at('b/proj') } }));
  const before = snapshot(pinRoot);
  assert.throws(() => writePin(pinRoot, record(at('a/proj')), mine), error => mismatch(error) && error.pinnedRoot === at('b/proj'));
  assert.throws(() => writePin(pinRoot, record(at('a/proj'))), mismatch, 'a first write too');
  assert.deepEqual(snapshot(pinRoot), before);
});

// Runs one writePin in a child whose write of the history file stops after half the bytes: by a full disk, or with the process.
const interrupted = (t, stop) => {
  const { dir, pinRoot, at } = folders(t, 'proj');
  const one = writePin(pinRoot, record(at('proj'))), before = readFileSync(join(pinRoot, 'binding.json'));
  const script = join(dir, 'interrupted.mjs');
  writeFileSync(script, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFileSync;
fs.writeFileSync = (path, bytes, options) => {
  if (!/binding\\.1\\./.test(path)) return write(path, bytes, options);
  write(path, bytes.slice(0, bytes.length >> 1), options);
  ${stop}
};
syncBuiltinESMExports();
const { writePin } = await import(${JSON.stringify(moduleUrl)});
try { writePin(...JSON.parse(process.argv[2])); } catch (error) { process.stdout.write(error.code); process.exit(1); }
`);
  const child = spawnSync(process.execPath, [script, JSON.stringify([pinRoot, record(at('proj')), one])], { encoding: 'utf8', windowsHide: true });
  const retry = () => {
    assert.equal(writePin(pinRoot, record(at('proj')), one).revision, 2);
    assert.deepEqual(readFileSync(join(pinRoot, 'binding.1.json')), before);
  };
  return { child, pinRoot, before, retry };
};

test('a full disk while history is written leaves no partial file, and a retry succeeds', t => {
  const { child, pinRoot, before, retry } = interrupted(t, "throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });");
  assert.equal(child.stdout, 'ENOSPC', child.stderr);
  assert.deepEqual(snapshot(pinRoot), { 'binding.json': before.toString() });
  retry();
});

test('a writer that dies while history is written leaves no partial revision; after operator recovery a retry succeeds', t => {
  const { child, pinRoot, before, retry } = interrupted(t, 'process.exit(9);');
  assert.equal(child.status, 9, child.stderr);
  assert.equal(existsSync(join(pinRoot, 'binding.1.json')), false, 'the final name never holds partial bytes');
  assert.deepEqual(readFileSync(join(pinRoot, 'binding.json')), before);
  rmSync(join(pinRoot, '.binding.lock'), { recursive: true });
  retry();
});

test('history already published with equal bytes is kept; other bytes refuse', t => {
  const { pinRoot, at } = folders(t, 'proj');
  const one = writePin(pinRoot, record(at('proj'))), bytes = readFileSync(join(pinRoot, 'binding.json'));
  writeFileSync(join(pinRoot, 'binding.1.json'), 'other');
  const before = snapshot(pinRoot);
  assert.throws(() => writePin(pinRoot, record(at('proj')), one), error => error.code === 'IA-CORE-PIN-CONFLICT' && error.message.startsWith(`${join(pinRoot, 'binding.1.json')} `));
  assert.deepEqual(snapshot(pinRoot), before);
  writeFileSync(join(pinRoot, 'binding.1.json'), bytes);
  assert.equal(writePin(pinRoot, record(at('proj')), one).revision, 2);
});

test('an abandoned lock refuses by its path, is never taken over, and removing it recovers', t => {
  const { pinRoot, at } = folders(t, 'proj'), lock = join(pinRoot, '.binding.lock');
  mkdirSync(lock, { recursive: true });
  assert.throws(() => writePin(pinRoot, record(at('proj'))), error => error.code === 'IA-CORE-PIN-CONFLICT'
    && error.message === `task pin is locked at ${lock}; remove that folder if no resolver is running`);
  assert.deepEqual(readdirSync(pinRoot), ['.binding.lock']);
  rmSync(lock, { recursive: true });
  assert.equal(writePin(pinRoot, record(at('proj'))).revision, 1);
});

test('doorProjects names the folder-name project and the workspace-keyed one, each at most 128 characters', () => {
  assert.deepEqual(doorProjects('/a/proj'), { named: 'proj', keyed: 'proj-fae85d11e989f8db' });
  assert.notEqual(doorProjects('/b/proj').keyed, doorProjects('/a/proj').keyed);
  assert.equal(doorProjects('/a/.my repo').named, 'my-repo');
  assert.equal(doorProjects('/a/...').named, 'workspace');
  const { named, keyed } = doorProjects(`/a/${'x'.repeat(200)}`);
  assert.deepEqual([named.length, keyed.length], [128, 128]);
});
