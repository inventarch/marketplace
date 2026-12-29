// ia-agent is a binding preset. No installers, handlers or checkers run here.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { bindingsBytes, readBindings, readBindingsSource, selectBinding, writeBindings } from './binding.mjs';
import { byName, catalogue, preset, presetVersion } from './catalogue.mjs';
import { acquireClosureLock } from './closure-lock.mjs';
import { kitHandlers } from './handlers.mjs';
import { DEFAULT_KITS_DIR, KitError, hostedKitPin, kitBindings, kitChecks, kitOnWrite, listKits, readLock, satisfies } from './kit.mjs';
import { kitProblems, workspaceRoot } from './kit-ops.mjs';
import { readMethodPin } from './method-pin.mjs';
import { pinRootFor, readPin } from './pin.mjs';
import { UsageError } from './workspace.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const csv = value => value === undefined ? [] : [...new Set(value.split(','))].sort();
const fail = message => { throw new KitError(message, 'IA-CORE-PRESET'); };

function effective(data, key) {
  const [lane, activity] = key.split('.');
  try { return selectBinding(data, lane, activity); }
  catch (error) {
    if (error.code === 'IA-CORE-NO-METHOD') return null;
    throw error;
  }
}

function inventory() {
  const bundled = listKits(DEFAULT_KITS_DIR);
  return catalogue.map(row => {
    const matches = bundled.filter(k => k.id === row.id);
    if (matches.length !== 1) fail(`Expected one bundled release for ${row.name}`);
    const kit = matches[0];
    const issues = kitProblems(kit);
    if (issues.length) fail(`${row.name}: ${issues.join(', ')}`);
    const { version, archive, manifest, sources } = kit.latest;
    return {
      ...row, version, archive, manifest, sources,
      checks: Object.keys(kitChecks(kit).checks).sort(),
      handlers: Object.entries(kitHandlers(kit)).filter(([, list]) => list.length).map(([kind]) => kind),
      onWrite: kitOnWrite(kit).map(item => item.name),
      routes: kitBindings(kit).recommend,
    };
  });
}

// A format-1 read normally normalizes singletons and ignores extension
// fields. Refuse a bulk edit that would silently discard private metadata.
function snapshot(root, data) {
  const source = readBindingsSource(root);
  if (!source) {
    if (data.path) fail('Bindings disappeared during preview.');
    return null;
  }
  const parsed = JSON.parse(source.bytes);
  const raw = { defaults: {}, precedence: [], ...parsed };
  for (const [key, value] of Object.entries(raw.bindings)) {
    if (!Array.isArray(value)) raw.bindings[key] = [value];
  }
  const expected = { format: 1, defaults: data.defaults, precedence: data.precedence, bindings: data.bindings };
  if (!data.path || !isDeepStrictEqual(raw, expected))
    fail('Bindings changed or contain unsupported private fields. Preserve those fields before composition.');
  return createHash('sha256').update(source.bytes).digest('hex');
}

