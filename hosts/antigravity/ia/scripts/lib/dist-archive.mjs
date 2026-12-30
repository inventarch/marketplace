// An IA distribution archive (*.ia.tgz: a canonical ustar.gz holding distribution.json and the files it lists), as
// `ia pack` writes it and the account connector returns it, read without tar and materialized as a kit folder that
// kit.mjs add --from can validate and install. The folder is accepted only when the pinned CLI packs it back to the very
// same bytes, so its identity, digest and content are exactly the archive's.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { runIa } from './cli.mjs';
import { buildKit, KIT_ID, KitError, kitsDir, listKits, packDependencies, readLock, satisfies, sourcesDigest } from './kit.mjs';
import { kitRecordNames } from './records.mjs';
import { isVersion, releaseFile, releaseText } from './releases.mjs';

const MAX_EXPANDED = 64 * 1024 * 1024;
const LANGUAGE = 'inventarch/language';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const refuse = message => new KitError(message, 'IA-CORE-KIT-ARCHIVE');
// A relative path of plain segments, outside the files this module writes itself.
const safe = path => !/[\\:\0]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part))
  && !/^(?:releases\.json$|releases\/|\.ia\/(?:release\.json$|distributions|work(?:\/|$)))/i.test(path);

function entries(tar) {
  const found = [];
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every(byte => byte === 0)) break;
    const text = (start, length) => header.subarray(start, start + length).toString('utf8').split('\0')[0];
    const prefix = text(345, 155), size = parseInt(text(124, 12), 8);
    if (!Number.isInteger(size) || size < 0 || at + 512 + size > tar.length) return null;
    found.push({ path: `${prefix ? `${prefix}/` : ''}${text(0, 100)}`, type: header[156], bytes: tar.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return found;
}

// The verified archive at path. A *.ia.tgz that is not one is refused: it is never handed to tar, which checks no digest,
// path or link.
export function readDistributionArchive(path) {
  const packed = readFileSync(path);
  const digest = sha256(packed);
  const named = /^([a-f0-9]{64})\.ia\.tgz$/i.exec(basename(path))?.[1].toLowerCase();
  if (named && named !== digest) throw refuse(`${path} holds ${digest}, which is not the digest its name states`);
  let list = null;
  try { list = entries(gunzipSync(packed, { maxOutputLength: MAX_EXPANDED })); } catch { /* refused below */ }
  if (!list) throw refuse(`${path} is not a readable distribution archive (a gzipped ustar of at most ${MAX_EXPANDED / 1024 / 1024} MiB)`);
  const control = list.find(e => e.path === 'distribution.json');
  if (!control) throw refuse(`${path} holds no distribution.json at its root, so it is not a distribution archive`);
  const files = new Map(), seen = new Set();
  for (const entry of list) {
    if (entry.type !== 48 && entry.type !== 0) throw refuse(`${path}: ${entry.path} is not a regular file`);
    if (!safe(entry.path) || seen.has(entry.path.toLowerCase())) throw refuse(`${path}: unsafe path ${entry.path}`);
    seen.add(entry.path.toLowerCase());
    if (entry !== control) files.set(entry.path, entry.bytes);
  }
  let manifest;
  try { manifest = JSON.parse(control.bytes.toString('utf8')); } catch { throw refuse(`${path}: distribution.json is not JSON`); }
  if (!KIT_ID.test(manifest?.id ?? '') || !isVersion(manifest.version) || !Array.isArray(manifest.files)) throw refuse(`${path}: distribution.json names no kit id, version and file list`);
  if (manifest.files.length !== files.size || !manifest.files.every(f => files.has(f?.path) && sha256(files.get(f.path)) === f.sha256)) throw refuse(`${path}: its content does not match its manifest`);
  return { path, digest, manifest, files };
}

// The language-only lock the kit restores with: a carried kit's, whose base satisfies the range.
function languageLock(range) {
  for (const kit of listKits(kitsDir())) {
    const lock = readLock(kit.dir);
    const base = lock?.packages?.find(p => p.id === LANGUAGE);
    if (base && satisfies(base.version, range)) return { ...lock, packages: [base], requests: [{ id: LANGUAGE, range }] };
  }
  throw refuse(`installing this archive is not supported: no kit this plugin carries pins an ${LANGUAGE} in ${range ?? 'its range'}`);
}

const systemsOf = archive => JSON.parse(entries(gunzipSync(readFileSync(archive))).find(e => e.path === 'distribution.json').bytes.toString('utf8')).systems.map(s => s.name);

// The systems the language base provides: the manifest does not carry them per dependency, and the descriptor must.
// Read from the base the pinned CLI restores for the lock.
function baseSystems(work, lock, cli) {
  const at = join(work, 'base');
  mkdirSync(join(at, '.ia'), { recursive: true });
  writeFileSync(join(at, '.ia', 'distributions.lock.json'), releaseText(lock));
  const ran = runIa(at, ['restore', '--apply', '--yes'], { cli });
  const archive = join(at, '.ia', 'distributions', 'cache', `${lock.packages[0].archive}.ia.tgz`);
  if (ran.code !== 0 || !existsSync(archive)) throw refuse(`installing this archive is not supported here: @inventarch/cli ${cli.version ?? 'unknown'} did not restore its language base: ${ran.json?.message ?? ran.stderr.trim()}`);
  return systemsOf(archive);
}

// The archive as a kit folder in a temporary folder: { dir, cleanup }.
export function materializeDistribution({ path, digest, manifest, files }, { cli }) {
  const work = mkdtempSync(join(realpathSync(tmpdir()), 'inventarch-kit-archive-'));
  const cleanup = () => rmSync(work, { recursive: true, force: true });
  const dir = join(work, 'kit');
  const write = (rel, bytes) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), bytes, { flag: 'wx' });
  };
  try {
    for (const [rel, bytes] of files) write(rel, bytes);
    const { id, version, distribution, engine, language, dependencies = [], license, description, source } = manifest;
    const assets = manifest.files.filter(f => f.role !== 'source').map(f => ({ path: f.path, role: f.role }));
    const descriptor = systems => releaseText({ formatVersion: 1, id, version, distribution, engine, language, dependencies: dependencies.map(d => ({ id: d.id, range: d.range, systems: systems?.(d.id) ?? [] })), assets, license, description, source });
    write('.ia/release.json', descriptor());
    const range = dependencies.find(d => d.id === LANGUAGE)?.range;
    const lock = languageLock(range);
    write('.ia/distributions.lock.json', releaseText(lock));
    const kit = { id, version, dir, origin: 'archive', latest: null };
    let built, deps = [];
    try {
      deps = packDependencies(kit, cli);
      // Each dependency's systems, in the descriptor: the base's, and each depended-on kit's own.
      const provided = new Map([[LANGUAGE, baseSystems(work, lock, cli)], ...deps.map(d => [d.kit.id, systemsOf(d.built.archive)])]);
      writeFileSync(join(dir, '.ia', 'release.json'), descriptor(dep => provided.get(dep)));
      built = buildKit(kit, cli, { vendor: deps.flatMap(d => [d.built.archive, d.built.base.path]) });
      if (built.digest !== digest) throw refuse(`${path}: installing this archive is not supported: @inventarch/cli ${cli.version ?? 'unknown'} packs its content to ${built.digest}, not ${digest}, so this plugin cannot keep it as that release`);
      const records = kitRecordNames(dir), file = releaseFile(version);
      write(file, releaseText({ format: 2, kit: id, version, archive: digest, records }));
      write('releases.json', releaseText({ format: 2, kit: id, latest: version, releases: [{ version, archive: digest, manifest: built.manifest, sources: sourcesDigest(dir), language: `${LANGUAGE} ${range}`, cli: `@inventarch/cli ${cli.version}`, file }] }));
    } finally {
      built?.cleanup();
      for (const dep of deps) dep.built.cleanup();
    }
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
