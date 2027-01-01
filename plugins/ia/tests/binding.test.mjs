// Bindings: selection by key, wildcard and default; precedence resolving a
// conflict; a conflict without precedence refused with its candidates; no
// binding and no default refused as IA-CORE-NO-METHOD; bind.mjs writing the
// sidecar; and bind.mjs recommend showing a kit's recommended keys and
// writing only those the repository does not bind yet.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { BINDINGS_LIMIT, BindingError, readBindings, selectBinding, writeBindings } from '../scripts/lib/binding.mjs';
import { envFor, makeKit, makeRepo, run, sandbox } from './helpers/fixtures.mjs';

const A = { kit: 'inventarch/a-kit', capability: 'a-review' };
const B = { kit: 'inventarch/b-kit', capability: 'b-review' };

const data = (bindings, extra = {}) => readBindings(makeRepo(sandboxDir, { bindings: { format: 1, bindings, ...extra } }));
let sandboxDir;

test('selection: exact key, then <entry>.*, then defaults.<entry>', t => {
  sandboxDir = sandbox(t);
  const d = data({ 'delivery.review': A, 'delivery.*': B }, { defaults: { knowledge: A } });
  assert.deepEqual(selectBinding(d, 'delivery', 'review'), { ...A, key: 'delivery.review', via: 'exact' });
  assert.deepEqual(selectBinding(d, 'delivery', 'change'), { ...B, key: 'delivery.change', via: 'wildcard' });
  assert.deepEqual(selectBinding(d, 'knowledge', 'find'), { ...A, key: 'knowledge.find', via: 'default' });
});

test('no binding and no default refuses IA-CORE-NO-METHOD, naming the key and the commands that bind one', t => {
  sandboxDir = sandbox(t);
  const d = data({ 'delivery.review': A });
  for (const [entry, activity] of [['work', 'task'], ['delivery', 'change']]) {
    assert.throws(() => selectBinding(d, entry, activity), e => e instanceof BindingError && e.code === 'IA-CORE-NO-METHOD' && e.key === `${entry}.${activity}` && /kit\.mjs list/.test(e.message) && /kit\.mjs bind <kit> --install/.test(e.message) && !/bind\.mjs set/.test(e.message));
  }
  assert.throws(() => selectBinding(null, 'work', 'task'), e => e.code === 'IA-CORE-NO-METHOD');
  assert.throws(() => selectBinding(d, 'other', 'x'), e => e.code === 'IA-CORE-USAGE');
});

test('two bindings for one key without precedence refuse IA-CORE-CONFLICT with the candidates', t => {
  sandboxDir = sandbox(t);
  const d = data({ 'work.task': [A, B] });
  assert.throws(() => selectBinding(d, 'work', 'task'), e => e.code === 'IA-CORE-CONFLICT' && e.key === 'work.task' && JSON.stringify(e.candidates) === JSON.stringify([A, B]));
  // Precedence that ranks only one of them, or ranks them equally, still conflicts.
  assert.throws(() => selectBinding(data({ 'work.task': [A, B] }, { precedence: ['inventarch/other-kit'] }), 'work', 'task'), e => e.code === 'IA-CORE-CONFLICT');
});

test('precedence resolves a conflict: the first listed kit wins', t => {
  sandboxDir = sandbox(t);
  assert.deepEqual(selectBinding(data({ 'work.task': [A, B] }, { precedence: ['inventarch/b-kit', 'inventarch/a-kit'] }), 'work', 'task'), { ...B, key: 'work.task', via: 'exact+precedence' });
  assert.deepEqual(selectBinding(data({ 'work.task': [A, B] }, { precedence: ['inventarch/a-kit'] }), 'work', 'task'), { ...A, key: 'work.task', via: 'exact+precedence' });
});

test('a malformed sidecar is refused rather than read as empty', t => {
  const dir = sandbox(t);
  makeRepo(dir);
  for (const bad of ['{"format":2,"bindings":{}}', '{"format":1,"bindings":{"nokey":{"kit":"a","capability":"b"}}}', '{"format":1,"bindings":{"work.task":{"kit":"a"}}}', 'nope']) {
    writeFileSync(join(dir, '.ia', 'bindings.json'), bad);
    assert.throws(() => readBindings(dir), e => e.code === 'IA-CORE-BINDINGS-MALFORMED', bad);
  }
});

// Whether this machine grants file links: Windows does only with a privilege (Developer Mode or elevation).
const fileLinks = (() => {
  const base = mkdtempSync(join(tmpdir(), 'ia-binding-probe-'));
  try {
    writeFileSync(join(base, 'target'), '');
    symlinkSync(join(base, 'target'), join(base, 'link'), 'file');
    return true;
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return false;
    throw error;
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
})();
// What a command does: read the sidecar, then change what it read (keeping what the read carries to the write).
const readThen = (repo, bindings) => {
  const data = readBindings(repo);
  data.bindings = bindings;
  return data;
};
// An IA-CORE-BINDINGS-UNSAFE refusal with the remedy, giving `reason` when one is named.
const unsafe = (reason = /./) => e => e instanceof BindingError && e.code === 'IA-CORE-BINDINGS-UNSAFE' && /the link or junction on its way/.test(e.message) && reason.test(e.message);
// A link to a folder as the platform makes one (a junction on Windows), and its removal, which leaves the folder alone.
const folderLink = (target, at) => symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
const removeLink = at => {
  try { fs.unlinkSync(at); } catch (error) { if (error.code !== 'EPERM' && error.code !== 'EISDIR') throw error; fs.rmdirSync(at); }
};
// Whether an open is of the sidecar: the reader opens it by its full path, the writer by its name in .ia, which it holds
// as its working folder.
const isSidecar = (path, sidecar) => path === sidecar || path === 'bindings.json';
// Override only the specified fields for this file, whether checked by name or descriptor.
function reportStats(t, at, fields, when = () => true) {
  const real = fs.statSync(at, { bigint: true });
  for (const name of ['statSync', 'lstatSync', 'fstatSync']) {
    const original = fs[name];
    t.mock.method(fs, name, function (...args) {
      const stats = original.apply(this, args);
      if (!when() || typeof stats?.ino !== 'bigint' || stats.dev !== real.dev || stats.ino !== real.ino) return stats;
      return Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, fields);
    });
  }
  syncBuiltinESMExports();
}
const reportInode = (t, at, ino, when) => reportStats(t, at, { ino }, when);

test('the sidecar is read only as a file of the workspace: a second name, a folder, a linked .ia or more than 4 MiB refuse IA-CORE-BINDINGS-UNSAFE and bind nothing', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [A] });
  // A second name for a file outside the workspace, binding another kit.
  const outside = join(dir, 'outside.json');
  writeFileSync(outside, JSON.stringify({ format: 1, bindings: { 'work.task': B } }));
  rmSync(sidecar);
  linkSync(outside, sidecar);
  assert.throws(() => readBindings(repo), unsafe(/a second name for another file/));
  // A folder at the name.
  rmSync(sidecar);
  mkdirSync(sidecar);
  assert.throws(() => readBindings(repo), unsafe(/not a regular file/));
  // One byte past 4 MiB, though it would parse.
  rmSync(sidecar, { recursive: true });
  writeFileSync(sidecar, JSON.stringify({ format: 1, bindings: {} }) + ' '.repeat(4 * 1024 * 1024));
  assert.throws(() => readBindings(repo), unsafe(/more than 4194304 bytes/));
  writeFileSync(sidecar, JSON.stringify({ format: 1, bindings: { 'work.task': A } }));
  // .ia reached through a junction: refused, and refused still when nothing lies behind it.
  const elsewhere = join(dir, 'elsewhere');
  renameSync(join(repo, '.ia'), elsewhere);
  symlinkSync(elsewhere, join(repo, '.ia'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => readBindings(repo), unsafe(/\.ia is a link or junction/));
  rmSync(join(elsewhere, 'bindings.json'));
  assert.throws(() => readBindings(repo), unsafe(/\.ia is a link or junction/));
});