function plan(root, options) {
  const extra = csv(options.with);
  for (const name of extra) if (!byName(name)) throw new UsageError(`Unknown ia-agent kit: ${name}`);
  const required = csv(options.require);
  const pinRoot = pinRootFor({ project: options.project, task: options.task });
  const raw = pinRoot && readMethodPin(pinRoot, { workspaceRoot: root, allowLegacy: true });
  const pin = raw && (raw.format === 4 ? raw : readPin(pinRoot, root));
  const data = readBindings(root) ?? { bindings: {}, defaults: {}, precedence: [] };
  const original = snapshot(root, data);
  const lock = readLock(root) ?? {};
  const entries = lock.entries ?? [];
  const rows = [...(lock.packages ?? []), ...entries.filter(e => e.kind === 'package').flatMap(e => e.kits ?? [])];
  const blockers = [];
  const language = rows.filter(row => row.id === 'inventarch/language');
  if (language.length !== 1 || !satisfies(language[0].version, '^3.0.0'))
    blockers.push('Requires a single compatible inventarch/language ^3.0.0 release');
  const offers = new Map();
  const kits = inventory().map(({ routes, ...kit }) => {
    const selected = kit.core || extra.includes(kit.name);
    const installed = rows.filter(row => row.id === kit.id);
    const target = `inventarch/${kit.name}-kit`;
    if (kit.id !== target && ([...rows, ...entries].some(row => row.id === target) || Object.hasOwn(pin?.kits ?? {}, target)))
      blockers.push(`Unverified replacement identity: ${target}`);
    const current = installed.length === 1 && installed[0].version === kit.version
      && installed[0].archive === kit.archive && installed[0].manifest === kit.manifest
      && !entries.some(e => e.kind === 'hosted' && e.id === kit.id);
    if (selected) {
      if (!current) blockers.push(`Requires one local ${kit.id}@${kit.version} matching the bundled archive and manifest`);
      for (const [key, binding] of Object.entries(routes)) {
        if (offers.has(key)) fail(`Conflicting preset recommendations for ${key}`);
        offers.set(key, binding);
      }
    }
    return { ...kit, selected, current };
  });
  for (const check of required) {
    if (!kits.some(k => k.selected && k.current && k.checks.includes(check)))
      blockers.push(`Missing required check provider: ${check}`);
  }

  // Compare every suggestion with the unchanged input. A wildcard added in
  // this same preview must not suppress the preset's own exact suggestions.
  const proposed = { ...data, bindings: { ...data.bindings } };
  const routes = [];
  const keys = new Set([...offers.keys(), ...Object.keys(data.bindings), ...Object.keys(pin?.keys ?? {})]);
  for (const key of [...keys].sort()) {
    const before = effective(data, key);
    const suggestion = offers.get(key);
    const pinned = pin?.keys?.[key];
    let reason = 'existing';
    const wildcard = offers.get(key.split('.')[0] + '.*');
    // A previously selected public lane may acquire its specific public
    // activities on a later opt-in. Never infer this for a private route.
    const publicLane = before?.via === 'wildcard' && !before.profile
      && before.kit === wildcard?.kit && before.capability === wildcard?.capability;
    if (pinned) reason = 'task-pin';
    else if (suggestion && (!before || publicLane)) {
      proposed.bindings[key] = [suggestion];
      reason = 'add';
    } else if (suggestion && before && (before.kit !== suggestion.kit || before.capability !== suggestion.capability || before.profile)) {
      reason = 'preserve';
    }
    routes.push({ key, reason, before, suggestion });
  }
  for (const route of routes) {
    const pinned = pin?.keys?.[route.key];
    route.after = effective(proposed, route.key);
    if (pinned) route.task = { kit: pinned.kit, capability: pinned.capability, revision: pin.revision };
  }
  // A key retained by a private pin does not license a different public
  // package to execute a method, even when its folder has a familiar name.
  const providers = new Set(routes.flatMap(r => [r.after?.kit, r.task?.kit]).filter(Boolean));
  for (const id of providers) {
    const resolved = byName(id)?.id ?? id;
    const available = rows.filter(row => row.id === resolved);
    if (available.length > 1) blockers.push('Duplicate bound provider: ' + id);
    if (!available.length && !hostedKitPin(lock, resolved))
      blockers.push('Missing bound provider: ' + id);
  }
  const report = { preset, version: presetVersion, root, kits, required, routes, blockers };
  const digest = hash([report, original, lock, pinRoot, pin, data, bindingsBytes(root, proposed).toString()]);
  return { report: { ...report, digest }, data, proposed };
}

export function agentOp(repo, options = {}) {
  const root = workspaceRoot(repo);
  if (options.apply && !options.digest) throw new UsageError('agent --apply requires --digest from a preview');
  const { report } = plan(root, options);
  if (report.blockers.length) return { ...report, status: 'refused', applied: false };
  if (!options.apply) return { ...report, status: 'preview', applied: false };
  if (report.digest !== options.digest) fail('Stale ia-agent preview. Preview again.');
  if (!report.routes.some(r => r.reason === 'add')) return { ...report, status: 'unchanged', applied: false };
  const guard = acquireClosureLock(join(root, '.ia', '.ia-agent.lock'));
  try {
    const current = plan(root, options);
    if (current.report.digest !== options.digest) fail('Inputs changed during ia-agent apply. Preview again.');
    current.data.bindings = current.proposed.bindings;
    writeBindings(root, current.data);
    const saved = readBindings(root);
    if (!saved || !bindingsBytes(root, saved).equals(bindingsBytes(root, current.proposed)))
      fail('Binding readback differs. Inspect the workspace before retrying.');
    return { ...report, status: 'applied', applied: true };
  } finally { guard.release(); }
}
