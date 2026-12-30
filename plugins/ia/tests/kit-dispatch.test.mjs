// Qualification and unit tests for inventarch/ia-dispatch-kit (ia-dispatch 0.5.0).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkKitLayering, scanCodeAssets } from '../../../tools/check-kit-layering.mjs';
import { adopt, findKit, kitBindings, kitDelivery, sourcesDigest } from '../scripts/lib/kit.mjs';
import { kitRecordNames } from '../scripts/lib/records.mjs';
import { expandFolder } from '../scripts/lib/releases.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const KIT = join(PLUGIN, 'config', 'kits', 'ia-dispatch');
const SOURCE_KIT = join(REPO_ROOT, 'kits', 'ia-dispatch');
const RESOLVE = join(PLUGIN, 'scripts', 'resolve.mjs');
const BIND = join(PLUGIN, 'scripts', 'bind.mjs');
const AGENTS = join(PLUGIN, 'agents');
const KIT_ID = 'inventarch/ia-dispatch-kit';
const SYSTEM = 'ia-dispatch';
const REPO_CLI = join(REPO_ROOT, 'node_modules', '@inventarch', 'cli', 'dist', 'main.js');
const CLI = process.env.IA_CORE_TEST_CLI ?? (existsSync(REPO_CLI) ? REPO_CLI : null);
const SKIP_CLI = !CLI && 'install @inventarch/cli or set IA_CORE_TEST_CLI';

const ROLES = ['documentation', 'asset'];
const FORBIDDEN_SIDECARS = ['checks.json', 'handlers.json', 'onwrite.json'];
const BLOCKING_LAWS = [
  'governance-system/governance/law/dispatch-acyclic-and-distinct-roles',
  'governance-system/governance/law/dispatch-explicit-budgets-and-scope',
  'governance-system/governance/law/dispatch-land-before-ephemeral-exit',
  'governance-system/governance/law/dispatch-reconcile-before-retry-and-stale-rejection',
  'governance-system/governance/law/dispatch-structured-output-and-evidence-gate',
];
const EXPECTED_BINDINGS = {
  'work.dispatch': { kit: KIT_ID, capability: 'dispatch-plan', profile: 'dispatch-planner-profile' },
  'work.dispatch-run': { kit: KIT_ID, capability: 'dispatch-execute', profile: 'dispatch-coordinator-profile' },
  'work.dispatch-verify': { kit: KIT_ID, capability: 'dispatch-verify', profile: 'dispatch-verifier-profile' },
};
const CAPABILITIES = ['dispatch-plan', 'dispatch-execute', 'dispatch-verify'];

const walk = dir =>
  readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

function parseRecords(kitDir = KIT) {
  const srcRoot = join(kitDir, '.ia', 'src');
  const records = [];
  for (const file of walk(srcRoot).filter(f => f.endsWith('.ia')).sort()) {
    const rel = relative(srcRoot, file).replace(/\\/g, '/');
    const text = readFileSync(file, 'utf8');
    assert.ok(text.startsWith('#! ia 1.0\n'), `${rel}: native header`);
    for (const block of text.split(/^(?=@)/m).filter(b => b.startsWith('@'))) {
      const lines = block.trimEnd().split('\n');
      const [, word, name] = /^@([a-z-]+)\s+([a-z0-9-]+)$/.exec(lines[0]) ?? [];
      assert.ok(word && name, `${rel}: malformed header ${lines[0]}`);
      records.push({ file: rel, word, name, body: lines.slice(1) });
    }
  }
  return records;
}

function sectionField(record, section, key) {
  let inSection = false;
  for (const line of record.body) {
    if (/^  [a-z-]+$/.test(line)) inSection = line.trim() === section;
    else if (inSection) {
      const m = new RegExp(`^    ${key} (.*)$`).exec(line);
      if (m) return m[1];
    }
  }
  return undefined;
}

