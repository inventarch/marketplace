// Bindings: which kit and capability answer an entry point's activity in a
// repository. An interim sidecar, <repo>/.ia/bindings.json, until it is
// lowered to records:
//   { "format": 1,
//     "bindings": { "delivery.probe": { "kit": "inventarch/ia-authoring-kit", "capability": "authoring-probing-the-ia-toolchain" },
//                   "work.*": [ { "kit": "a", "capability": "x" }, { "kit": "b", "capability": "y" } ] },
//     "precedence": ["inventarch/ia-authoring-kit", "inventarch/ia-method-kit"],
//     "defaults": { "knowledge": { "kit": "inventarch/ia-kb-kit", "capability": "kb-knowledge" } } }
// A key is <entry>.<activity>; <entry>.* answers every activity of the entry
// that has no exact key; defaults.<entry> answers when neither does. A key may
// hold one binding or a list of candidates. Several candidates for one key
// are a conflict unless `precedence` (kit ids, first wins) orders them.
// The entry points are Work, Delivery and Knowledge:
// Delivery took Development's place, so a development key or default is
// refused with the name to write instead, never read as another entry.
// The sidecar is read only as a file of the workspace, as the IA runtime
// reads it: never through a link or junction (.ia included), never a second
// name of another file or anything but a regular file, at most BINDINGS_LIMIT
// bytes, and exact UTF-8.
import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readSync, statSync, writeSync } from 'node:fs';
import { acquireClosureLock } from './closure-lock.mjs';
import { join, resolve } from 'node:path';

export const ENTRIES = ['work', 'delivery', 'knowledge'];
// A retired entry point and the one that took its place.
export const RENAMED = { development: 'delivery' };
export const renamedMessage = entry => `the ${entry} entry point is now ${RENAMED[entry]}: write ${RENAMED[entry]} where ${entry} was written`;

export class BindingError extends Error {
  constructor(message, code, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

// The sidecar's name in .ia, and its full path.
const SIDECAR = 'bindings.json';
export const bindingsPath = root => join(root, '.ia', SIDECAR);
// The most bytes the sidecar may hold: the workspace metadata bound the IA runtime reads it within.
export const BINDINGS_LIMIT = 4 * 1024 * 1024;
// Read-only, never through a final link where the platform can refuse one, never waiting on a FIFO, never making a
// terminal the process's own.
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0);
// Check the existing bytes and write in place through the same descriptor. Never create a missing file here.
const WRITE_FLAGS = constants.O_RDWR | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0);
// A new sidecar, created only where nothing is, never through a link.
const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0) | (constants.O_NOCTTY ?? 0);

const unsafeError = (path, why) => new BindingError(`${path} is not a file of this workspace (${why}): replace it, or the link or junction on its way, with a regular file or folder inside the workspace; the file holds at most ${BINDINGS_LIMIT} bytes`, 'IA-CORE-BINDINGS-UNSAFE');
const reasonOf = error => error?.code ?? error?.message;
// A file's identity is its device and inode. A volume that reports inode 0, or all ones (which bigint stats give as
// -1), gives its files no identity, so no comparison of two of them holds there: it is refused through `unsafe`, rather
// than taken for a match or a change.
const NO_INODE = [0n, (1n << 64n) - 1n];
const same = (a, b, unsafe) => {
  for (const { ino } of [a, b]) {
    const inode = BigInt.asUintN(64, ino);
    if (NO_INODE.includes(inode)) throw unsafe(`the volume reports inode ${inode}, so a file's identity cannot be proven`);
  }
  return a.dev === b.dev && a.ino === b.ino;
};

// What may be at the sidecar's name: a regular file with one name. A link (whatever it points to), anything else, or a
// second name for another file is refused, with the same reason wherever the reader or the writer looks at the name.
function judgeName(stat, unsafe) {
  if (stat.isSymbolicLink()) throw unsafe('it is a link');
  if (!stat.isFile()) throw unsafe('it is not a regular file');
  if (stat.nlink !== 1n) throw unsafe('it is a second name for another file');
}

