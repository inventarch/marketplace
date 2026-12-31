// Retains exact carried method and core helper bytes. This deliberately does
// not claim the full qualified method-closure schema or ambient executor proof.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closureStore } from './home.mjs';
import { findKit, KitError } from './kit.mjs';
import { canonical } from './packet.mjs';

const FORMAT = 'inventarch.method-bytes/1';
const PLUGIN = fileURLToPath(new URL('../..', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new KitError(message, 'IA-CORE-CLOSURE-INTEGRITY'); };
const store = () => closureStore();
function files(root) {
  const found = [], folded = new Set();
  let bytes = 0;
  function visit(dir) {
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail(`method directory is not regular: ${dir}`);
    for (const name of readdirSync(dir).sort()) {
      if (name.includes('\\') || name.includes(':') || name.includes('\0')) fail('unsafe retained path');
      const path = join(dir, name), rel = relative(root, path).replace(/\\/g, '/');
      if (rel === '.ia/distributions' || rel === '.ia/work') continue;
      const entry = lstatSync(path);
      const key = rel.normalize('NFC').toLowerCase();
      if (folded.has(key)) fail(`case-fold collision in method: ${rel}`);
      folded.add(key);
      if (entry.isSymbolicLink()) fail(`method symlink is unsupported: ${rel}`);
      if (entry.isDirectory()) { visit(path); continue; }
      if (!entry.isFile()) fail(`method content is not a file: ${rel}`);
      const data = readFileSync(path);
      bytes += data.length;
      if (data.length > 16 * 1024 * 1024 || bytes > 128 * 1024 * 1024 || found.length >= 10000) fail('retained method resource limit exceeded');
      found.push({ path: rel, sha256: sha(data), bytes: data.length, data });
    }
  }
  visit(root);
  return found;
}
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
function inventory(root) { return files(root).map(({ data, ...entry }) => entry).sort(byPath); }
// Ordinary retained runners use the core identity, the process helper's
// qualified Windows supervisor data and the trusted publishers (lib/trust.mjs).
// Retain these exact dependencies too; do not copy the other kits or silently
// consult a current installation.
export const CARRIER_MANIFESTS = Object.freeze([
  '.claude-plugin/plugin.json',
  'plugin.json',
  '.codex-plugin/plugin.json',
  'gemini-extension.json',
]);
const SUPPORT_CONFIG = Object.freeze(['config/qualified-process-tools.json', 'config/trusted-publishers.json']);
const MAX_SUPPORT_BYTES = 256 * 1024;
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

// Read a bounded regular file through one descriptor so symlinks, FIFOs, and mid-read swaps fail closed.
function readRegular(path, label, limit, tooLarge, lstatFn = lstatSync) {
  let pre;
  try {
    pre = lstatFn(path, { bigint: true });
  } catch (error) {
    if (error?.code === 'ENOENT') fail(`core support input is missing: ${label}`);
    if (error?.code === 'ENOTDIR') fail(`core support input is not regular: ${label}`);
    throw error;
  }
  if (pre.isSymbolicLink() || !pre.isFile()) fail(`core support input is not regular: ${label}`);
  if (BigInt(pre.size) > BigInt(limit)) fail(tooLarge);

  let fd;
  try {
    fd = openSync(path, READ);
  } catch (error) {
    if (error?.code === 'ELOOP' || error?.code === 'EISDIR') fail(`core support input is not regular: ${label}`);
    if (error?.code === 'ENOENT') fail(`core support input is missing: ${label}`);
    throw error;
  }
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile()) fail(`core support input is not regular: ${label}`);
    if (opened.size > BigInt(limit)) fail(tooLarge);
    // Read at most limit + 1 bytes so mid-read growth cannot allocate unbounded memory.
    const cap = Number(opened.size) + 1;
    const buf = Buffer.alloc(Math.min(cap, limit + 1));
    let total = 0;
    while (total < buf.length) {
      const n = readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
    }
    if (total > limit) fail(tooLarge);
    const data = buf.subarray(0, total);
    let named;
    try {
      named = lstatFn(path, { bigint: true });
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') fail(`core support input changed while it was read: ${label}`);
      throw error;
    }
    if (BigInt(data.length) !== opened.size || !named.isFile() || named.isSymbolicLink() || BigInt(named.dev) !== opened.dev || BigInt(named.ino) !== opened.ino) {
      fail(`core support input changed while it was read: ${label}`);
    }
    return data;
  } finally {
    closeSync(fd);
  }
}

function readSupportPath(carrier, path, lstatFn = lstatSync) {
  const parts = path.split('/');
  let current = carrier;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    if (index < parts.length - 1) {
      let stat;
      try {
        stat = lstatFn(current);
      } catch (error) {
        if (error?.code === 'ENOENT') fail(`core support input is missing: ${path}`);
        if (error?.code === 'ENOTDIR') fail(`core support input is not regular: ${path}`);
        throw error;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) fail(`core support input is not regular: ${path}`);
    }
  }
  const data = readRegular(current, path, MAX_SUPPORT_BYTES, `core support input is too large: ${path}`, lstatFn);
  return { path, sha256: sha(data), bytes: data.length, data };
}

