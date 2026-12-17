// lib/scratch.mjs (task core-architecture-scripts), ported from
// inventarch-architecture's tests/workspace-toolchain.test.mjs: the copy keeps
// explicit adopted source trees and ignores quoted prose; a nested destination,
// traversal and links are refused; artifact formats; capture runs in the copy
// and leaves the workspace's own snapshot alone; resolveIa answers with the
// core's resolver (a found install, a descriptor passed through) and refuses a
// CLI below 3.x. How the core finds a CLI is tests/cli.test.mjs's.
import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyWorkspace, invokeIa, readArtifact, removeTree, resolveIa, scratchArtifact } from '../scripts/lib/scratch.mjs';
import * as kitScratch from '../config/kits/ia-authoring/scripts/lib/scratch.mjs';
import { sandbox } from './helpers/fixtures.mjs';

function fixture(t) {
  const parent = sandbox(t, 'ia-core-scratch-test-');
  const root = join(parent, 'source'), scratch = join(parent, 'copy');
  mkdirSync(join(root, '.ia', 'src'), { recursive: true });
  mkdirSync(scratch);
  writeFileSync(join(root, '.ia', 'src', 'workspace.ia'), '#! ia 1.0\n@workspace fixture\n');
  return { parent, root, scratch };
}

// A stand-in CLI that answers only `capture`, writing the snapshot into the root it is given.
const CAPTURE_CLI = [
  "import fs from 'node:fs'; import path from 'node:path';",
  "const a = process.argv.slice(2), root = a[a.indexOf('--root') + 1];",
  "if (a[0] !== 'capture') { console.error('only capture is expected, got ' + a[0]); process.exit(2); }",
  "const file = path.join(root, '.ia/work/snapshot/current.json'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ format: 'ia-snapshot-1', records: [], counts: { errors: 0, notEvaluated: 2 } }));",
].join('\n');

function installCli(dir, version) {
  const pkg = join(dir, 'node_modules', '@inventarch', 'cli');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@inventarch/cli', version, bin: 'bin/ia.mjs' }));
  writeFileSync(join(pkg, 'bin', 'ia.mjs'), CAPTURE_CLI);
  return pkg;
}

function withoutCliEnv(t) {
  const saved = { IA_CLI_PATH: process.env.IA_CLI_PATH, IA_METHOD_CLI: process.env.IA_METHOD_CLI };
  delete process.env.IA_CLI_PATH; delete process.env.IA_METHOD_CLI;
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v; });
}

test('the copy keeps explicit adopted source trees and their pins, and ignores quoted prose', t => {
  const { root, scratch } = fixture(t);
  mkdirSync(join(root, 'vendor', 'public', '.ia', 'src'), { recursive: true });
  writeFileSync(join(root, 'vendor', 'public', '.ia', 'src', 'a.ia'), '#! ia 1.0\n');
  const binding = { version: 1, adopted: [{ id: 'public', path: 'vendor/public', revision: 'a'.repeat(64) }] };
  writeFileSync(join(root, '.ia', 'workspace.json'), JSON.stringify(binding));
  writeFileSync(join(root, '.ia', 'src', 'prose.ia'), '#! ia 1.0\n@spec prose\n  meaning\n    says "missing-root @authored"\n');
  mkdirSync(join(root, '.ia', 'work'), { recursive: true });
  writeFileSync(join(root, '.ia', 'work', 'state.json'), '{}');
  const result = copyWorkspace(root, scratch);
  assert.deepEqual(result.sourceRoots, ['vendor/public']);
  assert.deepEqual(JSON.parse(readFileSync(join(scratch, '.ia', 'workspace.json'), 'utf8')), binding);
  assert.ok(existsSync(join(scratch, 'vendor', 'public', '.ia', 'src', 'a.ia')));
  assert.ok(!existsSync(join(scratch, '.ia', 'work')), '.ia/work is never copied');
});