// The writer and the workspace copy both check file identity, size and times. Before overwriting an existing
// file the writer also compares the original bytes, since two in-place saves can share a timestamp.
export const sameAsRead = (stat, readAs, unsafe) => same(stat, readAs, unsafe) && stat.size === readAs.size && stat.mtimeNs === readAs.mtimeNs && stat.ctimeNs === readAs.ctimeNs;

// Whether .ia, as it is now, is still the folder looked at first: not gone, not a link or junction (which lstat sees as
// itself), not another folder.
const stillFolder = (now, first, unsafe) => now !== null && !now.isSymbolicLink() && same(now, first, unsafe);

// What a name is now, or null when nothing is there (a path through a file included).
function lstatOrNull(path) {
  try { return lstatSync(path, { bigint: true }); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

// The workspace root and its .ia folder as they are now. The root must be a folder (reached through any links above
// it, as discovery canonicalized it); .ia must not be a link or junction, and is null when there is none.
function folders(root, path) {
  let rootStat, parent;
  try { rootStat = statSync(root, { bigint: true }); } catch (error) { throw unsafeError(path, `the workspace root cannot be read: ${reasonOf(error)}`); }
  if (!rootStat.isDirectory()) throw unsafeError(path, 'the workspace root is not a folder');
  const folder = join(root, '.ia');
  try { parent = lstatOrNull(folder); } catch (error) { throw unsafeError(path, `.ia cannot be read: ${reasonOf(error)}`); }
  if (parent !== null && parent.isSymbolicLink()) throw unsafeError(path, '.ia is a link or junction');
  return { rootStat, folder, parent };
}

// Read at most one byte past a size already checked against BINDINGS_LIMIT, so growth is visible too.
function readSized(fd, size) {
  const bytes = Buffer.alloc(Number(size) + 1);
  let length = 0;
  while (length < bytes.length) {
    const count = readSync(fd, bytes, length, bytes.length - length, null);
    if (!count) break;
    length += count;
  }
  return bytes.subarray(0, length);
}

// The sidecar's bytes, or null when the repository has none. .ia and the file are reached through no link or
// junction, so a link there refuses even with nothing behind it; the file is a regular file with one name and at most
// BINDINGS_LIMIT bytes. It is opened before its bytes are trusted and judged through that descriptor; .ia is stated
// again right after the open, before a byte is read, and the file, .ia and the root again after the read, so a file
// put in its place meanwhile, or opened through a .ia that led elsewhere then, is refused. Node has no openat, so these
// checks are by name: a writer that swaps .ia away and back between two of them is the window that remains. Every
// failure on the way is IA-CORE-BINDINGS-UNSAFE, naming its cause.
function sidecarBytes(root) {
  const path = bindingsPath(root);
  const unsafe = why => unsafeError(path, why);
  const { rootStat, folder, parent } = folders(root, path);
  if (parent === null || !parent.isDirectory()) return null;
  let named;
  try { named = lstatOrNull(path); } catch (error) { throw unsafe(`it cannot be read: ${reasonOf(error)}`); }
  if (named === null) return null;
  judgeName(named, unsafe);
  if (named.size > BigInt(BINDINGS_LIMIT)) throw unsafe(`it holds more than ${BINDINGS_LIMIT} bytes`);
  let fd, closed = false;
  try { fd = openSync(path, READ_FLAGS); } catch (error) {
    // A failed open is judged as the IA runtime judges one (readOptionalWorkspaceBytes): what is at the name by then is
    // refused when it is a link (an open that follows links finds nothing behind a dangling one), anything but a regular
    // file, or a second name; otherwise an open that found nothing (ENOENT, or ENOTDIR on a path through a file) is no
    // sidecar, whatever regular file is at the name by then or when the name cannot be looked at, and any other failure
    // is refused with its cause. Before it reads as no sidecar, .ia is looked at again, as after an open that succeeds
    // (the runtime does not do this here): a .ia that became a link, even with nothing behind it, another folder, or one
    // that cannot be looked at is refused.
    let there;
    try { there = lstatOrNull(path); } catch { there = null; }
    if (there !== null) judgeName(there, unsafe);
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      let folderNow = null;
      try { folderNow = lstatOrNull(folder); } catch { /* not the folder looked at */ }
      if (!stillFolder(folderNow, parent, unsafe)) throw unsafe('it changed while it was opened');
      return null;
    }
    throw unsafe(`it cannot be opened: ${reasonOf(error)}`);
  }
  try {
    let opened, now, folderNow, after, again, folderAgain, rootAgain, bytes;
    try {
      // The file opened is judged as it is, and must be the one its name holds now, in the .ia looked at first: a regular
      // file an editor saved over the name before the open is read, as the IA runtime reads it; anything else at the
      // name, or a .ia that is not the folder looked at, is refused before a byte is read.
      opened = fstatSync(fd, { bigint: true });
      now = lstatOrNull(path);
      folderNow = lstatOrNull(folder);
      if (!opened.isFile() || opened.nlink !== 1n || now === null || now.isSymbolicLink() || !same(opened, now, unsafe) || !stillFolder(folderNow, parent, unsafe)) throw unsafe('it changed while it was opened');
      if (opened.size > BigInt(BINDINGS_LIMIT)) throw unsafe(`it holds more than ${BINDINGS_LIMIT} bytes`);
      bytes = readSized(fd, opened.size);
      after = fstatSync(fd, { bigint: true });
      again = lstatOrNull(path);
      folderAgain = lstatOrNull(folder);
      rootAgain = statSync(root, { bigint: true });
    } catch (error) {
      if (error instanceof BindingError) throw error;
      throw unsafe(`it cannot be read: ${reasonOf(error)}`);
    }
    if (BigInt(bytes.length) !== opened.size || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.ctimeNs !== opened.ctimeNs || after.nlink !== 1n
      || again === null || again.isSymbolicLink() || !again.isFile() || again.nlink !== 1n || !same(again, opened, unsafe)
      || !stillFolder(folderAgain, parent, unsafe) || !same(rootAgain, rootStat, unsafe)) throw unsafe('it changed while it was read');
    closed = true;
    try { closeSync(fd); } catch (error) { throw unsafe(`it cannot be closed: ${reasonOf(error)}`); }
    return { bytes, stat: after };
  } finally {
    // After a refusal, the close has nothing to add to it.
    if (!closed) try { closeSync(fd); } catch { /* the refusal stands */ }
  }
}
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

function checkBinding(value, where) {
  if (typeof value !== 'object' || value === null || typeof value.kit !== 'string' || typeof value.capability !== 'string') throw new BindingError(`${where} needs { kit, capability }`, 'IA-CORE-BINDINGS-MALFORMED');
  return { kit: value.kit, capability: value.capability, ...(value.profile ? { profile: value.profile } : {}) };
}

// What a command read, carried to its write: the file as it was once read. Not enumerable, so the bindings a command
// changes carry it, and a copy made with a spread does not.
const READ_AS = Symbol('the sidecar as it was read');

// The parsed sidecar, or null when the repository has none. It carries the file as it was read, so writeBindings can
// refuse to write over a sidecar changed since.
export function readBindings(root) {
  const source = readBindingsSource(root);
  if (source === null) return null;
  Object.defineProperty(source.data, READ_AS, { value: { stat: source.stat, bytes: source.bytes } });
  return source.data;
}

// The sidecar as it was read, its exact bytes and what they hold, or null when the repository has none: what a copy of
// the workspace writes in its place, so the copy holds only what the reader admitted.
export function readBindingsSource(root) {
  const read = sidecarBytes(root);
  return read === null ? null : { bytes: read.bytes, stat: read.stat, data: parseBindings(bindingsPath(root), read.bytes) };
}

function parseBindings(path, bytes) {
  let parsed;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); } catch (error) { throw new BindingError(`${path} is not JSON in exact UTF-8: ${error.message}`, 'IA-CORE-BINDINGS-MALFORMED'); }
  if (!isObject(parsed) || parsed.format !== 1 || !isObject(parsed.bindings)) throw new BindingError(`${path} needs format 1 and a bindings object`, 'IA-CORE-BINDINGS-MALFORMED');
  if (parsed.defaults !== undefined && !isObject(parsed.defaults)) throw new BindingError(`${path}: defaults must be an object of bindings`, 'IA-CORE-BINDINGS-MALFORMED');
  const bindings = {};
  for (const [key, value] of Object.entries(parsed.bindings)) {
    if (!/^[a-z]+\.(?:[a-z][a-z0-9-]*|\*)$/.test(key)) throw new BindingError(`${path}: key ${key} is not <entry>.<activity>`, 'IA-CORE-BINDINGS-MALFORMED');
    const entry = key.slice(0, key.indexOf('.'));
    if (RENAMED[entry]) throw new BindingError(`${path}: key ${key}: ${renamedMessage(entry)}, so ${RENAMED[entry]}${key.slice(entry.length)}`, 'IA-CORE-BINDINGS-MALFORMED', { key });
    bindings[key] = (Array.isArray(value) ? value : [value]).map((v, i) => checkBinding(v, `${path}: ${key}[${i}]`));
  }
  const precedence = parsed.precedence ?? [];
  if (!Array.isArray(precedence) || !precedence.every(p => typeof p === 'string')) throw new BindingError(`${path}: precedence must be a list of kit ids`, 'IA-CORE-BINDINGS-MALFORMED');
  const defaults = {};
  for (const [entry, value] of Object.entries(parsed.defaults ?? {})) {
    if (RENAMED[entry]) throw new BindingError(`${path}: defaults.${entry}: ${renamedMessage(entry)}, so defaults.${RENAMED[entry]}`, 'IA-CORE-BINDINGS-MALFORMED');
    defaults[entry] = checkBinding(value, `${path}: defaults.${entry}`);
  }
  return { format: 1, path, bindings, precedence, defaults };
}