test('a link at the sidecar refuses IA-CORE-BINDINGS-UNSAFE, whatever it points to', { skip: !fileLinks && 'file links need a privilege on Windows' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const outside = join(dir, 'outside.json');
  writeFileSync(outside, JSON.stringify({ format: 1, bindings: { 'work.task': B } }));
  symlinkSync(outside, join(repo, '.ia', 'bindings.json'), 'file');
  assert.throws(() => readBindings(repo), unsafe(/it is a link/));
  rmSync(outside);
  assert.throws(() => readBindings(repo), unsafe(/it is a link/), 'a dangling link is refused, not read as no sidecar');
});

test('a FIFO at the sidecar is refused at once, never waited on', { skip: process.platform === 'win32' && 'FIFOs are POSIX' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  execFileSync('mkfifo', [join(repo, '.ia', 'bindings.json')]);
  // In a child, so a read that waits on the FIFO fails this test instead of holding the runner.
  const module = pathToFileURL(join(import.meta.dirname, '..', 'scripts', 'lib', 'binding.mjs')).href;
  const script = `import(${JSON.stringify(module)}).then(m => { try { m.readBindings(${JSON.stringify(repo)}); console.log('read'); } catch (e) { console.log(e.code, /not a regular file/.test(e.message)); } });`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 5000, encoding: 'utf8' });
  assert.equal(child.stdout.trim(), 'IA-CORE-BINDINGS-UNSAFE true', child.stderr || `signal ${child.signal}`);
});

test('the sidecar holds at most 4 MiB: exactly 4,194,304 bytes are read, one more refuses', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const sidecar = join(repo, '.ia', 'bindings.json');
  const json = JSON.stringify({ format: 1, bindings: { 'work.task': A } });
  assert.equal(BINDINGS_LIMIT, 4_194_304);
  writeFileSync(sidecar, json + ' '.repeat(4_194_304 - json.length));
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [A] });
  writeFileSync(sidecar, json + ' '.repeat(4_194_305 - json.length));
  assert.throws(() => readBindings(repo), unsafe(/more than 4194304 bytes/));
});

test('a root that is missing or is a file refuses IA-CORE-BINDINGS-UNSAFE, and a folder without .ia has no sidecar', t => {
  const dir = sandbox(t);
  assert.throws(() => readBindings(join(dir, 'missing')), unsafe(/workspace root/));
  writeFileSync(join(dir, 'file-root'), '');
  assert.throws(() => readBindings(join(dir, 'file-root')), unsafe(/the workspace root is not a folder/));
  assert.equal(readBindings(join(dir, 'temp')), null);
});

test('a .ia the reader cannot search refuses IA-CORE-BINDINGS-UNSAFE naming the cause, not a filesystem error', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs POSIX permissions that bind the reader' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  chmodSync(join(repo, '.ia'), 0o000);
  // Searchable again even when an assertion stops the test, so the sandbox can be removed.
  t.after(() => { try { chmodSync(join(repo, '.ia'), 0o755); } catch { /* removed already */ } });
  assert.throws(() => readBindings(repo), unsafe(/EACCES/));
  chmodSync(join(repo, '.ia'), 0o755);
});

test('writeBindings refuses a result over 4 MiB, or a linked .ia, before anything is touched', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const data = { bindings: { 'work.task': [A] }, precedence: [], defaults: {} };
  const before = readFileSync(sidecar, 'utf8');
  const huge = { bindings: { 'work.task': Array.from({ length: 60_000 }, (_, i) => ({ kit: `inventarch/kit-${i}`, capability: 'x'.repeat(40) })) }, precedence: [], defaults: {} };
  // The file is fine: the refusal keeps its code and says what to remove, never to replace the file.
  assert.throws(() => writeBindings(repo, huge), e => e instanceof BindingError && e.code === 'IA-CORE-BINDINGS-UNSAFE'
    && e.message === `${sidecar} would hold more than 4194304 bytes: remove keys, candidates or precedence entries`);
  assert.equal(readFileSync(sidecar, 'utf8'), before);
  assert.deepEqual(readdirSync(join(repo, '.ia')).filter(name => name.endsWith('.tmp')), [], 'no file is left beside it');
  // .ia reached through a junction: nothing is written behind it.
  const elsewhere = join(dir, 'elsewhere');
  renameSync(join(repo, '.ia'), elsewhere);
  rmSync(join(elsewhere, 'bindings.json'));
  symlinkSync(elsewhere, join(repo, '.ia'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => writeBindings(repo, data), unsafe(/\.ia is a link or junction/));
  assert.ok(!existsSync(join(elsewhere, 'bindings.json')));
});

test('writeBindings refuses a link at the name and never writes through it', { skip: !fileLinks && 'file links need a privilege on Windows' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const sidecar = join(repo, '.ia', 'bindings.json');
  const outside = join(dir, 'outside.json');
  writeFileSync(outside, 'outside\n');
  symlinkSync(outside, sidecar, 'file');
  assert.throws(() => writeBindings(repo, { bindings: { 'work.task': [A] }, precedence: [], defaults: {} }), unsafe(/it is a link/));
  assert.equal(readFileSync(outside, 'utf8'), 'outside\n', 'the link target is untouched');
  assert.ok(lstatSync(sidecar).isSymbolicLink(), 'the link is left for the operator to replace');
});

test('writeBindings writes a sidecar in place, keeping its access, and refuses one the process may not write', { skip: process.platform === 'win32' && 'POSIX modes' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const inode = statSync(sidecar).ino;
  for (const mode of [0o600, 0o640]) {
    chmodSync(sidecar, mode);
    writeBindings(repo, readThen(repo, { 'work.task': [B] }));
    assert.equal(statSync(sidecar).mode & 0o777, mode, `mode ${mode.toString(8)} kept`);
    assert.equal(statSync(sidecar).ino, inode, 'the same file, written in place');
  }
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] });
  const fresh = makeRepo(join(dir, 'fresh'));
  writeBindings(fresh, { bindings: { 'work.task': [A] }, precedence: [], defaults: {} });
  const probe = join(dir, 'probe');
  writeFileSync(probe, '');
  assert.equal(statSync(join(fresh, '.ia', 'bindings.json')).mode & 0o777, statSync(probe).mode & 0o777, 'a new one as the process creates files');
  if (process.getuid?.() !== 0) {
    chmodSync(sidecar, 0o444);
    const before = readFileSync(sidecar, 'utf8');
    assert.throws(() => writeBindings(repo, readThen(repo, { 'work.task': [A] })), unsafe(/EACCES/));
    assert.equal(readFileSync(sidecar, 'utf8'), before, 'a read-only sidecar is left as it is');
  }
});

