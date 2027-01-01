#!/usr/bin/env node
// The repository's bindings (<repo>/.ia/bindings.json): which kit and
// capability answer each entry point's activity.
//   node scripts/bind.mjs show [<repo>]                                   print the bindings, or { bindings: null }
//   node scripts/bind.mjs set <key> <kit> <capability> [<repo>] [--add]   bind <entry>.<activity> (or <entry>.*); --add keeps the
//                                                                          existing bindings of the key as candidates
//   node scripts/bind.mjs default <entry> <kit> <capability> [<repo>]     the binding an entry falls back to
//   node scripts/bind.mjs precedence <kit...> [--root <repo>]             rank the kits; the first listed wins a conflict
//   node scripts/bind.mjs recommend <kit> [<repo>] [--apply]              the keys the kit recommends (its bindings.json), each
//                                                                          new, already bound so, or kept because the repository
//                                                                          binds it otherwise; --apply writes the new ones only
//   node scripts/bind.mjs check [<repo>] [--strict] [--allow-local <publisher>]
//                                                                          one row per bound kit, saying how its methods are reached:
//                                                                          installed (the lock installs it and the public-kits package
//                                                                          carries it), hosted (the lock pins it as hosted; a pin wins
//                                                                          over a local row), proprietary-installed-locally (the lock
//                                                                          installs a kit the package does not carry) or no-route (no
//                                                                          lock row and no pin). Exit 1 on any no-route row; --strict
//                                                                          also exits 1 on a locally installed proprietary kit unless
//                                                                          --allow-local names its publisher (repeat it, or separate
//                                                                          publishers with commas). It reads only, and runs no kit.
// <repo> defaults to the IA workspace at or above the working folder. Every
// command prints one JSON value. Exit 0, 1 on a refusal, 2 on bad usage.
import { ENTRIES, readBindings, publishBindings } from './lib/binding.mjs';
import { bundledForSource, canonicalKitId, findKit, hostedKitPin, installRemedy, KitError, kitBindings, kitInstallation, packageCarries, publicKitsPackage, readLock } from './lib/kit.mjs';
import { isLanguageSource } from './lib/workbench-source.mjs';
import { findWorkspace, parseArgs, printJson, refuse, UsageError } from './lib/workspace.mjs';

const USAGE = 'usage: bind.mjs show [<repo>] | set <key> <kit> <capability> [<repo>] [--add] [--profile <name>] | default <entry> <kit> <capability> [<repo>] [--profile <name>] | precedence <kit...> [--root <repo>] | recommend <kit> [<repo>] [--apply] | check [<repo>] [--strict] [--allow-local <publisher>]\n';
const KEY = new RegExp(`^(?:${ENTRIES.join('|')})\\.(?:[a-z][a-z0-9-]*|\\*)$`);
const same = (a, b) => a.kit === b.kit && a.capability === b.capability && (a.profile ?? null) === (b.profile ?? null);

// --allow-local may be given more than once and may hold several publishers separated by commas; parseArgs keeps
// only the last value of an option, so the publishers are taken out of argv first.
function takeAllowed(argv) {
  const allowed = new Set(), rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg !== '--allow-local' && !arg.startsWith('--allow-local=')) { rest.push(arg); continue; }
    const value = arg === '--allow-local' ? argv[++i] : arg.slice('--allow-local='.length);
    if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError('--allow-local needs a publisher, the part of a kit id before the slash');
    for (const publisher of value.split(',')) {
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(publisher)) throw new UsageError(`--allow-local takes a publisher such as inventarch, not ${publisher}`);
      allowed.add(publisher);
    }
  }
  return { allowed, rest };
}

// How each bound kit's methods are reached in this repository, from its bindings and its lock alone.
function checkBindings(root, { strict, allowed }) {
  const data = readBindings(root);
  let lock;
  try { lock = readLock(root); } catch (error) { throw new KitError(`.ia/distributions.lock.json is not JSON: ${error.message}`, 'IA-CORE-LOCK-MALFORMED'); }
  // The kits the lock installs through its public-kits package entry: the package carries those, whatever this plugin's own folder holds.
  const publicName = publicKitsPackage()?.name ?? null;
  const fromPackage = new Set((Array.isArray(lock?.entries) ? lock.entries : []).filter(e => e?.kind === 'package' && publicName !== null && e.name === publicName && Array.isArray(e.kits)).flatMap(e => e.kits.map(k => k?.id)));
  const carries = id => fromPackage.has(id) || packageCarries(id);
  const keysOf = new Map();
  const note = (kit, key) => { const id = canonicalKitId(kit); if (!keysOf.has(id)) keysOf.set(id, []); keysOf.get(id).push(key); };
  for (const [key, list] of Object.entries(data?.bindings ?? {})) for (const binding of list) note(binding.kit, key);
  for (const [entry, binding] of Object.entries(data?.defaults ?? {})) note(binding.kit, `defaults.${entry}`);
  const kits = [...keysOf.keys()].sort().map(id => {
    const publisher = id.includes('/') ? id.slice(0, id.indexOf('/')) : null;
    const row = { kit: id, publisher, state: 'no-route', version: null, keys: [...new Set(keysOf.get(id))].sort() };
    const pin = hostedKitPin(lock, id);
    const local = kitInstallation(root, id);
    if (pin) {
      Object.assign(row, { state: 'hosted', version: pin.version });
      if (local) row.shadowedLocal = local.version;
    } else if (local) {
      Object.assign(row, { state: carries(id) ? 'installed' : 'proprietary-installed-locally', version: local.version });
      if (row.state === 'proprietary-installed-locally') row.allowed = publisher !== null && allowed.has(publisher);
    } else if (bundledForSource(root, id)) {
      Object.assign(row, { state: 'bundled', version: findKit(id).latest.version });
    } else if (isLanguageSource(root)) {
      row.remedy = installRemedy(id, process.env, root);
    } else {
      row.remedy = packageCarries(id) ? installRemedy(id, process.env, root) : `pin it as hosted (ia install --hosted ${id}@<version> --archive <sha256> --manifest <sha256>) or bind the key to a kit this repository installs`;
    }
    return row;
  });
  const failing = kits.filter(k => k.state === 'no-route' || (strict && k.state === 'proprietary-installed-locally' && !k.allowed)).map(k => k.kit);
  const counts = Object.fromEntries(['installed', 'bundled', 'hosted', 'proprietary-installed-locally', 'no-route'].map(state => [state, kits.filter(k => k.state === state).length]));
  return { root, path: data?.path ?? null, lock: lock !== undefined, strict, allowLocal: [...allowed].sort(), kits, counts, failing, ok: failing.length === 0 };
}