// The bytes writeBindings writes for `data`, refused when the reader would not hold them. The file there is fine, so the
// refusal keeps the code a sidecar over the bound has and says what to remove.
export function bindingsBytes(root, data) {
  const out = { format: 1, bindings: {}, precedence: data.precedence ?? [], defaults: data.defaults ?? {} };
  for (const [key, list] of Object.entries(data.bindings)) out.bindings[key] = list.length === 1 ? list[0] : list;
  const bytes = Buffer.from(JSON.stringify(out, null, 2) + '\n', 'utf8');
  if (bytes.length > BINDINGS_LIMIT) throw new BindingError(`${bindingsPath(root)} would hold more than ${BINDINGS_LIMIT} bytes: remove keys, candidates or precedence entries`, 'IA-CORE-BINDINGS-UNSAFE');
  return bytes;
}

// All CLI writers share this lock. Recheck a pending preset while holding
// it and keep the low-level writer's descriptor and stale-content checks.
export function publishBindings(root, data, { beforeWrite, timeoutMs } = {}) {
  const path = join(root, '.ia', '.ia-bindings.lock');
  let guard;
  try { guard = acquireClosureLock(path, { timeoutMs }); }
  catch (error) {
    throw new BindingError(`Cannot lock ${path}. Ask the workspace owner to verify the previous writer and the bindings before retrying. ${error.message}`, 'IA-CORE-BINDINGS-CHANGED');
  }
  try {
    beforeWrite?.();
    return writeBindings(root, data);
  } finally { guard.release(); }
}