// Only a missing component (ENOENT) permits fallback. Any symlink (including a dangling or empty-dir link)
// or non-regular path component fails closed immediately rather than falling through to a later manifest.
export function hasCarrierManifest(carrier, candidate, lstatFn = lstatSync) {
  const parts = candidate.split('/');
  let current = carrier;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    let stat;
    try {
      stat = lstatFn(current);
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      if (error?.code === 'ENOTDIR') fail(`core support input is not regular: ${candidate}`);
      throw error;
    }
    const last = index === parts.length - 1;
    if (stat.isSymbolicLink() || (last ? !stat.isFile() : !stat.isDirectory())) {
      fail(`core support input is not regular: ${candidate}`);
    }
  }
  return true;
}

export function readCarrierManifest(carrier = PLUGIN, { lstatFn = lstatSync } = {}) {
  const path = CARRIER_MANIFESTS.find(candidate => hasCarrierManifest(carrier, candidate, lstatFn));
  if (!path) fail(`core support input is missing: expected one of ${CARRIER_MANIFESTS.join(', ')}`);
  const manifest = readSupportPath(carrier, path, lstatFn);
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.data));
  } catch {
    fail(`carrier manifest is not UTF-8 JSON: ${path}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    fail(`carrier manifest must be a JSON object: ${path}`);
  }
  if (typeof parsed.name !== 'string' || parsed.name.trim().length === 0 || typeof parsed.version !== 'string' || parsed.version.trim().length === 0) {
    fail(`carrier manifest must declare non-empty string name and version: ${path}`);
  }
  return { ...manifest, parsed };
}

export function supportFiles(carrier = PLUGIN) {
  const { parsed: _parsed, ...manifest } = readCarrierManifest(carrier);
  return [manifest, ...SUPPORT_CONFIG.map(config => readSupportPath(carrier, config))];
}
function verify(root, manifest, digest) {
  if (manifest.format !== FORMAT || sha(canonical(manifest)) !== digest) fail('retained method manifest digest mismatch');
  if (canonical(inventory(join(root, 'payload'))) !== canonical(manifest.files)) fail('retained method bytes differ from their content digest');
  return manifest;
}
export function retainedKit(digest) {
  if (!/^[a-f0-9]{64}$/.test(digest ?? '')) fail('invalid retained method digest');
  const root = join(store(), digest), path = join(root, 'manifest.json');
  if (!existsSync(path)) throw new KitError(`retained method ${digest} is missing; restore its exact bytes or explicitly rebind`, 'IA-CORE-CLOSURE-MISSING');
  let manifest;
  try { manifest = JSON.parse(readFileSync(path, 'utf8')); } catch { fail('retained method manifest is not JSON'); }
  verify(root, manifest, digest);
  const pluginDir = join(root, 'payload');
  const kit = findKit(manifest.kit, join(pluginDir, 'config', 'kits'));
  return { ...kit, pluginDir, retained: digest };
}
export function retainKit(kit, { pluginDir = PLUGIN } = {}) {
  if (kit.retained) return retainedKit(kit.retained);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(kit.folder)) fail('unsafe kit folder');
  const source = [
    ...files(kit.dir).map(entry => ({ ...entry, path: `config/kits/${kit.folder}/${entry.path}` })),
    ...files(join(pluginDir, 'scripts')).map(entry => ({ ...entry, path: `scripts/${entry.path}` })),
    ...supportFiles(pluginDir),
  ];
  if (source.length > 10000 || source.reduce((sum, entry) => sum + entry.bytes, 0) > 128 * 1024 * 1024) fail('retained method resource limit exceeded');
  // Canonical order is the complete relative path, not directory traversal order.
  source.sort(byPath);
  const manifest = { format: FORMAT, kit: kit.id, files: source.map(({ data, ...entry }) => entry) };
  const digest = sha(canonical(manifest));
  mkdirSync(store(), { recursive: true, mode: 0o700 });
  const target = join(store(), digest);
  if (existsSync(target)) return retainedKit(digest);
  const work = mkdtempSync(join(store(), 'staging-'));
  try {
    for (const entry of source) {
      const destination = join(work, 'payload', entry.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, entry.data, { flag: 'wx' });
    }
    writeFileSync(join(work, 'manifest.json'), canonical(manifest) + '\n', { flag: 'wx' });
    verify(work, manifest, digest);
    // Source changes during capture refuse publication rather than mixing reads.
    const now = [
      ...inventory(kit.dir).map(entry => ({ ...entry, path: `config/kits/${kit.folder}/${entry.path}` })),
      ...inventory(join(pluginDir, 'scripts')).map(entry => ({ ...entry, path: `scripts/${entry.path}` })),
      ...supportFiles(pluginDir).map(({ data, ...entry }) => entry),
    ].sort(byPath);
    if (canonical(now) !== canonical(manifest.files)) fail('method changed while retaining its bytes');
    try { renameSync(work, target); } catch (error) { if (!existsSync(target)) throw error; }
    return retainedKit(digest);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