test("writeBindings refuses when another file takes the sidecar's name between its look and its open, and writes nothing to either", t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const swapped = JSON.stringify({ format: 1, bindings: { 'work.task': B } });
  const data = readThen(repo, { 'work.task': [A] });
  const original = fs.openSync;
  let swaps = 0;
  t.mock.method(fs, 'openSync', function (path, ...rest) {
    if (isSidecar(path, sidecar) && ++swaps === 1) {
      // The old file stays alive under another name, so the new one cannot reuse its inode.
      fs.renameSync(sidecar, join(dir, 'kept-aside.json'));
      fs.writeFileSync(sidecar, swapped);
    }
    return original.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeBindings(repo, data), unsafe(/changed while it was opened/));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(sidecar, 'utf8'), swapped, 'the file that took the name is left as it is');
});

test('a write its checks refuse once the bytes are out says the file may already hold the new bindings', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json'), aside = join(dir, 'written.json');
  const data = readThen(repo, { 'work.task': [B] });
  const writer = fs.writeSync;
  let taken = false;
  t.mock.method(fs, 'writeSync', function (...args) {
    const count = writer.apply(this, args);
    // Once the bytes are out, another file takes the name; the file written is kept under another name.
    if (!taken) { taken = true; renameSync(sidecar, aside); writeFileSync(sidecar, '{}'); }
    return count;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeBindings(repo, data), unsafe(/\(it changed while it was written, and may already hold the new bindings\)/));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(JSON.parse(readFileSync(aside, 'utf8')).bindings, { 'work.task': B }, 'the file written holds the new bindings');
});

test('a check that throws once the bytes are out says the file may already hold the new bindings, with its cause, and a write that fails says its cause alone', t => {
  const dir = sandbox(t);
  const failing = makeRepo(join(dir, 'failing'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const failed = readThen(failing, { 'work.task': [B] });
  t.mock.method(fs, 'writeSync', () => { throw Object.assign(new Error('write EIO'), { code: 'EIO' }); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeBindings(failing, failed), e => unsafe(/\(it cannot be written: EIO\)/)(e) && !/may already hold/.test(e.message));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const data = readThen(repo, { 'work.task': [B] });
  const writer = fs.writeSync, stater = fs.fstatSync;
  let wrote = false;
  t.mock.method(fs, 'writeSync', function (...args) { wrote = true; return writer.apply(this, args); });
  t.mock.method(fs, 'fstatSync', function (...args) {
    if (wrote) throw Object.assign(new Error('fstat EIO'), { code: 'EIO' });
    return stater.apply(this, args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeBindings(repo, data), unsafe(/\(it cannot be checked once written: EIO, and may already hold the new bindings\)/));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] }, 'the file written holds the new bindings');
});

test('a .ia swapped for a link once the writer holds it gets no file: the file is opened or created in the .ia checked, and the write is refused', t => {
  const dir = sandbox(t);
  for (const existing of [false, true]) {
    const base = join(dir, existing ? 'existing' : 'created');
    const repo = makeRepo(join(base, 'repo'), existing ? { bindings: { format: 1, bindings: { 'work.task': A } } } : {});
    const folder = join(repo, '.ia'), sidecar = join(folder, 'bindings.json'), aside = join(base, 'ia-aside'), outside = join(base, 'outside');
    mkdirSync(outside);
    const data = existing ? readThen(repo, { 'work.task': [B] }) : { bindings: { 'work.task': [B] }, precedence: [], defaults: {} };
    const held = existing ? readFileSync(sidecar, 'utf8') : '';
    const cwd = process.cwd(), opener = fs.openSync;
    let pinned = false;
    t.mock.method(fs, 'openSync', function (path, ...rest) {
      if (isSidecar(path, sidecar)) {
        // Once the writer holds .ia and before it opens the file, .ia becomes a link to an outside folder. Windows
        // refuses to rename a folder that is a working folder, so there .ia stays as it is.
        try { renameSync(folder, aside); folderLink(outside, folder); } catch (error) {
          if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
          pinned = true;
        }
      }
      return opener.call(this, path, ...rest);
    });
    syncBuiltinESMExports();
    let refused;
    try { writeBindings(repo, data); } catch (error) { refused = error; } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    const where = existing ? 'the sidecar read' : 'a new file';
    assert.equal(process.cwd(), cwd, `${where}: the working folder is restored`);
    assert.ok(!existsSync(join(outside, 'bindings.json')), `${where}: no file appears where .ia led`);
    if (pinned) {
      assert.equal(refused, undefined, `${where}: written in the .ia that could not be swapped`);
      assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] }, `${where}: the sidecar holds the new bindings`);
      continue;
    }
    assert.ok(refused instanceof BindingError && refused.code === 'IA-CORE-BINDINGS-UNSAFE', `${where}: ${refused?.message}`);
    assert.equal(readFileSync(join(aside, 'bindings.json'), 'utf8'), held, existing ? 'the sidecar in the .ia checked is left as it was' : 'the new file is created, empty, in the .ia checked');
    assert.match(refused.message, existing ? /\(it changed while it was opened\)/ : /\(it changed while it was created: nothing was written, and the empty file it created is not removed\)/, where);
  }
});

test('the writer holds the .ia it checked before it creates anything: a .ia replaced after its last look, or a root replaced around it, gets no file', t => {
  const dir = sandbox(t);
  // Each replacement returns where .ia led after it and where the .ia checked went.
  const replacements = {
    // .ia becomes a link to an outside folder.
    link: (repo, base) => { renameSync(join(repo, '.ia'), join(base, 'ia-aside')); folderLink(join(base, 'outside'), join(repo, '.ia')); return [join(base, 'outside'), join(base, 'ia-aside')]; },
    // .ia becomes a link to the .ia checked, renamed inside the root.
    linked: repo => { renameSync(join(repo, '.ia'), join(repo, 'ia-real')); folderLink(join(repo, 'ia-real'), join(repo, '.ia')); return [join(repo, 'ia-real'), join(repo, 'ia-real')]; },
    // The root becomes a link to an outside folder, to which the .ia checked moved.
    root: (repo, base) => {
      renameSync(repo, join(base, 'repo-aside'));
      renameSync(join(base, 'repo-aside', '.ia'), join(base, 'outside', '.ia'));
      folderLink(join(base, 'outside'), repo);
      return [join(base, 'outside', '.ia'), join(base, 'outside', '.ia')];
    },
  };
  for (const [kind, replace] of Object.entries(replacements)) {
    const base = join(dir, kind);
    const repo = makeRepo(join(base, 'repo'));
    mkdirSync(join(base, 'outside'));
    const sidecar = join(repo, '.ia', 'bindings.json');
    const cwd = process.cwd(), looker = fs.lstatSync;
    let led = null;
    t.mock.method(fs, 'lstatSync', function (path, ...rest) {
      // Right after the writer's last look at the name, before it holds .ia.
      try { return looker.call(this, path, ...rest); } finally { if (path === sidecar && led === null) led = replace(repo, base); }
    });
    syncBuiltinESMExports();
    let refused;
    try { writeBindings(repo, { bindings: { 'work.task': [B] }, precedence: [], defaults: {} }); } catch (error) { refused = error; } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(process.cwd(), cwd, `${kind}: the working folder is restored`);
    for (const at of led) assert.ok(!existsSync(join(at, 'bindings.json')), `${kind}: no file appears in ${at}`);
    assert.ok(unsafe(kind === 'root' ? /\(\.ia is not in the workspace root it was\)/ : /\(\.ia is not the folder it was\)/)(refused), `${kind}: ${refused?.message}`);
  }
});