test('the copy takes the bindings file only as the plugin reads it: the bytes it admitted, and nothing the reader refuses', t => {
  const { parent, root, scratch } = fixture(t);
  const sidecar = join(root, '.ia', 'bindings.json');
  const valid = JSON.stringify({ format: 1, bindings: { 'work.task': { kit: 'inventarch/a-kit', capability: 'a' } } });
  writeFileSync(sidecar, valid);
  chmodSync(sidecar, 0o640);
  // Any later read of the sidecar would see other bytes: the copy holds the bytes the reader admitted, not a re-read.
  const reader = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (path, ...rest) {
    if (String(path).toLowerCase().endsWith(join('.ia', 'bindings.json'))) return Buffer.from('{"format":1,"bindings":{}}');
    return reader.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  try { copyWorkspace(root, scratch); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(join(scratch, '.ia', 'bindings.json'), 'utf8'), valid);
  if (process.platform !== 'win32') assert.equal(statSync(join(scratch, '.ia', 'bindings.json')).mode & 0o777, 0o640, 'its access is kept');
  writeFileSync(sidecar, valid);
  const folds = (() => { writeFileSync(join(parent, 'probe'), ''); try { return existsSync(join(parent, 'PROBE')); } finally { rmSync(join(parent, 'probe')); } })();
  // A second name for an outside file, under its own name or another case of it, is refused before anything is copied.
  writeFileSync(join(parent, 'outside.json'), valid);
  for (const [index, name] of ['bindings.json', ...(folds ? ['BINDINGS.JSON'] : [])].entries()) {
    rmSync(sidecar, { force: true });
    linkSync(join(parent, 'outside.json'), join(root, '.ia', name));
    const target = join(parent, `copy-linked-${index}`);
    mkdirSync(target);
    assert.throws(() => copyWorkspace(root, target), e => e.code === 'IA-CORE-BINDINGS-UNSAFE', name);
    assert.deepEqual(readdirSync(target), [], name);
    rmSync(join(root, '.ia', name));
  }
  // A file named like the sidecar in another case is the sidecar on a volume that folds case, copied as its bytes; on
  // a case-sensitive volume it is refused, since a copy on a volume that folds case would read it as the sidecar.
  writeFileSync(join(root, '.ia', 'BINDINGS.JSON'), valid);
  mkdirSync(join(parent, 'copy-case'));
  if (folds) {
    copyWorkspace(root, join(parent, 'copy-case'));
    assert.deepEqual(readdirSync(join(parent, 'copy-case', '.ia')).filter(entry => entry.toLowerCase() === 'bindings.json'), ['bindings.json']);
  } else assert.throws(() => copyWorkspace(root, join(parent, 'copy-case')), e => e.code === 'IA-CORE-BINDINGS-UNSAFE' && /only in case/.test(e.message));
  rmSync(join(root, '.ia', 'BINDINGS.JSON'));
  // More than the reader holds, or bytes that are not exact UTF-8, are refused too.
  writeFileSync(sidecar, valid + ' '.repeat(4 * 1024 * 1024));
  mkdirSync(join(parent, 'copy-big'));
  assert.throws(() => copyWorkspace(root, join(parent, 'copy-big')), e => e.code === 'IA-CORE-BINDINGS-UNSAFE');
  writeFileSync(sidecar, Buffer.concat([Buffer.from('{"format":1,"bindings":{},"x":"'), Buffer.from([0xff]), Buffer.from('"}')]));
  mkdirSync(join(parent, 'copy-bytes'));
  assert.throws(() => copyWorkspace(root, join(parent, 'copy-bytes')), e => e.code === 'IA-CORE-BINDINGS-MALFORMED');
});

test('a bindings file replaced, added or removed while the workspace is copied refuses the copy', t => {
  const { parent, root } = fixture(t);
  const sidecar = join(root, '.ia', 'bindings.json');
  const valid = JSON.stringify({ format: 1, bindings: {} });
  const copier = fs.cpSync;
  const during = (change, index) => {
    const target = join(parent, `copy-during-${index}`);
    mkdirSync(target);
    t.mock.method(fs, 'cpSync', function (...args) { change(); return copier.apply(this, args); });
    syncBuiltinESMExports();
    try { assert.throws(() => copyWorkspace(root, target), e => e.code === 'IA-CORE-BINDINGS-UNSAFE', String(index)); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  };
  // An editor's atomic save: a new file renamed over the name.
  writeFileSync(sidecar, valid);
  during(() => { writeFileSync(`${sidecar}.saving`, JSON.stringify({ format: 1, bindings: { 'work.task': 7 } })); renameSync(`${sidecar}.saving`, sidecar); }, 0);
  // One that appears after none was found, and one that goes away after it was read.
  rmSync(sidecar);
  during(() => writeFileSync(sidecar, valid), 1);
  during(() => rmSync(sidecar), 2);
});

test('a volume that reports inode 0 or all ones cannot prove the copy met the file read: the copy refuses it, and a large inode copies', t => {
  const { parent, root } = fixture(t);
  const sidecar = join(root, '.ia', 'bindings.json');
  const valid = JSON.stringify({ format: 1, bindings: {} });
  writeFileSync(sidecar, valid);
  const real = fs.statSync(sidecar, { bigint: true });
  // The sidecar's bigint stats carry `ino` once the copy has started, or throughout.
  const report = (ino, throughout) => {
    let copying = false;
    for (const name of ['statSync', 'lstatSync', 'fstatSync']) {
      const original = fs[name];
      t.mock.method(fs, name, function (...args) {
        const stats = original.apply(this, args);
        if (!(throughout || copying) || typeof stats?.ino !== 'bigint' || stats.dev !== real.dev || stats.ino !== real.ino) return stats;
        return Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, { ino });
      });
    }
    const copier = fs.cpSync;
    t.mock.method(fs, 'cpSync', function (...args) { copying = true; return copier.apply(this, args); });
    syncBuiltinESMExports();
  };
  // Node gives a bigint inode of all ones as -1n.
  for (const [index, ino] of [0n, -1n].entries()) {
    const target = join(parent, `copy-inode-${index}`);
    mkdirSync(target);
    report(ino, false);
    try {
      assert.throws(() => copyWorkspace(root, target), e => e.code === 'IA-CORE-BINDINGS-UNSAFE' && e.message.includes(`(the volume reports inode ${BigInt.asUintN(64, ino)}, so a file's identity cannot be proven)`), `inode ${ino}`);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  }
  const target = join(parent, 'copy-inode-large');
  mkdirSync(target);
  report(-2n, true);
  try { copyWorkspace(root, target); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(join(target, '.ia', 'bindings.json'), 'utf8'), valid, 'a large inode is an identity like any other');
});

test('removeTree removes a copy whose folders were made read-only, so a refused copy leaves nothing behind', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs POSIX permissions that bind removal' }, t => {
  const { parent } = fixture(t);
  const tree = join(parent, 'tree');
  mkdirSync(join(tree, 'locked'), { recursive: true });
  writeFileSync(join(tree, 'locked', 'file'), 'x');
  chmodSync(join(tree, 'locked'), 0o555);
  removeTree(tree);
  assert.ok(!existsSync(tree));
});

test('a workspace whose .ia the process may only read is copied with its bindings', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs POSIX permissions that bind the copier' }, t => {
  const { root, scratch } = fixture(t);
  const valid = JSON.stringify({ format: 1, bindings: {} });
  writeFileSync(join(root, '.ia', 'bindings.json'), valid);
  chmodSync(join(root, '.ia'), 0o555);
  try {
    copyWorkspace(root, scratch);
    assert.equal(readFileSync(join(scratch, '.ia', 'bindings.json'), 'utf8'), valid);
  } finally {
    // Writable again before the sandbox is removed.
    for (const at of [join(root, '.ia'), join(scratch, '.ia')]) try { chmodSync(at, 0o755); } catch { /* not made */ }
  }
});