function assetProblems(root = KIT) {
  const descriptor = JSON.parse(readFileSync(join(root, '.ia', 'release.json'), 'utf8'));
  const problems = [];
  for (const asset of descriptor.assets) {
    const full = join(root, asset.path);
    if (!ROLES.includes(asset.role)) problems.push(`${asset.path}: invalid role ${asset.role}`);
    if (!existsSync(full)) {
      problems.push(`${asset.path}: missing`);
      continue;
    }
    if (asset.path.endsWith('.md') && asset.role !== 'documentation') problems.push(`${asset.path}: expected documentation role`);
    if (!asset.path.endsWith('.md') && asset.role !== 'asset') problems.push(`${asset.path}: expected asset role`);
  }
  const shipped = ['assets', 'scripts']
    .filter(d => existsSync(join(root, d)))
    .flatMap(d => walk(join(root, d)))
    .map(f => relative(root, f).replace(/\\/g, '/'));
  for (const rel of shipped) {
    if (!descriptor.assets.some(a => a.path === rel)) problems.push(`${rel}: shipped but not listed in release.json`);
  }
  for (const sidecar of ['bindings.json', 'delivery.json']) {
    if (existsSync(join(root, sidecar)) && !descriptor.assets.some(a => a.path === sidecar)) {
      problems.push(`${sidecar}: missing from release.json assets`);
    }
  }
  return problems;
}

function releaseProblems(root = KIT) {
  const descriptor = JSON.parse(readFileSync(join(root, '.ia', 'release.json'), 'utf8'));
  const index = JSON.parse(readFileSync(join(root, 'releases.json'), 'utf8'));
  const problems = [];
  if (index.format !== 2) problems.push('releases.json: expected format 2');
  if (index.kit !== descriptor.id) problems.push(`releases.json kit ${index.kit} !== ${descriptor.id}`);
  const expanded = expandFolder(root);
  const recorded = expanded.releases.find(r => r.version === descriptor.version);
  if (!recorded) {
    problems.push(`releases.json records no release ${descriptor.version}`);
    return problems;
  }
  if (recorded.sources !== sourcesDigest(root)) problems.push('sources digest mismatch');
  if (JSON.stringify(recorded.records) !== JSON.stringify(kitRecordNames(root))) problems.push('recorded records mismatch');
  return problems;
}

function isolatedEnv(base) {
  const home = join(base, 'home');
  const temp = join(base, 'temp');
  const closures = join(base, 'closures');
  mkdirSync(home, { recursive: true });
  mkdirSync(temp, { recursive: true });
  mkdirSync(closures, { recursive: true });
  const env = {
    ...process.env,
    IA_HOME: home,
    IA_CLI_PATH: CLI,
    IA_CORE_CLOSURES_DIR: closures,
    IA_NO_HANDOFF: '1',
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
  };
  for (const key of ['IA_CORE_KITS_DIR', 'IA_CORE_RUN_ROOT', 'IA_METHOD_CLI']) delete env[key];
  return env;
}