test('the writer takes a workspace root named relative to the working folder, which it leaves as it was', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const data = readThen(repo, { 'work.task': [B] });
  const cwd = process.cwd();
  process.chdir(dir);
  try { writeBindings('repo', data); assert.equal(process.cwd(), dir); } finally { process.chdir(cwd); }
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] });
});

test('the writer checks that the folder it entered is the .ia it checked, even when .ia is put back right after it entered', { skip: process.platform === 'win32' && "Windows resolves '.' through the working folder's path" }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const folder = join(repo, '.ia');
  mkdirSync(join(repo, 'other'));
  const cwd = process.cwd(), enter = process.chdir;
  let entered = false;
  t.mock.method(process, 'chdir', function (at) {
    if (at !== folder || entered) return enter.call(this, at);
    // .ia leads to another folder of the root as the writer enters it, and is put back right after.
    entered = true;
    renameSync(folder, join(dir, 'ia-aside'));
    folderLink(join(repo, 'other'), folder);
    try { return enter.call(this, at); } finally { removeLink(folder); renameSync(join(dir, 'ia-aside'), folder); }
  });
  let refused;
  try { writeBindings(repo, { bindings: { 'work.task': [B] }, precedence: [], defaults: {} }); } catch (error) { refused = error; } finally { t.mock.restoreAll(); }
  assert.equal(process.cwd(), cwd, 'the working folder is restored');
  assert.ok(entered, 'the writer entered .ia');
  assert.ok(!existsSync(join(repo, 'other', 'bindings.json')) && !existsSync(join(folder, 'bindings.json')), 'no file is created');
  assert.ok(unsafe(/\(\.ia is not the folder it was\)/)(refused), refused?.message);
});

test('every command that writes the sidecar refuses one the reader refuses, and leaves it as it was', t => {
  const dir = sandbox(t);
  const kitsDir = join(dir, 'kits');
  const kit = makeKit(kitsDir, { folder: 'alpha', id: 'inventarch/alpha-kit', capability: 'alpha-design' });
  writeFileSync(join(kit.dir, 'bindings.json'), JSON.stringify({ format: 1, recommend: { 'delivery.design': { capability: kit.capability } } }));
  const env = envFor({ cli: 'none', kitsDir, temp: dir });
  const outside = join(dir, 'outside.json');
  const held = JSON.stringify({ format: 1, bindings: { 'work.task': B } });
  writeFileSync(outside, held);
  const commands = {
    'bind.mjs set': repo => ['bind.mjs', ['set', 'delivery.review', A.kit, A.capability, repo]],
    'bind.mjs default': repo => ['bind.mjs', ['default', 'knowledge', A.kit, 'a-read', repo]],
    'bind.mjs precedence': repo => ['bind.mjs', ['precedence', B.kit, A.kit, '--root', repo]],
    'bind.mjs recommend --apply': repo => ['bind.mjs', ['recommend', kit.id, repo, '--apply']],
    'kit.mjs rebind --apply': repo => ['kit.mjs', ['rebind', B.kit, kit.id, repo, '--apply']],
  };
  for (const [name, command] of Object.entries(commands)) {
    const repo = makeRepo(join(dir, name.replace(/[^a-z]+/g, '-')));
    linkSync(outside, join(repo, '.ia', 'bindings.json'));
    const [script, args] = command(repo);
    const refused = run(script, args, env);
    assert.notEqual(refused.status, 0, name);
    assert.match(refused.stdout + refused.stderr, /IA-CORE-BINDINGS-UNSAFE/, name);
    assert.equal(readFileSync(outside, 'utf8'), held, name);
  }
});

test('a command refuses to write over a sidecar that changed, appeared or went away since it read it, and leaves what is there', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const changed = c => e => e instanceof BindingError && e.code === 'IA-CORE-BINDINGS-CHANGED' && /run the command again/.test(e.message) && c.test(e.message);
  // An editor saves while the command works (a new file renamed over the name).
  const read = readThen(repo, { 'work.task': [B] });
  const saved = JSON.stringify({ format: 1, bindings: { 'knowledge.*': A } });
  writeFileSync(`${sidecar}.saving`, saved);
  renameSync(`${sidecar}.saving`, sidecar);
  assert.throws(() => writeBindings(repo, read), changed(/changed since/));
  assert.equal(readFileSync(sidecar, 'utf8'), saved);
  // The same file written in place since the read.
  const again = readThen(repo, { 'work.task': [B] });
  writeFileSync(sidecar, JSON.stringify({ format: 1, bindings: { 'knowledge.*': B } }));
  assert.throws(() => writeBindings(repo, again), changed(/changed since/));
  // A sidecar that appears after a command found none, and one that went away after it was read.
  const fresh = makeRepo(join(dir, 'fresh'));
  assert.equal(readBindings(fresh), null);
  writeFileSync(join(fresh, '.ia', 'bindings.json'), saved);
  assert.throws(() => writeBindings(fresh, { bindings: { 'work.task': [A] }, precedence: [], defaults: {} }), changed(/written since/));
  const gone = readThen(repo, { 'work.task': [A] });
  rmSync(sidecar);
  assert.throws(() => writeBindings(repo, gone), changed(/removed since/));
  assert.ok(!existsSync(sidecar));
});

test('a same-size bindings edit survives even when both saves have identical timestamps', t => {
  const repo = makeRepo(join(sandbox(t), 'repo'));
  const sidecar = join(repo, '.ia', 'bindings.json');
  const before = JSON.stringify({ format: 1, bindings: { 'work.task': A } });
  const saved = JSON.stringify({ format: 1, bindings: { 'work.task': B } });
  assert.equal(Buffer.byteLength(before), Buffer.byteLength(saved));
  writeFileSync(sidecar, before);
  const { mtimeNs, ctimeNs } = statSync(sidecar, { bigint: true });
  const pending = readThen(repo, { 'knowledge.*': [A] });
  writeFileSync(sidecar, saved);
  // A volume may report the same tick for both saves. Keep the actual inode, size and bytes.
  reportStats(t, sidecar, { mtimeNs, ctimeNs });
  try {
    assert.throws(() => writeBindings(repo, pending), { code: 'IA-CORE-BINDINGS-CHANGED' });
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(sidecar, 'utf8'), saved);
});

test('a writer leaves both files untouched if the sidecar is replaced during the byte comparison', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json'), aside = join(dir, 'previous.json');
  const pending = readThen(repo, { 'work.task': [B] });
  const before = readFileSync(sidecar, 'utf8');
  const saved = JSON.stringify({ format: 1, bindings: { 'knowledge.*': B } });
  const reader = fs.readSync;
  let replaced = false;
  t.mock.method(fs, 'readSync', function (...args) {
    const count = reader.apply(this, args);
    if (!replaced) {
      replaced = true;
      renameSync(sidecar, aside);
      writeFileSync(sidecar, saved);
    }
    return count;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeBindings(repo, pending), unsafe(/changed while it was checked/));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(aside, 'utf8'), before);
  assert.equal(readFileSync(sidecar, 'utf8'), saved);
});