test('an adopted source root inside .ia, under any case of its name, is refused before it is copied, as the IA runtime refuses one', t => {
  const { parent, root } = fixture(t);
  writeFileSync(join(root, '.ia', 'bindings.json'), JSON.stringify({ format: 1, bindings: {} }));
  mkdirSync(join(root, '.ia', 'work'));
  writeFileSync(join(root, '.ia', 'work', 'state.json'), '{}');
  mkdirSync(join(root, '.ia', 'vendor'));
  const folds = (() => { writeFileSync(join(parent, 'probe'), ''); try { return existsSync(join(parent, 'PROBE')); } finally { rmSync(join(parent, 'probe')); } })();
  // On a volume that folds case, .IA is .ia itself; on one that does not, it is a folder of its own, which a copy on a
  // volume that folds case would merge into the copy's .ia.
  if (!folds) mkdirSync(join(root, '.IA'));
  for (const [index, path] of ['.IA', '.ia/vendor'].entries()) {
    writeFileSync(join(root, '.ia', 'workspace.json'), JSON.stringify({ version: 1, adopted: [{ id: 'inner', path, revision: 'a'.repeat(64) }] }));
    const target = join(parent, `copy-adopted-${index}`);
    mkdirSync(target);
    assert.throws(() => copyWorkspace(root, target), /source binding must name a folder outside \.ia: /, path);
    assert.ok(!existsSync(join(target, '.ia', 'work')), `${path}: .ia/work is never copied`);
  }
});