test('REQ-DISPATCH-01 success: pure-.ia kit admits offline with steward hygiene, clean-room content and 3.2.0/3.4.0 compatibility', { skip: SKIP_CLI }, t => {
  const denyOtherKit = /\b(?!ia-dispatch-kit\b)ia-[a-z]+(?:-[a-z]+)*-kit(?!-)\b/;
  const deny =
    /private-|inventarch\/(?!ia-dispatch-kit\b|language\b|cli\b|marketplace\.git\b)|Proprietary|UNLICENSED|run_workflow|transcript\.jsonl|sidecar:\/\/|CONVERSATION_ID|codex-local|codex-unreal|ia-apps|kits\/_support|google3|antigravity|flash_lite|PR #\d+|#\d{2,}/i;

  for (const root of [KIT, SOURCE_KIT]) {
    const descriptor = JSON.parse(readFileSync(join(root, '.ia', 'release.json'), 'utf8'));
    assert.equal(descriptor.id, KIT_ID);
    assert.equal(descriptor.license, 'Apache-2.0');
    assert.deepEqual(descriptor.dependencies.map(d => d.id), ['inventarch/language']);
    assert.deepEqual(scanCodeAssets(root), [], `${root} must ship zero executable code or handler sidecars`);
    for (const sidecar of FORBIDDEN_SIDECARS) {
      assert.equal(existsSync(join(root, sidecar)), false, `${root} must not ship ${sidecar}`);
    }
    assert.equal(existsSync(join(root, 'scripts')), false, `${root} must not ship scripts/`);

    for (const file of walk(root).filter(f => !relative(root, f).replace(/\\/g, '/').startsWith('releases'))) {
      const bytes = readFileSync(file);
      assert.equal(bytes.includes(0x0d), false, `${relative(root, file)}: CR byte found`);
      const lines = bytes.toString('utf8').split('\n');
      for (const [i, line] of lines.entries()) {
        assert.doesNotMatch(line, denyOtherKit, `${relative(root, file)}:${i + 1}`);
        assert.doesNotMatch(line, deny, `${relative(root, file)}:${i + 1}`);
      }
    }
  }

  const records = parseRecords(KIT);
  assert.ok(records.some(r => r.word === 'system' && r.name === SYSTEM));
  assert.ok(records.some(r => r.word === 'agent' && r.name === `${SYSTEM}-steward`));
  assert.ok(records.some(r => r.word === 'mandate' && r.name === `${SYSTEM}-stewardship`));
  assert.deepEqual(
    records.filter(r => r.word === 'schema'),
    [],
    'ia-dispatch mints zero schemas',
  );

  const dist = records.find(r => r.word === 'distribution' && r.name === `${SYSTEM}-distribution`);
  assert.ok(dist, 'missing @distribution ia-dispatch-distribution');
  assert.equal(sectionField(dist, 'distribution', 'records'), `[@system ${SYSTEM}]`, 'distribution lists only @system ia-dispatch');

  // Restore and validate a scratch copy of the kit itself.
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req01-ok-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const env = isolatedEnv(scratch);
  const kitCopy = join(scratch, 'kit');
  cpSync(KIT, kitCopy, { recursive: true });

  const restored = spawnSync(process.execPath, [CLI, 'restore', '--apply', '--yes', '--root', kitCopy, '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  const validated = spawnSync(process.execPath, [CLI, 'validate', '--root', kitCopy, '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const verdict = JSON.parse(validated.stdout);
  assert.equal(verdict.status, 'admitted');
  assert.equal(verdict.counts.errors, 0);
  const coverage = verdict.checks?.results?.find(c => c.name === 'ia-dispatch-coverage');
  assert.equal(coverage?.outcome, 'pass', JSON.stringify(verdict.checks));

  // Verify offline adoption and admission on BOTH inventarch/language 3.2.0 and 3.4.0 consumers.
  const bases = JSON.parse(readFileSync(join(REPO_ROOT, 'node_modules', '@inventarch', 'cli', 'assets', 'bases.json'), 'utf8'));
  const lang320 = bases.find(b => b.id === 'inventarch/language' && b.version === '3.2.0');
  const lang340 = bases.find(b => b.id === 'inventarch/language' && b.version === '3.4.0');
  assert.ok(lang320 && lang340, 'CLI 3.13.0 must carry both 3.2.0 and 3.4.0 language bases');

  for (const base of [lang320, lang340]) {
    const ws = join(scratch, `ws-${base.version}`);
    const init = spawnSync(process.execPath, [CLI, 'init', ws, '--host', 'none', '--apply', '--yes', '--json'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(init.status, 0, init.stdout + init.stderr);

    const lockPath = join(ws, '.ia', 'distributions.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.requests = [{ id: 'inventarch/language', range: `^${base.version}` }];
    lock.packages = [
      {
        id: 'inventarch/language',
        version: base.version,
        archive: base.archive,
        manifest: base.manifest,
        location: `sha256:${base.archive}`,
        dependencies: [],
      },
    ];
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
    const restoreBase = spawnSync(process.execPath, [CLI, 'restore', '--apply', '--yes', '--root', ws, '--json'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(restoreBase.status, 0, `${base.version} restore: ${restoreBase.stdout}${restoreBase.stderr}`);

    adopt(ws, findKit('ia-dispatch'), { cli: { argv: [process.execPath, CLI], version: '3.13.0' }, env });
    const wsFile = join(ws, '.ia', 'src', 'workspace.ia');
    writeFileSync(wsFile, readFileSync(wsFile, 'utf8').replace(/systems \[([^\]]+)\]/, `systems [$1, @system ${SYSTEM}]`));

    const wsValidated = spawnSync(process.execPath, [CLI, 'validate', '--root', ws, '--json'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(wsValidated.status, 0, `${base.version} validate: ${wsValidated.stdout}${wsValidated.stderr}`);
    const wsVerdict = JSON.parse(wsValidated.stdout);
    assert.equal(wsVerdict.status, 'admitted');
    assert.equal(wsVerdict.counts.errors, 0);
  }
});

test('REQ-DISPATCH-01 failure: unknown evaluator is refused at restore', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req01-fail-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const env = isolatedEnv(scratch);
  const copy = join(scratch, 'kit');
  cpSync(KIT, copy, { recursive: true });
  const compPath = join(copy, '.ia', 'src', 'systems', SYSTEM, 'records', 'compliance.ia');
  writeFileSync(compPath, readFileSync(compPath, 'utf8').replace('runs COMP-COVERAGE', 'runs COMP-UNKNOWN-RUNNER'));

  const restored = spawnSync(process.execPath, [CLI, 'restore', '--apply', '--yes', '--root', copy, '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.notEqual(restored.status, 0, 'unknown evaluator must be refused');
  assert.match(restored.stdout + restored.stderr, /IA-COMP-CHECK-UNKNOWN/);
});

test('REQ-DISPATCH-02 success: assets, format 2 release metadata and strict runsCode:false layering pass', { skip: SKIP_CLI }, () => {
  for (const root of [KIT, SOURCE_KIT]) {
    assert.deepEqual(assetProblems(root), [], `${root} assets`);
    assert.deepEqual(releaseProblems(root), [], `${root} release metadata`);
  }
  const report = checkKitLayering({ targets: [SOURCE_KIT], cliEntry: CLI, cliVersion: '3.13.0', strictOffers: true });
  assert.equal(report.status, 'passed', JSON.stringify(report.findings));
  assert.equal(report.kits.length, 1);
  assert.equal(report.kits[0].id, KIT_ID);
  assert.equal(report.kits[0].runsCode, false);
  assert.deepEqual(report.kits[0].offers, ['work.dispatch', 'work.dispatch-run', 'work.dispatch-verify']);
});

test('REQ-DISPATCH-02 failure: drifted assets, tampered sources and unexempted scripts are refused', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req02-fail-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  // 1. Missing declared asset
  const missingAsset = join(scratch, 'missing-asset');
  cpSync(KIT, missingAsset, { recursive: true });
  rmSync(join(missingAsset, 'assets', 'envelope-template.json'));
  assert.ok(assetProblems(missingAsset).some(p => p.includes('assets/envelope-template.json: missing')));

  // 2. Tampered source record without repacking
  const tampered = join(scratch, 'tampered');
  cpSync(KIT, tampered, { recursive: true });
  const lawsPath = join(tampered, '.ia', 'src', 'systems', SYSTEM, 'records', 'laws.ia');
  writeFileSync(lawsPath, readFileSync(lawsPath, 'utf8') + '\n# tampered\n');
  assert.ok(releaseProblems(tampered).some(p => p.includes('sources digest mismatch')));

  // 3. Added executable script violates runsCode: false
  const withScript = join(scratch, 'with-script');
  cpSync(KIT, withScript, { recursive: true });
  mkdirSync(join(withScript, 'scripts'), { recursive: true });
  writeFileSync(join(withScript, 'scripts', 'helper.mjs'), 'export const run = () => true;\n');
  const report = checkKitLayering({ targets: [withScript], cliEntry: CLI, cliVersion: '3.13.0', strictOffers: true });
  assert.equal(report.status, 'refused');
  assert.ok(
    report.findings.some(f => f.kit === KIT_ID && f.code === 'RUNS_CODE_UNEXEMPTED'),
    `expected RUNS_CODE_UNEXEMPTED, got ${JSON.stringify(report.findings)}`,
  );
});

test('REQ-DISPATCH-03 success: bound work.dispatch, work.dispatch-run and work.dispatch-verify resolve sixteen cells and all blocking laws', { skip: SKIP_CLI }, t => {
  const bindings = kitBindings(findKit('ia-dispatch'));
  assert.deepEqual(bindings.undeclared, []);
  assert.deepEqual(bindings.recommend, EXPECTED_BINDINGS);
  assert.deepEqual(bindings.unbound, CAPABILITIES);
  for (const key of Object.keys(bindings.recommend)) {
    assert.equal(key.includes('*'), false, `${key}: public base kit must not recommend wildcard keys`);
  }
  const delivery = kitDelivery(findKit('ia-dispatch'));
  assert.deepEqual(delivery, { whole: CAPABILITIES, undeclared: [] });

  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req03-ok-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const ws = join(base, 'ws');
  const env = isolatedEnv(base);

  const init = spawnSync(process.execPath, [CLI, 'init', ws, '--host', 'none', '--apply', '--yes', '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(init.status, 0, init.stdout + init.stderr);
  adopt(ws, findKit('ia-dispatch'), { cli: { argv: [process.execPath, CLI], version: '3.13.0' }, env });
  const wsFile = join(ws, '.ia', 'src', 'workspace.ia');
  writeFileSync(wsFile, readFileSync(wsFile, 'utf8').replace(/systems \[([^\]]+)\]/, `systems [$1, @system ${SYSTEM}]`));

  const bound = spawnSync(process.execPath, [BIND, 'recommend', KIT_ID, ws, '--apply'], { cwd: ws, env, encoding: 'utf8', windowsHide: true });
  assert.equal(bound.status, 0, bound.stdout + bound.stderr);

  for (const [key, expected] of Object.entries(EXPECTED_BINDINGS)) {
    const [entry, activity] = key.split('.');
    const resolved = spawnSync(
      process.execPath,
      [RESOLVE, '--entry', entry, '--activity', activity, '--root', ws, '--json'],
      { cwd: ws, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180_000, windowsHide: true },
    );
    assert.equal(resolved.status, 0, `${key}: ${resolved.stdout}${resolved.stderr}`);
    const packet = JSON.parse(resolved.stdout);
    assert.equal(packet.binding.kit, KIT_ID);
    assert.equal(packet.binding.capability, expected.capability);
    assert.equal(packet.role.profile, `agent-composition-system/binding/agent-profile/${expected.profile}`);
    assert.deepEqual(
      packet.requestedOperations,
      expected.capability === 'dispatch-verify' ? ['read'] : ['read', 'local-write'],
      `${key}: requestedOperations`,
    );
    assert.equal(packet.envelope.kitInstalled, true);
    assert.equal(packet.instructions.length, 16, `${key}: all sixteen cells`);
    assert.deepEqual(
      packet.instructions.map(c => c.address.split('#')[1].split('/')[0]),
      ['orient', 'plan', 'act', 'learn'].flatMap(p => Array(4).fill(p)),
      `${key}: four phases in order`,
    );
    for (const cell of packet.instructions) {
      assert.equal(cell.source, 'playbook');
      assert.ok(cell.address.startsWith(`governance-system/definition/procedure/${expected.capability}#`));
    }
    const alwaysRules = new Set(packet.references.filter(r => r.when === 'always').map(r => r.identity));
    for (const law of BLOCKING_LAWS) {
      assert.ok(alwaysRules.has(law), `${key}: expected blocking law ${law} in ${JSON.stringify([...alwaysRules])}`);
    }
    assert.deepEqual(packet.missing.filter(m => ['instructions', 'delivery', 'record'].includes(m.kind)), [], `${key}: missing`);
  }
});

test('REQ-DISPATCH-03 failure: undeclared binding capabilities, profiles and delivery entries are reported', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req03-fail-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  const badCap = join(scratch, 'bad-cap');
  cpSync(KIT, badCap, { recursive: true });
  writeFileSync(
    join(badCap, 'bindings.json'),
    JSON.stringify({ format: 1, recommend: { 'work.dispatch': { capability: 'does-not-exist' } }, unbound: ['does-not-exist'] }, null, 2) + '\n',
  );
  const capRes = kitBindings({ dir: badCap, id: KIT_ID });
  assert.ok(capRes.undeclared.includes('work.dispatch'));
  assert.ok(capRes.undeclared.includes('does-not-exist'));

  const badProfile = join(scratch, 'bad-profile');
  cpSync(KIT, badProfile, { recursive: true });
  writeFileSync(
    join(badProfile, 'bindings.json'),
    JSON.stringify({ format: 1, recommend: { 'work.dispatch-verify': { capability: 'dispatch-verify', profile: 'ghost-profile' } } }, null, 2) + '\n',
  );
  const profRes = kitBindings({ dir: badProfile, id: KIT_ID });
  assert.ok(profRes.undeclared.includes('work.dispatch-verify'));

  const badDelivery = join(scratch, 'bad-delivery');
  cpSync(KIT, badDelivery, { recursive: true });
  writeFileSync(join(badDelivery, 'delivery.json'), JSON.stringify({ format: 1, whole: ['dispatch-plan', 'nonexistent-cap'] }, null, 2) + '\n');
  const delRes = kitDelivery({ dir: badDelivery, id: KIT_ID });
  assert.deepEqual(delRes.undeclared, ['nonexistent-cap']);
});

test('REQ-DISPATCH-04 success: all three dispatch capabilities resolve unbound outside an IA workspace', { skip: SKIP_CLI }, t => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req04-ok-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const plain = join(base, 'plain');
  mkdirSync(plain, { recursive: true });
  const env = isolatedEnv(base);

  for (const capability of CAPABILITIES) {
    const resolved = spawnSync(
      process.execPath,
      [RESOLVE, '--entry', 'work', '--activity', 'dispatch', '--root', plain, '--kit', KIT_ID, '--capability', capability, '--json'],
      { cwd: plain, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180_000, windowsHide: true },
    );
    assert.equal(resolved.status, 0, `${capability}: ${resolved.stdout}${resolved.stderr}`);
    const packet = JSON.parse(resolved.stdout);
    assert.equal(packet.binding.via, 'unbound');
    assert.equal(packet.binding.capability, capability);
    assert.equal(packet.closure.kit, KIT_ID);
    assert.equal(packet.instructions.length, 16, `${capability}: sixteen cells unbound`);
    assert.deepEqual(
      packet.instructions.map(c => c.address.split('#')[1].split('/')[0]),
      ['orient', 'plan', 'act', 'learn'].flatMap(p => Array(4).fill(p)),
    );
  }
});

test('REQ-DISPATCH-04 failure: undeclared unbound capabilities and uninstalled locks are refused', { skip: SKIP_CLI }, t => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req04-fail-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const plain = join(base, 'plain');
  const ws = join(base, 'ws');
  mkdirSync(plain, { recursive: true });
  const env = isolatedEnv(base);

  const undeclared = spawnSync(
    process.execPath,
    [RESOLVE, '--entry', 'work', '--activity', 'dispatch', '--root', plain, '--kit', KIT_ID, '--capability', 'not-a-dispatch-capability', '--json'],
    { cwd: plain, env, encoding: 'utf8', windowsHide: true },
  );
  assert.notEqual(undeclared.status, 0);
  assert.equal(JSON.parse(undeclared.stdout).error.code, 'IA-CORE-UNBOUND-UNDECLARED');

  const init = spawnSync(process.execPath, [CLI, 'init', ws, '--host', 'none', '--apply', '--yes', '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(init.status, 0, init.stdout + init.stderr);
  writeFileSync(
    join(ws, '.ia', 'bindings.json'),
    JSON.stringify({ format: 1, bindings: { 'work.dispatch': { kit: KIT_ID, capability: 'dispatch-plan' } } }, null, 2) + '\n',
  );
  const uninstalled = spawnSync(
    process.execPath,
    [RESOLVE, '--entry', 'work', '--activity', 'dispatch', '--root', ws, '--json'],
    { cwd: ws, env, encoding: 'utf8', windowsHide: true },
  );
  assert.notEqual(uninstalled.status, 0);
  assert.equal(JSON.parse(uninstalled.stdout).error.code, 'IA-CORE-KIT-NOT-INSTALLED');
});

test('REQ-DISPATCH-05 success: read-only dispatch-verify is strictly separated from write-capable planning and execution profiles', () => {
  const records = parseRecords(KIT);
  const maxTurns = Object.fromEntries(
    ['reader', 'worker', 'checker'].map(name => [
      name,
      Number(/^maxTurns: (\d+)$/m.exec(readFileSync(join(AGENTS, `${name}.md`), 'utf8'))?.[1]),
    ]),
  );

  const cap = name => records.find(r => r.word === 'capability' && r.name === name);
  const prof = name => records.find(r => r.word === 'agent-profile' && r.name === name);
  const mandate = name => records.find(r => r.word === 'mandate' && r.name === name);

  assert.equal(sectionField(cap('dispatch-verify'), 'execution', 'effects'), '[read]');
  assert.equal(sectionField(cap('dispatch-plan'), 'execution', 'effects'), '[read, local-write]');
  assert.equal(sectionField(cap('dispatch-execute'), 'execution', 'effects'), '[read, local-write]');

  const verifierProfile = prof('dispatch-verifier-profile');
  assert.equal(sectionField(verifierProfile, 'execution', 'role'), 'reader');
  assert.ok(Number(sectionField(verifierProfile, 'execution', 'limit-steps')) <= maxTurns.reader);

  const verifierMandate = mandate('dispatch-verifier-mandate');
  assert.equal(sectionField(verifierMandate, 'authority', 'moves'), '[Observation, Verification]');
  assert.equal(sectionField(verifierMandate, 'authority', 'excluded-words'), '[task, plan, decision, spec]');

  for (const name of ['dispatch-planner-profile', 'dispatch-coordinator-profile']) {
    const profile = prof(name);
    assert.equal(sectionField(profile, 'execution', 'role'), 'worker');
    assert.ok(Number(sectionField(profile, 'execution', 'limit-steps')) <= maxTurns.worker);
  }
});

test('REQ-DISPATCH-05 failure: undeclared profile in workspace binding refuses resolution', { skip: SKIP_CLI }, t => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-dispatch-req05-fail-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const ws = join(base, 'ws');
  const env = isolatedEnv(base);

  const init = spawnSync(process.execPath, [CLI, 'init', ws, '--host', 'none', '--apply', '--yes', '--json'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(init.status, 0, init.stdout + init.stderr);
  adopt(ws, findKit('ia-dispatch'), { cli: { argv: [process.execPath, CLI], version: '3.13.0' }, env });
  writeFileSync(
    join(ws, '.ia', 'bindings.json'),
    JSON.stringify(
      {
        format: 1,
        bindings: {
          'work.dispatch-verify': { kit: KIT_ID, capability: 'dispatch-verify', profile: 'undeclared-profile' },
        },
      },
      null,
      2,
    ) + '\n',
  );

  const resolved = spawnSync(
    process.execPath,
    [RESOLVE, '--entry', 'work', '--activity', 'dispatch-verify', '--root', ws, '--json'],
    { cwd: ws, env, encoding: 'utf8', windowsHide: true },
  );
  assert.notEqual(resolved.status, 0, 'undeclared profile must refuse resolution');
  assert.equal(JSON.parse(resolved.stdout).error.code, 'IA-CORE-COMPOSITION-MISSING');
});