test('a command refuses to write over a sidecar another command wrote in place between its look and its open, and that edit stays', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const inode = statSync(sidecar).ino;
  const first = readThen(repo, { 'work.task': [B] });
  const opener = fs.openSync;
  let raced = false;
  t.mock.method(fs, 'openSync', function (path, ...rest) {
    if (isSidecar(path, sidecar) && !raced) {
      // Once the first command has looked at the sidecar and before it opens it, a second one binds another key,
      // written in place on the same file.
      raced = true;
      const second = readBindings(repo);
      second.bindings = { ...second.bindings, 'knowledge.*': [A] };
      writeBindings(repo, second);
    }
    return opener.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  let refused;
  try { writeBindings(repo, first); } catch (error) { refused = error; } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(statSync(sidecar).ino, inode, 'both commands wrote the same file');
  assert.deepEqual(readBindings(repo).bindings, { 'work.task': [A], 'knowledge.*': [A] }, "the second command's edit stays");
  assert.ok(refused instanceof BindingError && refused.code === 'IA-CORE-BINDINGS-CHANGED' && /changed since this command read it: run the command again/.test(refused.message), refused?.message);
});

test('a volume that reports inode 0 or all ones cannot prove a file is the one looked at: the reader and the writer refuse it, and a large inode reads and writes as any other', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const held = readFileSync(sidecar, 'utf8');
  // Node gives a bigint inode of all ones as -1n.
  for (const ino of [0n, -1n]) {
    const reported = new RegExp(`\\(the volume reports inode ${BigInt.asUintN(64, ino)}, so a file's identity cannot be proven\\)`);
    reportInode(t, sidecar, ino);
    try { assert.throws(() => readBindings(repo), unsafe(reported), `reader, inode ${ino}`); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    // The writer on its own: the command read the file where its volume gave it an identity.
    const data = readThen(repo, { 'work.task': [B] });
    reportInode(t, sidecar, ino);
    try { assert.throws(() => writeBindings(repo, data), unsafe(reported), `writer, inode ${ino}`); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(readFileSync(sidecar, 'utf8'), held, `inode ${ino}: the file is left as it was`);
  }
  // A large inode, which Node gives as a negative bigint, is an identity like any other.
  reportInode(t, sidecar, -2n);
  try {
    writeBindings(repo, readThen(repo, { 'work.task': [B] }));
    assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] });
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('a check that cannot prove an identity once the bytes are out keeps its reason and says the file may already hold the new bindings', t => {
  const dir = sandbox(t);
  // The file's final look by name, .ia's, and the root's, each reporting inode 0 once the bytes are written.
  for (const [what, of] of [['file', repo => join(repo, '.ia', 'bindings.json')], ['.ia', repo => join(repo, '.ia')], ['root', repo => repo]]) {
    const repo = makeRepo(join(dir, what.replace('.', 'dot-')), { bindings: { format: 1, bindings: { 'work.task': A } } });
    const data = readThen(repo, { 'work.task': [B] });
    const writer = fs.writeSync;
    let wrote = false;
    t.mock.method(fs, 'writeSync', function (...args) { wrote = true; return writer.apply(this, args); });
    reportInode(t, of(repo), 0n, () => wrote);
    try {
      assert.throws(() => writeBindings(repo, data), unsafe(/\(the volume reports inode 0, so a file's identity cannot be proven; it may already hold the new bindings\)/), what);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] }, `${what}: the file written holds the new bindings`);
  }
});

test('the reader refuses a file whose opened size is past the bound before it allocates or reads a byte', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const stat = fs.fstatSync, read = fs.readSync;
  let reads = 0;
  t.mock.method(fs, 'fstatSync', function (...args) {
    const stats = stat.apply(this, args);
    return Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, { size: BigInt(BINDINGS_LIMIT) + 1n });
  });
  t.mock.method(fs, 'readSync', function (...args) { reads += 1; return read.apply(this, args); });
  syncBuiltinESMExports();
  try { assert.throws(() => readBindings(repo), unsafe(/more than 4194304 bytes/)); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(reads, 0);
});

test('a link left at the name when the open finds nothing is refused as a link, not read as no sidecar', { skip: !fileLinks && 'file links need a privilege on Windows' }, t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const opener = fs.openSync;
  t.mock.method(fs, 'openSync', function (path, ...rest) {
    if (path === sidecar) {
      // As on Windows, where an open follows a link: the file became a dangling link, and the open finds nothing.
      fs.rmSync(sidecar);
      fs.symlinkSync(join(dir, 'nowhere.json'), sidecar, 'file');
      throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
    }
    return opener.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  try { assert.throws(() => readBindings(repo), unsafe(/it is a link/)); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('a failed open is judged as the IA runtime judges one: an open that found nothing is no sidecar, whatever regular file is at the name by then, and any other failure is refused', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const opener = fs.openSync, looker = fs.lstatSync;
  // The open fails with `code` while a regular file with one name is at the name, as when the sidecar is gone at the
  // open and back by the look after it; with `unlooked`, that look fails too.
  const judged = (code, unlooked = false) => {
    let failed = false;
    t.mock.method(fs, 'openSync', function (path, ...rest) {
      if (path === sidecar) { failed = true; throw Object.assign(new Error(`open ${code}`), { code }); }
      return opener.call(this, path, ...rest);
    });
    t.mock.method(fs, 'lstatSync', function (path, ...rest) {
      if (unlooked && failed && path === sidecar) throw Object.assign(new Error('lstat EACCES'), { code: 'EACCES' });
      return looker.call(this, path, ...rest);
    });
    syncBuiltinESMExports();
    try { return readBindings(repo); } catch (error) { return error; } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  };
  for (const [code, unlooked] of [['ENOENT', false], ['ENOTDIR', false], ['ENOENT', true]]) {
    const read = judged(code, unlooked);
    assert.equal(read, null, `${code}${unlooked ? ', the look failing too' : ''}: ${read?.message}`);
  }
  assert.ok(unsafe(/it cannot be opened: EIO/)(judged('EIO')), 'another failure is refused');
  assert.ok(unsafe(/it cannot be opened: EIO/)(judged('EIO', true)), 'another failure is refused, the look failing too');
});

test('an open that finds nothing is no sidecar only in the .ia looked at: a .ia that became a link, even a dangling one, or another folder during the open, or that cannot be looked at then, is refused', t => {
  const dir = sandbox(t);
  for (const kind of ['link', 'folder', 'unlooked']) {
    const base = join(dir, kind);
    const repo = makeRepo(join(base, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
    const folder = join(repo, '.ia'), sidecar = join(folder, 'bindings.json');
    const opener = fs.openSync, looker = fs.lstatSync;
    let failed = false;
    t.mock.method(fs, 'openSync', function (path, ...rest) {
      if (path === sidecar) {
        // The open finds nothing and .ia cannot be looked at after it; or, between the reader's look and its open, .ia
        // becomes a link with nothing behind it, or an empty folder, and stays so, and the open finds nothing.
        if (kind === 'unlooked') { failed = true; throw Object.assign(new Error('open ENOENT'), { code: 'ENOENT' }); }
        renameSync(folder, join(base, 'ia-aside'));
        if (kind === 'link') folderLink(join(base, 'nowhere'), folder); else mkdirSync(folder);
      }
      return opener.call(this, path, ...rest);
    });
    t.mock.method(fs, 'lstatSync', function (path, ...rest) {
      if (failed && path === folder) throw Object.assign(new Error('lstat EACCES'), { code: 'EACCES' });
      return looker.call(this, path, ...rest);
    });
    syncBuiltinESMExports();
    let read, refused;
    try { read = readBindings(repo); } catch (error) { refused = error; } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(read, undefined, `${kind}: never read as no sidecar, yet it read ${JSON.stringify(read)}`);
    assert.ok(unsafe(/\(it changed while it was opened\)/)(refused), `${kind}: ${refused?.message}`);
  }
});

test('a nested folder whose .ia is a dangling link is its own workspace to the commands, which refuse it, and the enclosing bindings stay as they are', t => {
  const dir = sandbox(t);
  const outer = makeRepo(join(dir, 'outer'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const before = readFileSync(join(outer, '.ia', 'bindings.json'), 'utf8');
  const nested = join(outer, 'nested');
  mkdirSync(nested);
  symlinkSync(join(dir, 'nowhere'), join(nested, '.ia'), process.platform === 'win32' ? 'junction' : 'dir');
  const env = envFor({ cli: 'none', kitsDir: join(dir, 'kits'), temp: dir });
  const refused = run('bind.mjs', ['set', 'delivery.review', B.kit, B.capability, nested], env);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /IA-CORE-BINDINGS-UNSAFE/);
  assert.equal(readFileSync(join(outer, '.ia', 'bindings.json'), 'utf8'), before);
});

test('the reader opens without following a final link, waiting on a FIFO or taking a terminal, where the platform has each flag', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const original = fs.openSync;
  const flags = [];
  t.mock.method(fs, 'openSync', function (path, flag, ...rest) {
    if (path === sidecar) flags.push(flag);
    return original.call(this, path, flag, ...rest);
  });
  syncBuiltinESMExports();
  try { readBindings(repo); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(flags.length, 1);
  for (const name of ['O_NOFOLLOW', 'O_NONBLOCK', 'O_NOCTTY'])
    if (fs.constants[name]) assert.ok(flags[0] & fs.constants[name], name);
});

test('the writer opens the sidecar without following a final link, waiting on a FIFO or taking a terminal, where the platform has each flag', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const data = readThen(repo, { 'work.task': [B] });
  const original = fs.openSync;
  const flags = [];
  t.mock.method(fs, 'openSync', function (path, flag, ...rest) {
    if (isSidecar(path, sidecar)) flags.push(flag);
    return original.call(this, path, flag, ...rest);
  });
  syncBuiltinESMExports();
  try { writeBindings(repo, data); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(flags.length, 1);
  assert.ok(flags[0] & fs.constants.O_RDWR, 'opened to compare and write through one descriptor');
  assert.equal(flags[0] & fs.constants.O_TRUNC, 0, 'contents survive until the comparison');
  assert.equal(flags[0] & fs.constants.O_CREAT, 0, 'the sidecar there is written, never created again');
  for (const name of ['O_NOFOLLOW', 'O_NONBLOCK', 'O_NOCTTY'])
    if (fs.constants[name]) assert.ok(flags[0] & fs.constants[name], name);
});

test('the reader refuses a file that changes as it is opened or while it is read, and finds no sidecar when one is gone before it opens', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const original = fs.fstatSync;
  const changed = (stats, field) => Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, { [field]: stats[field] + 1n });
  for (const [call, field, reason] of [[1, 'ino', /changed while it was opened/], [2, 'ctimeNs', /changed while it was read/]]) {
    let calls = 0;
    t.mock.method(fs, 'fstatSync', function (...args) {
      const stats = original.apply(this, args);
      return ++calls === call ? changed(stats, field) : stats;
    });
    syncBuiltinESMExports();
    try { assert.throws(() => readBindings(repo), unsafe(reason), field); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  }
  // Gone between the reader's look and its open: no sidecar, as the IA runtime reads it.
  const opener = fs.openSync;
  t.mock.method(fs, 'openSync', function (path, ...rest) {
    if (path === sidecar) {
      fs.rmSync(sidecar);
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    }
    return opener.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  try { assert.equal(readBindings(repo), null); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('the reader looks at .ia again right after its open, so a file opened through a .ia that led elsewhere is refused before a byte is read, even with .ia back for the checks after the read', t => {
  const dir = sandbox(t);
  for (const kind of ['link', 'folder']) {
    const base = join(dir, kind);
    const repo = makeRepo(join(base, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
    const folder = join(repo, '.ia'), sidecar = join(folder, 'bindings.json'), aside = join(base, 'ia-aside'), outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'bindings.json'), JSON.stringify({ format: 1, bindings: { 'work.task': B } }));
    // Between the reader's look and its open, .ia becomes a link to an outside folder, or that folder itself; once the
    // file is read, the real .ia is put back before .ia is looked at again.
    let swapped = false, reads = 0;
    const swapIn = () => { renameSync(folder, aside); if (kind === 'link') folderLink(outside, folder); else renameSync(outside, folder); swapped = true; };
    const swapBack = () => { swapped = false; if (kind === 'link') removeLink(folder); else renameSync(folder, outside); renameSync(aside, folder); };
    const opener = fs.openSync, reader = fs.readSync, looker = fs.lstatSync;
    t.mock.method(fs, 'openSync', function (path, ...rest) { if (path === sidecar && !swapped) swapIn(); return opener.call(this, path, ...rest); });
    t.mock.method(fs, 'readSync', function (...args) { reads += 1; return reader.apply(this, args); });
    t.mock.method(fs, 'lstatSync', function (path, ...rest) { if (path === folder && swapped && reads) swapBack(); return looker.call(this, path, ...rest); });
    syncBuiltinESMExports();
    let read, refused;
    try { read = readBindings(repo); } catch (error) { refused = error; } finally {
      t.mock.restoreAll(); syncBuiltinESMExports();
      if (swapped) swapBack();
    }
    assert.equal(read, undefined, `${kind}: the file opened through .ia elsewhere is never admitted, yet it bound ${JSON.stringify(read?.bindings)}`);
    assert.ok(unsafe(/\(it changed while it was opened\)/)(refused), `${kind}: ${refused?.message}`);
    assert.equal(reads, 0, `${kind}: no byte of the file opened is read`);
  }
});

test('the reader takes a sidecar an editor saved over the name before it opened it, as the IA runtime does, and refuses a read whose close fails', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'work.task': A } } });
  const sidecar = join(repo, '.ia', 'bindings.json');
  const saved = JSON.stringify({ format: 1, bindings: { 'work.task': B } });
  const opener = fs.openSync;
  let saves = 0;
  t.mock.method(fs, 'openSync', function (path, ...rest) {
    if (path === sidecar && ++saves === 1) {
      // An atomic save: a new regular file renamed over the name.
      fs.writeFileSync(`${sidecar}.saving`, saved);
      fs.renameSync(`${sidecar}.saving`, sidecar);
    }
    return opener.call(this, path, ...rest);
  });
  syncBuiltinESMExports();
  try { assert.deepEqual(readBindings(repo).bindings, { 'work.task': [B] }); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  const closer = fs.closeSync;
  t.mock.method(fs, 'closeSync', function (fd) {
    closer.call(this, fd);
    throw Object.assign(new Error('close failed'), { code: 'EIO' });
  });
  syncBuiltinESMExports();
  try { assert.throws(() => readBindings(repo), unsafe(/EIO/)); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('a sidecar that is not exact UTF-8, or is JSON of another shape, refuses IA-CORE-BINDINGS-MALFORMED', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const sidecar = join(repo, '.ia', 'bindings.json');
  writeFileSync(sidecar, Buffer.concat([Buffer.from('{"format":1,"bindings":{},"x":"'), Buffer.from([0xff]), Buffer.from('"}')]));
  assert.throws(() => readBindings(repo), e => e instanceof BindingError && e.code === 'IA-CORE-BINDINGS-MALFORMED');
  for (const bad of ['null', '[]', '7', '{"format":1,"bindings":[]}', '{"format":1,"bindings":{},"defaults":[]}', '{"format":1,"bindings":{},"defaults":null}']) {
    writeFileSync(sidecar, bad);
    assert.throws(() => readBindings(repo), e => e instanceof BindingError && e.code === 'IA-CORE-BINDINGS-MALFORMED', bad);
  }
});

test('bind.mjs set, --add, default and precedence write the sidecar that show reads back', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'));
  const env = envFor({ cli: 'none', kitsDir: join(dir, 'kits'), temp: dir });
  const shown = run('bind.mjs', ['show', repo], env);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  assert.equal(shown.json.bindings, null);
  assert.equal(run('bind.mjs', ['set', 'delivery.review', A.kit, A.capability, repo], env).status, 0);
  assert.equal(run('bind.mjs', ['set', 'delivery.review', B.kit, B.capability, repo, '--add'], env).status, 0);
  assert.equal(run('bind.mjs', ['default', 'knowledge', A.kit, 'a-read', repo], env).status, 0);
  assert.equal(run('bind.mjs', ['precedence', B.kit, A.kit, '--root', repo], env).status, 0);
  const file = JSON.parse(readFileSync(join(repo, '.ia', 'bindings.json'), 'utf8'));
  assert.deepEqual(file, { format: 1, bindings: { 'delivery.review': [A, B] }, precedence: [B.kit, A.kit], defaults: { knowledge: { kit: A.kit, capability: 'a-read' } } });
  assert.deepEqual(selectBinding(readBindings(repo), 'delivery', 'review').kit, B.kit);
  assert.equal(run('bind.mjs', ['set', 'delivery.review', A.kit, A.capability, repo], env).json.candidates, 1);
  assert.equal(run('bind.mjs', ['set', 'badkey', A.kit, A.capability, repo], env).status, 2);
  assert.equal(run('bind.mjs', ['bogus'], env).status, 2);
  assert.equal(run('bind.mjs', ['show', dir], env).status, 2, 'not a workspace');
});

test('bind.mjs recommend shows a kit\'s keys, and --apply writes only the ones the repository does not bind, keeping the rest and precedence', t => {
  const dir = sandbox(t);
  const kitsDir = join(dir, 'kits');
  const kit = makeKit(kitsDir, { folder: 'alpha', id: 'inventarch/alpha-kit', capability: 'alpha-design' });
  writeFileSync(join(kit.dir, 'bindings.json'), JSON.stringify({ format: 1, recommend: { 'delivery.design': { capability: kit.capability }, 'delivery.survey': { capability: kit.capability, profile: kit.profile }, 'knowledge.records': { capability: kit.capability }, 'work.task': { capability: 'missing' } }, unbound: [kit.capability] }));
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'delivery.design': { kit: kit.id, capability: kit.capability }, 'knowledge.records': A }, precedence: [A.kit] } });
  const env = envFor({ cli: 'none', kitsDir, temp: dir });
  const shown = run('bind.mjs', ['recommend', kit.id, repo], env);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  assert.deepEqual(shown.json.wouldAdd, ['delivery.survey']);
  assert.deepEqual(shown.json.already, ['delivery.design']);
  assert.deepEqual(shown.json.kept, [{ key: 'knowledge.records', bound: [A] }], 'a key bound to another kit is the repository\'s choice');
  assert.deepEqual(shown.json.undeclared, ['work.task']);
  assert.deepEqual(shown.json.unbound, [kit.capability]);
  assert.equal(shown.json.applied, false);
  const before = readFileSync(join(repo, '.ia', 'bindings.json'), 'utf8');
  assert.equal(readFileSync(join(repo, '.ia', 'bindings.json'), 'utf8'), before, 'without --apply nothing is written');
  const applied = run('bind.mjs', ['recommend', 'alpha', repo, '--apply'], env);
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.deepEqual(applied.json.added, ['delivery.survey']);
  const file = JSON.parse(readFileSync(join(repo, '.ia', 'bindings.json'), 'utf8'));
  assert.deepEqual(file.bindings, { 'delivery.design': { kit: kit.id, capability: kit.capability }, 'knowledge.records': A, 'delivery.survey': { kit: kit.id, capability: kit.capability, profile: kit.profile } });
  assert.deepEqual(file.precedence, [A.kit], 'precedence is left alone');
  assert.deepEqual(run('bind.mjs', ['recommend', kit.id, repo, '--apply'], env).json.added, [], 'a second apply adds nothing');
  // Outside a workspace it still lists the keys; --apply needs one.
  const outside = run('bind.mjs', ['recommend', kit.id, join(dir, 'temp')], env);
  assert.equal(outside.status, 0, outside.stdout + outside.stderr);
  assert.equal(outside.json.root, null);
  assert.deepEqual(outside.json.wouldAdd, ['delivery.design', 'delivery.survey', 'knowledge.records']);
  assert.equal(run('bind.mjs', ['recommend', kit.id, join(dir, 'temp'), '--apply'], env).status, 2);
  const fresh = makeRepo(join(dir, 'fresh'));
  assert.deepEqual(run('bind.mjs', ['recommend', kit.id, fresh, '--apply'], env).json.added, ['delivery.design', 'delivery.survey', 'knowledge.records'], 'a repository without bindings gets the sidecar');
  assert.ok(existsSync(join(fresh, '.ia', 'bindings.json')));
  assert.equal(run('bind.mjs', ['recommend', 'inventarch/none-kit', repo], env).status, 1);
  assert.equal(run('bind.mjs', ['recommend'], env).status, 2);
});

test('the retired development entry point is refused with the delivery key to write instead (decision private-core-delivery-lanes)', t => {
  const dir = sandbox(t);
  const env = envFor({ cli: 'none', kitsDir: join(dir, 'kits'), temp: dir });
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: { 'development.review': A } } });
  assert.throws(() => readBindings(repo), e => e.code === 'IA-CORE-BINDINGS-MALFORMED' && /now delivery/.test(e.message) && /delivery\.review/.test(e.message));
  writeFileSync(join(repo, '.ia', 'bindings.json'), JSON.stringify({ format: 1, bindings: {}, defaults: { development: A } }));
  assert.throws(() => readBindings(repo), e => e.code === 'IA-CORE-BINDINGS-MALFORMED' && /defaults\.delivery/.test(e.message));
  assert.throws(() => selectBinding({ bindings: {}, precedence: [], defaults: {} }, 'development', 'review'), e => e.code === 'IA-CORE-USAGE' && /now delivery/.test(e.message));
  const resolved = run('resolve.mjs', ['--entry', 'development', '--activity', 'review', '--root', repo], env);
  assert.equal(resolved.status, 2);
  assert.match(resolved.json.error.message, /the development entry point is now delivery/);
  assert.equal(run('bind.mjs', ['set', 'development.review', A.kit, A.capability, makeRepo(join(dir, 'fresh'))], env).status, 2, 'bind.mjs writes no development key');
});

// bind.mjs check: one row per bound kit in one of four states, read from the bindings and the lock alone.
const digestOf = text => createHash('sha256').update(text).digest('hex');
const hostedPin = (id, version = '1.2.0') => ({ kind: 'hosted', hosted: true, id, version, archive: digestOf(`${id}-archive`), manifest: digestOf(`${id}-manifest`) });
function checkSetup(t, { bindings, lock }) {
  const dir = sandbox(t);
  const kitsDir = join(dir, 'kits');
  const carried = makeKit(kitsDir, { folder: 'carried', id: 'inventarch/carried-kit', capability: 'carried-run' });
  const manifest = join(dir, 'public-kits.json');
  writeFileSync(manifest, JSON.stringify({ package: '@inventarch/public-kits', version: '1.5.0' }));
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: bindings(carried), defaults: {} }, lock: lock ? lock(carried) : null });
  const env = envFor({ cli: 'none', kitsDir, temp: dir, extra: { IA_CORE_PUBLIC_KITS: manifest } });
  return { repo, env, carried, check: (...args) => run('bind.mjs', ['check', repo, ...args], env) };
}
const lockOf = (packages, entries = []) => ({ engine: '0.1.0', formatVersion: 1, packages: packages.map(id => ({ id, version: '0.3.0', archive: digestOf(id) })), entries });

test('bind.mjs check reports the four states, one row per kit, and passes when every kit has a route', t => {
  const { check, carried } = checkSetup(t, {
    bindings: c => ({ 'work.*': { kit: c.id, capability: c.capability }, 'delivery.change': { kit: 'inventarch/hosted-kit', capability: 'x' }, 'delivery.review': { kit: 'inventarch/hosted-kit', capability: 'y' }, 'knowledge.*': { kit: 'acme/own-kit', capability: 'z' } }),
    lock: c => lockOf([c.id, 'acme/own-kit'], [hostedPin('inventarch/hosted-kit')]),
  });
  const ran = check();
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.deepEqual(ran.json.kits.map(k => [k.kit, k.state, k.version, k.keys]), [
    ['acme/own-kit', 'proprietary-installed-locally', '0.3.0', ['knowledge.*']],
    [carried.id, 'installed', '0.3.0', ['work.*']],
    ['inventarch/hosted-kit', 'hosted', '1.2.0', ['delivery.change', 'delivery.review']],
  ]);
  assert.deepEqual(ran.json.counts, { installed: 1, bundled: 0, hosted: 1, 'proprietary-installed-locally': 1, 'no-route': 0 });
  assert.equal(ran.json.ok, true);
  assert.deepEqual(ran.json.failing, []);
});

test('bind.mjs check exits 1 on a kit with no route, and names the remedy for a kit the package carries and for one it does not', t => {
  const { check, carried } = checkSetup(t, {
    bindings: c => ({ 'work.*': { kit: c.id, capability: c.capability }, 'delivery.*': { kit: 'inventarch/absent-kit', capability: 'x' } }),
    lock: () => lockOf([]),
  });
  const ran = check();
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  assert.deepEqual(ran.json.failing, ['inventarch/absent-kit', carried.id]);
  const byKit = Object.fromEntries(ran.json.kits.map(k => [k.kit, k]));
  assert.equal(byKit[carried.id].state, 'no-route');
  assert.match(byKit[carried.id].remedy, /bind .* --install --apply/);
  assert.match(byKit['inventarch/absent-kit'].remedy, /ia install --hosted inventarch\/absent-kit@/);
});

test('bind.mjs check with no lock at all reports every bound kit as no-route, and a default binding counts as bound', t => {
  const dir = sandbox(t);
  const repo = makeRepo(join(dir, 'repo'), { bindings: { format: 1, bindings: {}, defaults: { knowledge: A } }, lock: null });
  const ran = run('bind.mjs', ['check', repo], envFor({ cli: 'none', kitsDir: join(dir, 'kits'), temp: dir }));
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  assert.equal(ran.json.lock, false);
  assert.deepEqual(ran.json.kits.map(k => [k.kit, k.state, k.keys]), [[A.kit, 'no-route', ['defaults.knowledge']]]);
});

test('bind.mjs check: a hosted pin wins over a local row for the same kit', t => {
  const { check } = checkSetup(t, {
    bindings: () => ({ 'delivery.*': { kit: 'inventarch/both-kit', capability: 'x' } }),
    lock: () => lockOf(['inventarch/both-kit'], [hostedPin('inventarch/both-kit', '2.0.0')]),
  });
  const ran = check('--strict');
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.deepEqual(ran.json.kits.map(k => [k.state, k.version, k.shadowedLocal]), [['hosted', '2.0.0', '0.3.0']]);
});

test('bind.mjs check --strict exits 1 on a locally installed proprietary kit unless --allow-local names its publisher', t => {
  const { check } = checkSetup(t, {
    bindings: () => ({ 'delivery.*': { kit: 'inventarch/private-kit', capability: 'x' }, 'knowledge.*': { kit: 'acme/own-kit', capability: 'z' } }),
    lock: () => lockOf(['inventarch/private-kit', 'acme/own-kit']),
  });
  assert.equal(check().status, 0, 'without --strict a local proprietary kit is reported, not refused');
  const strict = check('--strict');
  assert.equal(strict.status, 1, strict.stdout + strict.stderr);
  assert.deepEqual(strict.json.failing, ['acme/own-kit', 'inventarch/private-kit']);
  const one = check('--strict', '--allow-local', 'acme');
  assert.equal(one.status, 1);
  assert.deepEqual(one.json.failing, ['inventarch/private-kit']);
  assert.deepEqual(one.json.kits.map(k => k.allowed), [true, false]);
  assert.equal(check('--strict', '--allow-local', 'acme', '--allow-local=inventarch').status, 0, 'the option repeats');
  assert.equal(check('--strict', '--allow-local', 'acme,inventarch').status, 0, 'and takes a comma-separated list');
  assert.equal(check('--allow-local').status, 2);
  assert.equal(check('--allow-local', 'Not A Publisher').status, 2);
  assert.equal(check('--bogus').status, 2);
});

test('bind.mjs check refuses a malformed hosted pin and writes nothing', t => {
  const { check, repo } = checkSetup(t, {
    bindings: () => ({ 'delivery.*': { kit: 'inventarch/hosted-kit', capability: 'x' } }),
    lock: () => lockOf([], [{ ...hostedPin('inventarch/hosted-kit'), location: 'sha256:abc' }]),
  });
  const before = readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8');
  const ran = check();
  assert.equal(ran.status, 1);
  assert.equal(ran.json.error.code, 'IA-CORE-LOCK-MALFORMED');
  assert.equal(readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8'), before);
  assert.equal(existsSync(join(repo, '.ia', 'bindings.json')), true);
});

test('bind.mjs check: a kit the lock installs through the public-kits package entry is installed, and a lock that is not JSON is refused', t => {
  const { check, repo } = checkSetup(t, {
    bindings: () => ({ 'work.*': { kit: 'inventarch/packaged-kit', capability: 'x' }, 'delivery.*': { kit: 'inventarch/other-kit', capability: 'y' } }),
    lock: () => ({ ...lockOf([]), entries: [
      { kind: 'package', name: '@inventarch/public-kits', version: '1.5.0', kits: [{ id: 'inventarch/packaged-kit', version: '0.4.0', archive: digestOf('p') }] },
      { kind: 'package', name: '@acme/other-kits', version: '1.0.0', kits: [{ id: 'inventarch/other-kit', version: '0.2.0', archive: digestOf('o') }] },
    ] }),
  });
  const ran = check();
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.deepEqual(ran.json.kits.map(k => [k.kit, k.state, k.version]), [['inventarch/other-kit', 'proprietary-installed-locally', '0.2.0'], ['inventarch/packaged-kit', 'installed', '0.4.0']]);
  writeFileSync(join(repo, '.ia', 'distributions.lock.json'), 'not json');
  const bad = check();
  assert.equal(bad.status, 1);
  assert.equal(bad.json.error.code, 'IA-CORE-LOCK-MALFORMED');
});