test('a nested destination and a traversing binding are refused before anything is copied', t => {
  const { root, scratch } = fixture(t);
  const nested = join(root, 'nested');
  mkdirSync(nested);
  assert.throws(() => copyWorkspace(root, nested), /disjoint/);
  assert.deepEqual(readdirSync(nested), []);
  writeFileSync(join(root, '.ia', 'workspace.json'), JSON.stringify({ version: 1, adopted: [{ id: 'bad', path: '../outside', revision: 'a'.repeat(64) }] }));
  assert.throws(() => copyWorkspace(root, scratch), /traversal/);
});

test('links and junctions, in the sources or on an adopted path, are refused rather than followed', t => {
  const { root, scratch } = fixture(t);
  const target = join(root, 'real');
  mkdirSync(join(target, 'public', '.ia', 'src'), { recursive: true });
  writeFileSync(join(target, 'record.ia'), '#! ia 1.0\n');
  try { symlinkSync(target, join(root, '.ia', 'src', 'alias'), process.platform === 'win32' ? 'junction' : 'dir'); } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('fixture link privilege unavailable'); return; }
    throw error;
  }
  assert.throws(() => copyWorkspace(root, scratch), /links or junctions/);
  rmSync(join(root, '.ia', 'src', 'alias'));
  symlinkSync(target, join(root, 'vendor-alias'), process.platform === 'win32' ? 'junction' : 'dir');
  writeFileSync(join(root, '.ia', 'workspace.json'), JSON.stringify({ version: 1, adopted: [{ id: 'public', path: 'vendor-alias/public', revision: 'a'.repeat(64) }] }));
  assert.throws(() => copyWorkspace(root, scratch), /link\/junction alias/);
});

test('artifact formats: a capture snapshot and the older compiled shape, never records-only JSON', t => {
  const { parent } = fixture(t);
  const file = join(parent, 'artifact.json');
  writeFileSync(file, JSON.stringify({ formatVersion: 1, artifact: 'ia.compiled.v1', records: [] }));
  assert.equal(readArtifact(file).format, 'ia.compiled.v1');
  writeFileSync(file, JSON.stringify({ format: 'ia-snapshot-1', records: [] }));
  assert.equal(readArtifact(file).format, 'ia-snapshot-1');
  writeFileSync(file, JSON.stringify({ records: [] }));
  assert.throws(() => readArtifact(file), /unsupported/);
});

test('capture runs in the scratch copy, which is removed, and the workspace\'s own snapshot is left alone', t => {
  const { parent, root } = fixture(t);
  const cli = join(parent, 'capture-cli.mjs');
  writeFileSync(cli, CAPTURE_CLI);
  mkdirSync(join(root, '.ia', 'work', 'snapshot'), { recursive: true });
  const live = join(root, '.ia', 'work', 'snapshot', 'current.json');
  writeFileSync(live, 'unchanged live snapshot');
  const before = readdirSync(tmpdir()).filter(n => n.startsWith('ia-core-scratch-')).length;
  const result = scratchArtifact(root, cli);
  assert.equal(result.profile, 'capture');
  assert.equal(result.artifact.counts.notEvaluated, 2);
  assert.equal(result.admissionErrors, 0);
  assert.equal(readFileSync(live, 'utf8'), 'unchanged live snapshot');
  assert.ok(readdirSync(tmpdir()).filter(n => n.startsWith('ia-core-scratch-')).length <= before, 'the copy is removed');
});