// Writes the sidecar in place, as one whole file the reader admits, through a descriptor checked to be the sidecar: a
// result over BINDINGS_LIMIT bytes, a root that is not a folder or a linked .ia is refused before anything is touched;
// a sidecar there must be a regular file with one name, is opened to write without following a link (and refused when
// the process may not write it), and must be the file its name holds; a new one is created only where nothing is. The
// file is opened, or created, by its name in the .ia checked, held as the working folder. Right after the open, before a
// byte is written, .ia must still be the folder looked at. The file keeps its owner, access and permissions, as an
// ordinary save does. After the write the file, .ia and the root are checked again. Commands read the sidecar before
// they write it, so one the reader refuses is never written.
export function writeBindings(root, data) {
  // Every name below is absolute, since the file itself is opened with .ia as the working folder.
  root = resolve(root);
  const path = bindingsPath(root);
  const unsafe = why => unsafeError(path, why);
  const bytes = bindingsBytes(root, data);
  const { rootStat, folder, parent } = folders(root, path);
  if (parent === null)
    try { mkdirSync(folder); } catch (error) { if (error.code !== 'EEXIST') throw unsafe(`.ia cannot be made: ${reasonOf(error)}`); }
  let made, existing;
  try { made = lstatOrNull(folder); existing = made?.isDirectory() && !made.isSymbolicLink() ? lstatOrNull(path) : null; } catch (error) { throw unsafe(`it cannot be read: ${reasonOf(error)}`); }
  if (made === null || made.isSymbolicLink() || !made.isDirectory() || (parent !== null && !same(made, parent, unsafe))) throw unsafe(made?.isSymbolicLink() ? '.ia is a link or junction' : '.ia is not the folder it was');
  if (existing !== null) judgeName(existing, unsafe);
  // Check the name here and the open file again before truncating. This in-place write takes no lock,
  // so an edit concurrent with the final comparison and write can still be lost.
  const readAs = data?.[READ_AS] ?? null;
  const changed = why => new BindingError(`${path} ${why} this command read it: run the command again`, 'IA-CORE-BINDINGS-CHANGED');
  if (readAs === null && existing !== null) throw changed('was written since');
  if (readAs !== null && existing === null) throw changed('was removed since');
  if (readAs !== null && !sameAsRead(existing, readAs.stat, unsafe)) throw changed('changed since');
  // Node has no openat, so the .ia checked becomes the working folder and the file is opened, or created, by its name
  // there. The folder entered must be the .ia looked at, still at its name, in the workspace root, before anything is
  // opened. On Linux and macOS the process holds its working folder by identity, so the file is created in the folder
  // entered, and a link put at .ia after these checks cannot take it elsewhere. On Windows, Node opens a relative name
  // through the working folder's path, so a change of where that path leads after these checks remains a limit there.
  // The section is synchronous, and the commands that write the sidecar run nothing asynchronous; the previous working
  // folder is restored after it.
  let back;
  try { back = process.cwd(); } catch (error) { throw unsafe(`the working folder cannot be read: ${reasonOf(error)}`); }
  try { process.chdir(folder); } catch (error) { throw unsafe(`.ia cannot be entered: ${reasonOf(error)}`); }
  let fd, closed = false, written = false;
  try {
    let here, named, above;
    try { here = statSync('.', { bigint: true }); named = lstatOrNull(folder); above = statSync('..', { bigint: true }); } catch (error) { throw unsafe(`.ia cannot be read: ${reasonOf(error)}`); }
    if (!same(here, made, unsafe) || !stillFolder(named, made, unsafe)) throw unsafe('.ia is not the folder it was');
    if (!same(above, rootStat, unsafe)) throw unsafe('.ia is not in the workspace root it was');
    try { fd = openSync(SIDECAR, existing === null ? CREATE_FLAGS : WRITE_FLAGS, 0o666); } catch (error) { throw unsafe(`it cannot be written: ${reasonOf(error)}`); }
    try {
      try {
        // Before a byte is written, the file opened must be the one its name holds, and .ia the folder looked at. A new
        // sidecar is created empty, and a refusal here leaves it as it is: removing it by name could remove another file.
        const opened = fstatSync(fd, { bigint: true }), now = lstatOrNull(path), folderNow = lstatOrNull(folder);
        if (!opened.isFile() || opened.nlink !== 1n || now === null || now.isSymbolicLink() || !same(opened, now, unsafe) || (existing !== null && !same(opened, existing, unsafe))
          || !stillFolder(folderNow, made, unsafe))
          throw unsafe(existing === null ? 'it changed while it was created: nothing was written, and the empty file it created is not removed' : 'it changed while it was opened');
        if (readAs !== null) {
          if (!sameAsRead(opened, readAs.stat, unsafe) || !readSized(fd, readAs.bytes.length).equals(readAs.bytes)) throw changed('changed since');
          // Recheck the descriptor and its name after the comparison, before truncating anything.
          const checked = fstatSync(fd, { bigint: true }), current = lstatOrNull(path);
          if (checked.nlink !== 1n || current === null || current.isSymbolicLink() || !same(current, checked, unsafe)
            || !stillFolder(lstatOrNull(folder), made, unsafe)) throw unsafe('it changed while it was checked');
          if (!sameAsRead(checked, readAs.stat, unsafe)) throw changed('changed since');
          ftruncateSync(fd, 0);
        }
        let count = 0;
        while (count < bytes.length) count += writeSync(fd, bytes, count, bytes.length - count, count);
        written = true;
        const after = fstatSync(fd, { bigint: true }), again = lstatOrNull(path), folderAgain = lstatOrNull(folder), rootAgain = statSync(root, { bigint: true });
        // An identity these checks cannot prove is refused with its reason and, as the bytes are out, the same warning.
        const late = why => unsafe(`${why}; it may already hold the new bindings`);
        if (after.size !== BigInt(bytes.length) || after.nlink !== 1n || again === null || again.isSymbolicLink() || !same(again, opened, late)
          || !stillFolder(folderAgain, made, late) || !same(rootAgain, rootStat, late)) throw unsafe('it changed while it was written, and may already hold the new bindings');
      } catch (error) {
        if (error instanceof BindingError) throw error;
        // Once the bytes are out, a check that cannot be made leaves the file as written: the refusal says so, with its cause.
        throw unsafe(written ? `it cannot be checked once written: ${reasonOf(error)}, and may already hold the new bindings` : `it cannot be written: ${reasonOf(error)}`);
      }
      closed = true;
      try { closeSync(fd); } catch (error) { throw unsafe(`it cannot be closed: ${reasonOf(error)}`); }
    } finally {
      if (!closed) try { closeSync(fd); } catch { /* the refusal stands */ }
    }
  } finally {
    try { process.chdir(back); } catch (error) { throw unsafe(`the working folder ${back} cannot be entered again: ${reasonOf(error)}`); }
  }
  return path;
}