function workspace(given) {
  const root = findWorkspace(given ?? process.cwd());
  if (!root) throw new UsageError(`${given ?? process.cwd()} is not inside an IA workspace (no .ia/src at or above it)`);
  return root;
}

try {
  const [command, ...argv] = process.argv.slice(2);
  if (command === 'show') {
    const { rest } = parseArgs(argv, {}, { positionals: 1 });
    const root = workspace(rest[0]);
    const data = readBindings(root);
    printJson({ root, path: data?.path ?? null, bindings: data ? data.bindings : null, precedence: data?.precedence ?? [], defaults: data?.defaults ?? {} });
  } else if (command === 'set' || command === 'default') {
    const { options, rest } = parseArgs(argv, { add: 'flag', profile: 'value' }, { positionals: 4 });
    if (rest.length < 3) throw new UsageError(USAGE.trim());
    const [key, kit, capability, repo] = rest;
    const root = workspace(repo);
    if (isLanguageSource(root) && !bundledForSource(root, kit)) throw new KitError(`kit ${kit} could not run here: ${installRemedy(kit, process.env, root)}`, 'IA-CORE-LANGUAGE-SOURCE', { kit });
    const data = readBindings(root) ?? { bindings: {}, precedence: [], defaults: {} };
    const binding = { kit, capability, ...(options.profile ? { profile: options.profile } : {}) };
    if (command === 'default') {
      if (!ENTRIES.includes(key)) throw new UsageError(`default needs an entry point (${ENTRIES.join(', ')}), not ${key}`);
      data.defaults[key] = binding;
    } else {
      if (!KEY.test(key)) throw new UsageError(`a key is <entry>.<activity> or <entry>.*, with the entry one of ${ENTRIES.join(', ')}: ${key}`);
      const current = data.bindings[key] ?? [];
      data.bindings[key] = options.add ? [...current.filter(c => !(c.kit === kit && c.capability === capability)), binding] : [binding];
    }
    const path = publishBindings(root, data);
    printJson({ root, path, key, binding, candidates: command === 'default' ? 1 : data.bindings[key].length });
  } else if (command === 'precedence') {
    const { options, rest } = parseArgs(argv, { root: 'value' }, { positionals: 64 });
    if (rest.length === 0) throw new UsageError('precedence needs at least one kit id');
    const root = workspace(options.root);
    const data = readBindings(root) ?? { bindings: {}, precedence: [], defaults: {} };
    data.precedence = [...new Set(rest)];
    const path = publishBindings(root, data);
    printJson({ root, path, precedence: data.precedence });
  } else if (command === 'recommend') {
    // The repository chooses: a key it already binds, to this kit or another, is
    // never overwritten, and precedence is left alone.
    const { options, rest } = parseArgs(argv, { apply: 'flag' }, { positionals: 2 });
    if (rest.length < 1) throw new UsageError(USAGE.trim());
    const kit = findKit(rest[0]);
    const { recommend, unbound, undeclared } = kitBindings(kit);
    const given = findWorkspace(rest[1] ?? process.cwd());
    if (options.apply && given && isLanguageSource(given) && !bundledForSource(given, kit.id)) throw new KitError(`kit ${kit.id} could not run here: ${installRemedy(kit.id, process.env, given)}`, 'IA-CORE-LANGUAGE-SOURCE', { kit: kit.id });
    const root = options.apply ? workspace(rest[1]) : findWorkspace(rest[1] ?? process.cwd());
    const data = root ? readBindings(root) ?? { bindings: {}, precedence: [], defaults: {} } : null;
    const added = [], already = [], kept = [];
    for (const [key, binding] of Object.entries(recommend)) {
      const current = data?.bindings[key] ?? [];
      if (!current.length) added.push(key);
      else if (current.length === 1 && same(current[0], binding)) already.push(key);
      else kept.push({ key, bound: current });
    }
    let path = null;
    if (options.apply && added.length) {
      for (const key of added) data.bindings[key] = [recommend[key]];
      path = publishBindings(root, data);
    }
    printJson({ root, kit: kit.id, recommend, unbound, undeclared, [options.apply ? 'added' : 'wouldAdd']: added, already, kept, path, applied: Boolean(options.apply) });
  } else if (command === 'check') {
    const { allowed, rest: remaining } = takeAllowed(argv);
    const { options, rest } = parseArgs(remaining, { strict: 'flag' }, { positionals: 1 });
    const report = checkBindings(workspace(rest[0]), { strict: Boolean(options.strict), allowed });
    printJson(report);
    if (!report.ok) process.exitCode = 1;
  } else {
    throw new UsageError(USAGE.trim());
  }
} catch (error) {
  process.exit(refuse(error));
}