test('resolveIa uses the core resolver: the repository\'s install, a descriptor passed through, and a CLI below 3.x refused', t => {
  withoutCliEnv(t);
  const { parent, root } = fixture(t);
  mkdirSync(join(parent, '.git'));
  const pkg = installCli(parent, '3.3.0');
  const ia = resolveIa(root, undefined, { quiet: true });
  assert.deepEqual(ia, { argv: [process.execPath, join(pkg, 'bin', 'ia.mjs')], version: '3.3.0', source: pkg });
  assert.equal(resolveIa(tmpdir(), ia), ia, 'a scratch copy has no node_modules, so the descriptor resolved first is reused');
  assert.equal(scratchArtifact(root, ia).profile, 'capture');
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@inventarch/cli', version: '2.0.0', bin: 'bin/ia.mjs' }));
  assert.throws(() => resolveIa(root, undefined, { quiet: true }), /IA 2\.x is not supported/);
  assert.throws(() => resolveIa(root, join(pkg, 'bin', 'ia.mjs'), { quiet: true }), /IA 2\.x is not supported/, 'an explicit entry reads its version too');
});

test('IA_CLI_NO_NPX, the plugin resolver\'s switch, still turns the npx fallback off', t => {
  withoutCliEnv(t);
  const { parent, root } = fixture(t);
  mkdirSync(join(parent, '.git'));
  const saved = process.env.IA_CLI_NO_NPX;
  process.env.IA_CLI_NO_NPX = '1';
  t.after(() => { if (saved === undefined) delete process.env.IA_CLI_NO_NPX; else process.env.IA_CLI_NO_NPX = saved; });
  assert.throws(() => resolveIa(root, undefined, { quiet: true }), e => e.code === 'IA-CORE-CLI-MISSING' && /no IA CLI resolved for .* \(npx disabled by IA_CLI_NO_NPX\)/.test(e.message));
});

test('a broken workspace install keeps its own reason, never the no-CLI wording', t => {
  withoutCliEnv(t);
  const { parent, root } = fixture(t);
  mkdirSync(join(parent, '.git'));
  const pkg = installCli(parent, '3.3.0');
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@someone/else', version: '3.3.0', bin: 'bin/ia.mjs' }));
  assert.throws(() => resolveIa(root, undefined, { quiet: true }), e => e.code === 'IA-CORE-CLI-MISSING' && /names @someone\/else, not @inventarch\/cli/.test(e.message) && !/no IA CLI resolved/.test(e.message));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@inventarch/cli', version: '3.3.0', bin: 'bin/gone.mjs' }));
  assert.throws(() => resolveIa(root, undefined, { quiet: true }), e => /has no entry .*gone\.mjs/.test(e.message));
});

// public-cli-3-6-0-handoff: the core's and the ia-authoring kit's invokeIa both start the CLI they resolved with
// IA_NO_HANDOFF=1, also when the caller passes its own environment.
test('invokeIa of the core and of the ia-authoring kit starts the CLI with IA_NO_HANDOFF=1', t => {
  const dir = sandbox(t);
  const fake = join(dir, 'fake-ia.mjs');
  writeFileSync(fake, "process.stdout.write(JSON.stringify({ args: process.argv.slice(2), handoff: process.env.IA_NO_HANDOFF ?? null, marker: process.env.IA_TEST_MARKER ?? null }));");
  const cli = { argv: [process.execPath, fake], version: '3.11.1', source: 'test' };
  for (const [name, invoke] of [['core', invokeIa], ['ia-authoring kit', kitScratch.invokeIa]]) {
    assert.deepEqual(JSON.parse(invoke(cli, ['capture'])), { args: ['capture'], handoff: '1', marker: null }, name);
    assert.deepEqual(JSON.parse(invoke(cli, ['capture'], { env: { ...process.env, IA_TEST_MARKER: 'kept', IA_NO_HANDOFF: '0' } })), { args: ['capture'], handoff: '1', marker: 'kept' }, `${name}: a caller's env keeps its names, never a hand-off`);
  }
});