// The one binding for <entry>.<activity>, with how it was chosen:
// { kit, capability, profile?, key, via: "exact"|"wildcard"|"default" }.
export function selectBinding(data, entry, activity, { source = false } = {}) {
  if (RENAMED[entry]) throw new BindingError(renamedMessage(entry), 'IA-CORE-USAGE');
  if (!ENTRIES.includes(entry)) throw new BindingError(`unknown entry point ${entry}; the entry points are ${ENTRIES.join(', ')}`, 'IA-CORE-USAGE');
  const key = `${entry}.${activity}`;
  const none = () => new BindingError(`no method is bound for ${key} in this repository: .ia/bindings.json names no ${key}, no ${entry}.*, and no defaults.${entry}. List the kits with kit.mjs list. Preview a binding with kit.mjs bind <kit>${source ? '' : ' --install'} before adding --apply`, 'IA-CORE-NO-METHOD', { key });
  if (!data) throw none();
  let candidates, via;
  if (data.bindings[key]?.length) { candidates = data.bindings[key]; via = 'exact'; } else if (data.bindings[`${entry}.*`]?.length) { candidates = data.bindings[`${entry}.*`]; via = 'wildcard'; } else if (data.defaults[entry]) { candidates = [data.defaults[entry]]; via = 'default'; } else throw none();
  if (candidates.length === 1) return { ...candidates[0], key, via };
  const ranked = candidates.map(c => ({ c, rank: data.precedence.indexOf(c.kit) })).filter(r => r.rank >= 0).sort((a, b) => a.rank - b.rank);
  if (ranked.length === 0 || (ranked.length > 1 && ranked[0].rank === ranked[1].rank)) {
    throw new BindingError(`${key} is bound to ${candidates.length} methods and precedence does not order them: ${candidates.map(c => `${c.kit}#${c.capability}`).join(', ')}. Run bind.mjs precedence <kit...> to rank the kits, or bind.mjs set ${key} <kit> <capability> to keep one`, 'IA-CORE-CONFLICT', { key, candidates: candidates.map(c => ({ kit: c.kit, capability: c.capability })) });
  }
  return { ...ranked[0].c, key, via: `${via}+precedence` };
}
