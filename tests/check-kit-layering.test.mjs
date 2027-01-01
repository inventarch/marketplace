import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  APPROVED_PUBLIC_BASES,
  checkKitLayering,
  LEGACY_CHECK_COMMAND_EXEMPTIONS,
  LEGACY_EVALUATOR_EXEMPTIONS,
  main,
  resolvePinnedCli,
  scanCodeAssets,
  scanSymlinkAssets,
} from '../tools/check-kit-layering.mjs';
import { adopt, findKit } from '../plugins/ia/scripts/lib/kit.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CLI = join(ROOT, 'node_modules', '@inventarch', 'cli', 'dist', 'main.js');
const SKIP_CLI = !existsSync(CLI) && 'run npm ci at the repository root';

function makeMinimalKit(parentDir, folder, {
  id,
  version = '0.1.0',
  license = 'UNLICENSED',
  extraDeps = [],
  offers = true,
  extraScript = null,
} = {}) {
  const dir = join(parentDir, folder);
  const sysName = folder;
  mkdirSync(join(dir, '.ia', 'src', 'systems', sysName, 'records'), { recursive: true });
  writeFileSync(
    join(dir, '.ia', 'release.json'),
    JSON.stringify(
      {
        formatVersion: 1,
        id,
        version,
        distribution: `workspace-system/definition/distribution/${sysName}-distribution`,
        engine: '^0.1.1',
        language: ['1.0'],
        dependencies: [
          {
            id: 'inventarch/language',
            range: '^3.0.0',
            systems: ['agent-composition-system', 'agent-system', 'governance-system', 'workspace-system'],
          },
          ...extraDeps,
        ],
        assets: offers ? [{ path: 'bindings.json', role: 'asset' }] : [],
        license,
        description: `Fixture kit ${id}.`,
      },
      null,
      2,
    ) + '\n',
  );
  writeFileSync(
    join(dir, '.ia', 'src', 'workspace.ia'),
    `#! ia 1.0

@workspace ${sysName}-kit
  meaning
    says "Fixture seat workspace."
    answers "Which seat?"
  composition
    systems [@system agent-composition-system, @system agent-system, @system governance-system, @system workspace-system, @system ${sysName}]
    sources [".ia/src @authored"]
    steward @agent ${sysName}-kit

@agent ${sysName}-kit
  meaning
    says "Fixture participant."
    answers "Who?"
  governance
    applies []

@mandate ${sysName}-kit-mandate
  meaning
    says "Fixture mandate."
    answers "What moves?"
  governance
    requires "No host authority."
  authority
    participant @agent ${sysName}-kit
    moves [Observation, Verification, Synthesis]
    scope [@workspace ${sysName}-kit]
`,
  );
  writeFileSync(
    join(dir, '.ia', 'src', 'systems', sysName, 'system.ia'),
    `#! ia 1.0

@system ${sysName}
  provider "local"
  version "0.1.0"
  describes "Fixture system."
  steward @agent ${sysName}-steward
  requires
    - agent-composition-system
    - agent-system
    - governance-system
    - workspace-system

@agent ${sysName}-steward
  meaning
    says "Fixture steward."
    answers "Who?"
  governance
    applies [capability, playbook, distribution]
`,
  );
  writeFileSync(
    join(dir, '.ia', 'src', 'systems', sysName, 'records', 'distribution.ia'),
    `#! ia 1.0

@distribution ${sysName}-distribution
  meaning
    says "Fixture distribution."
    answers "What ships?"
  distribution
    records [@system ${sysName}]
`,
  );
  if (offers) {
    writeFileSync(
      join(dir, '.ia', 'src', 'systems', sysName, 'records', 'procedure.ia'),
      `#! ia 1.0

@capability ${sysName}-run
  meaning
    says "Fixture capability."
    answers "What procedure?"
  composition
    playbooks [@playbook ${sysName}-run]
  execution
    effects [read]

@playbook ${sysName}-run
  meaning
    says "Fixture playbook."
    answers "How?"
  subject
    subject-word workspace
  cognition
    orient
      primary Attention
      Attention means "Orient."
      Inference means "Infer."
      Decision means "Decide."
      Learning means "Learn."
    plan
      primary Inference
      Attention means "Orient."
      Inference means "Infer."
      Decision means "Decide."
      Learning means "Learn."
    act
      primary Decision
      Attention means "Orient."
      Inference means "Infer."
      Decision means "Decide."
      Learning means "Learn."
    learn
      primary Learning
      Attention means "Orient."
      Inference means "Infer."
      Decision means "Decide."
      Learning means "Learn."
`,
    );
    writeFileSync(
      join(dir, 'bindings.json'),
      JSON.stringify({ format: 1, recommend: { [`work.${sysName}`]: { capability: `${sysName}-run` } } }, null, 2) + '\n',
    );
  }
  writeFileSync(join(dir, 'README.md'), `# ${id}\n`);
  if (extraScript) {
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, extraScript), 'export const noop = () => true;\n');
  }
  return dir;
}

test('allowlist names exactly the 11 approved public bases (10 current + ia-system-kit)', () => {
  assert.deepEqual([...APPROVED_PUBLIC_BASES].sort(), [
    'inventarch/ia-approval-kit',
    'inventarch/ia-authoring-kit',
    'inventarch/ia-design-base-kit',
    'inventarch/ia-dispatch-kit',
    'inventarch/ia-kb-kit',
    'inventarch/ia-method-kit',
    'inventarch/ia-product-base-kit',
    'inventarch/ia-repo-kit',
    'inventarch/ia-repo-law-kit',
    'inventarch/ia-slack-base-kit',
    'inventarch/ia-system-kit',
  ]);
  assert.equal(APPROVED_PUBLIC_BASES.includes('inventarch/ia-grill-kit'), false);
  assert.equal(APPROVED_PUBLIC_BASES.includes('inventarch/ia-assistant-kit'), false);
});

test('marketplace kits pass blocking 0.x layering, offers (incl. ia-repo and ia-design-base), and runsCode inventory', { skip: SKIP_CLI }, () => {
  const cli = resolvePinnedCli(ROOT);
  assert.equal(cli.version, '3.13.0');
  let stdout = '';
  let stderr = '';
  const code = main([], ROOT, s => { stdout += s; }, s => { stderr += s; });
  assert.equal(code, 0, stderr + stdout);
  const report = JSON.parse(stdout);
  assert.equal(report.status, 'passed');
  assert.equal(report.kits.length, 10);
  const repoKit = report.kits.find(k => k.id === 'inventarch/ia-repo-kit');
  assert.ok(repoKit && repoKit.offers > 0, 'ia-repo must offer at least one runnable key');
  const designBaseKit = report.kits.find(k => k.id === 'inventarch/ia-design-base-kit');
  assert.ok(designBaseKit && designBaseKit.offers >= 2, 'ia-design-base must offer its runnable plain procedures');
  const dispatchKit = report.kits.find(k => k.id === 'inventarch/ia-dispatch-kit');
  assert.ok(dispatchKit && dispatchKit.offers === 3, 'ia-dispatch must offer three runnable keys');
  assert.equal(dispatchKit.runsCode, false, 'ia-dispatch must be pure .ia (runsCode: false)');
});

test('0.x private kit depending on an Apache-2.0 non-base optional kit (ia-grill) is BLOCKED', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-apache-nonbase-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const optionalApache = makeMinimalKit(scratch, 'ia-grill', {
    id: 'inventarch/ia-grill-kit',
    version: '0.1.0',
    license: 'Apache-2.0',
    offers: true,
  });
  const hostedConsumer = makeMinimalKit(scratch, 'ia-hosted-consumer', {
    id: 'inventarch/ia-hosted-consumer-kit',
    version: '0.1.0',
    license: 'UNLICENSED',
    extraDeps: [{ id: 'inventarch/ia-grill-kit', range: '^0.1.0', systems: ['ia-grill'] }],
    offers: true,
  });

  // Prove that raw `ia kit check` alone marks this ok:true (the license-only loophole).
  const raw = spawnSync(process.execPath, [CLI, 'kit', 'check', '--json', optionalApache, hostedConsumer], {
    encoding: 'utf8',
    env: { ...process.env, IA_NO_HANDOFF: '1' },
    windowsHide: true,
  });
  const rawJson = JSON.parse(raw.stdout);
  const rawConsumer = (Array.isArray(rawJson) ? rawJson : rawJson.kits).find(k => k.id === 'inventarch/ia-hosted-consumer-kit');
  assert.equal(rawConsumer.ok, true, 'raw ia kit check 3.13.0 exhibits the 0.x/Apache loophole');

  // Prove our blocking repo CI checker REFUSES it!
  const report = checkKitLayering({ targets: [optionalApache, hostedConsumer], cliEntry: CLI, cliVersion: '3.13.0' });
  assert.equal(report.status, 'refused');
  assert.ok(
    report.findings.some(f => f.kit === 'inventarch/ia-hosted-consumer-kit' && f.code === 'LAYERING_FORBIDDEN_DEPENDENCY'),
    `expected LAYERING_FORBIDDEN_DEPENDENCY, got ${JSON.stringify(report.findings)}`,
  );
});

test('0.x private kit depending on another private kit and 0.x base depending on another base are both BLOCKED', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-forbidden-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const privBase = makeMinimalKit(scratch, 'ia-monorepo', {
    id: 'inventarch/ia-monorepo-kit',
    version: '0.2.0',
    license: 'UNLICENSED',
    offers: true,
  });
  const privConsumer = makeMinimalKit(scratch, 'ia-arch-bad', {
    id: 'inventarch/ia-arch-bad-kit',
    version: '0.9.0',
    license: 'UNLICENSED',
    extraDeps: [{ id: 'inventarch/ia-monorepo-kit', range: '^0.2.0', systems: ['ia-monorepo'] }],
    offers: true,
  });
  const badPublicBase = makeMinimalKit(scratch, 'ia-dispatch', {
    id: 'inventarch/ia-dispatch-kit',
    version: '0.5.0',
    license: 'Apache-2.0',
    extraDeps: [{ id: 'inventarch/ia-method-kit', range: '^0.10.0', systems: ['ia-method'] }],
    offers: true,
  });

  const report = checkKitLayering({ targets: [privBase, privConsumer, badPublicBase], cliEntry: CLI, cliVersion: '3.13.0' });
  assert.equal(report.status, 'refused');
  assert.ok(report.findings.some(f => f.kit === 'inventarch/ia-arch-bad-kit' && f.code === 'LAYERING_FORBIDDEN_DEPENDENCY'));
  assert.ok(report.findings.some(f => f.kit === 'inventarch/ia-dispatch-kit' && f.code === 'LAYERING_BASE_DEPENDENCY'));
});

test('empty offers on non-exempt kit and unexempted executable scripts are BLOCKED (prospective runsCode: false)', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-code-offers-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const noOffers = makeMinimalKit(scratch, 'ia-dispatch', {
    id: 'inventarch/ia-dispatch-kit',
    version: '0.5.0',
    license: 'Apache-2.0',
    offers: false,
  });
  const withCode = makeMinimalKit(scratch, 'ia-new-hosted', {
    id: 'inventarch/ia-new-hosted-kit',
    version: '0.1.0',
    license: 'UNLICENSED',
    offers: true,
    extraScript: 'scripts/evil.mjs',
  });
  assert.deepEqual(scanCodeAssets(withCode), ['scripts/evil.mjs']);

  const report = checkKitLayering({ targets: [noOffers, withCode], cliEntry: CLI, cliVersion: '3.13.0' });
  assert.equal(report.status, 'refused');
  assert.ok(report.findings.some(f => f.kit === 'inventarch/ia-dispatch-kit' && f.code === 'OFFERS_REQUIRED'));
  assert.ok(report.findings.some(f => f.kit === 'inventarch/ia-new-hosted-kit' && f.code === 'RUNS_CODE_UNEXEMPTED'));
});

test('removing a legacy exempted script triggers RUNS_CODE_STALE_EXEMPTION until inventory is updated', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-stale-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const copy = join(scratch, 'ia-repo');
  cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
  rmSync(join(copy, 'scripts', 'layer-checker.mjs'));
  assert.ok(LEGACY_EVALUATOR_EXEMPTIONS['inventarch/ia-repo-kit'].includes('scripts/layer-checker.mjs'));
  const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
  assert.equal(report.status, 'refused');
  assert.ok(report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'RUNS_CODE_STALE_EXEMPTION'));
});

test('declared release assets under tests/ or build/, extensionless shebang scripts, and inline checks.json commands are BLOCKED', { skip: SKIP_CLI }, t => {
  // 1 & 2: tests/run.mjs and build/run.mjs declared as assets in .ia/release.json on a copy of ia-repo.
  for (const relPath of ['tests/run.mjs', 'build/run.mjs']) {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-declared-asset-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    const full = join(copy, relPath);
    mkdirSync(join(copy, relPath.split('/')[0]), { recursive: true });
    writeFileSync(full, 'console.log("shipped");\n');
    const relJsonPath = join(copy, '.ia', 'release.json');
    const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
    relJson.assets.push({ path: relPath, role: 'asset' });
    writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused', `${relPath} must be refused`);
    assert.ok(
      report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'RUNS_CODE_UNEXEMPTED' && f.message.includes(relPath)),
      `expected RUNS_CODE_UNEXEMPTED for ${relPath}, got ${JSON.stringify(report.findings)}`,
    );
  }

  // 3: extensionless scripts/run with a Node shebang.
  {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-shebang-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    writeFileSync(join(copy, 'scripts', 'run'), '#!/usr/bin/env node\nconsole.log("hi");\n');
    const relJsonPath = join(copy, '.ia', 'release.json');
    const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
    relJson.assets.push({ path: 'scripts/run', role: 'asset' });
    writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused', 'extensionless shebang script must be refused');
    assert.ok(
      report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'RUNS_CODE_UNEXEMPTED' && f.message.includes('scripts/run')),
      `expected RUNS_CODE_UNEXEMPTED for scripts/run, got ${JSON.stringify(report.findings)}`,
    );
  }

  // 4: checks.json entry with inline Node code (`${NODE} -e ...`).
  {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-inline-check-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    const checksPath = join(copy, 'checks.json');
    const checks = JSON.parse(readFileSync(checksPath, 'utf8'));
    checks.checks['inline-eval'] = { argv: ['${NODE}', '-e', 'process.exit(0)'], cwd: 'workspace' };
    writeFileSync(checksPath, JSON.stringify(checks, null, 2) + '\n');

    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused', 'inline Node checks.json entry must be refused');
    assert.ok(
      report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'RUNS_CODE_UNEXEMPTED_CHECK' && f.message.includes('inline-eval')),
      `expected RUNS_CODE_UNEXEMPTED_CHECK for inline-eval, got ${JSON.stringify(report.findings)}`,
    );
  }
});

test('shebang-less .mts, .cts, and .rb declared assets are BLOCKED', { skip: SKIP_CLI }, t => {
  for (const relPath of ['scripts/run.mts', 'scripts/run.cts', 'scripts/run.rb']) {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-ext-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    writeFileSync(join(copy, relPath), 'export const x = 1;\n');
    const relJsonPath = join(copy, '.ia', 'release.json');
    const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
    relJson.assets.push({ path: relPath, role: 'asset' });
    writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused', `${relPath} must be refused`);
    assert.ok(
      report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'RUNS_CODE_UNEXEMPTED' && f.message.includes(relPath)),
      `expected RUNS_CODE_UNEXEMPTED for ${relPath}, got ${JSON.stringify(report.findings)}`,
    );
  }
});

test('exempted checks.json commands pin exact argv arrays and reject mutations or extra args', { skip: SKIP_CLI }, t => {
  assert.deepEqual(LEGACY_CHECK_COMMAND_EXEMPTIONS['inventarch/ia-authoring-kit']['catalogue-validate'], ['python', 'tools/validate.py']);

  for (const mutatedArgv of [
    ['${NODE}', '-e', 'console.log(1)'],
    ['python', 'tools/validate.py', '--extra'],
    ['python', '-c', 'print(1)'],
  ]) {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-argv-pin-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-authoring');
    cpSync(join(ROOT, 'kits', 'ia-authoring'), copy, { recursive: true });
    const checksPath = join(copy, 'checks.json');
    const checks = JSON.parse(readFileSync(checksPath, 'utf8'));
    checks.checks['catalogue-validate'].argv = mutatedArgv;
    writeFileSync(checksPath, JSON.stringify(checks, null, 2) + '\n');

    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused', `mutated catalogue-validate argv ${JSON.stringify(mutatedArgv)} must be refused`);
    assert.ok(
      report.findings.some(
        f => f.kit === 'inventarch/ia-authoring-kit' && f.code === 'RUNS_CODE_UNEXEMPTED_CHECK' && f.message.includes('catalogue-validate'),
      ),
      `expected RUNS_CODE_UNEXEMPTED_CHECK for catalogue-validate, got ${JSON.stringify(report.findings)}`,
    );
  }
});

test('symlinked declared assets (in-kit, out-of-kit, and directory links) are explicitly BLOCKED', { skip: SKIP_CLI }, t => {
  // 1. Deterministic file-symlink check via injected lstatSync (covers unprivileged Windows too) for both in-kit and out-of-kit targets.
  {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-sym-injected-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    mkdirSync(join(copy, 'tests'), { recursive: true });
    writeFileSync(join(copy, 'tests', 'run.mjs'), 'console.log("via symlink");\n');
    const relJsonPath = join(copy, '.ia', 'release.json');
    const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
    relJson.assets.push({ path: 'tests/run.mjs', role: 'asset' });
    writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

    const targetPath = realpathSync.native(join(copy, 'tests', 'run.mjs'));
    const fakeLstat = p => {
      const stat = lstatSync(p);
      if (realpathSync.native(p) === targetPath) {
        return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
      }
      return stat;
    };

    assert.deepEqual(scanSymlinkAssets(copy, relJson, { lstatSync: fakeLstat }), ['tests/run.mjs']);
    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0', fsOps: { lstatSync: fakeLstat } });
    assert.equal(report.status, 'refused');
    assert.ok(
      report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'DECLARED_ASSET_SYMLINK' && f.message.includes('tests/run.mjs')),
      `expected DECLARED_ASSET_SYMLINK for tests/run.mjs, got ${JSON.stringify(report.findings)}`,
    );
  }

  // 2. Real OS directory symlink / Windows junction pointing outside the kit (runs without elevation on Windows AND POSIX).
  {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-sym-dir-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const outside = join(scratch, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'payload.txt'), 'console.log("outside");\n');

    const copy = join(scratch, 'ia-repo');
    cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
    mkdirSync(join(copy, 'tests'), { recursive: true });
    symlinkSync(outside, join(copy, 'tests', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const relJsonPath = join(copy, '.ia', 'release.json');
    const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
    relJson.assets.push({ path: 'tests/linked/payload.txt', role: 'asset' });
    writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

    assert.deepEqual(scanSymlinkAssets(copy), ['tests/linked/payload.txt']);
    const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
    assert.equal(report.status, 'refused');
    assert.ok(
      report.findings.some(
        f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'DECLARED_ASSET_SYMLINK' && f.message.includes('tests/linked/payload.txt'),
      ),
      `expected DECLARED_ASSET_SYMLINK for tests/linked/payload.txt, got ${JSON.stringify(report.findings)}`,
    );
  }

  // 3. Real OS file symlinks (both in-kit and out-of-kit targets) when file symlinks are permitted on this host (always runs on Linux/macOS CI).
  {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-layer-sym-file-')));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const outsideFile = join(scratch, 'outside-code.txt');
    writeFileSync(outsideFile, 'console.log("outside");\n');

    for (const [label, makeTarget] of [
      ['in-kit', copy => {
        const inside = join(copy, 'assets', 'plain.txt');
        mkdirSync(join(copy, 'assets'), { recursive: true });
        writeFileSync(inside, 'console.log("inside");\n');
        return inside;
      }],
      ['out-of-kit', () => outsideFile],
    ]) {
      const caseDir = join(scratch, label);
      mkdirSync(caseDir, { recursive: true });
      const copy = join(caseDir, 'ia-repo');
      cpSync(join(ROOT, 'kits', 'ia-repo'), copy, { recursive: true });
      const targetFile = makeTarget(copy);
      mkdirSync(join(copy, 'tests'), { recursive: true });
      try {
        symlinkSync(targetFile, join(copy, 'tests', 'run.mjs'), 'file');
      } catch (error) {
        if (error?.code === 'EPERM' || error?.code === 'EACCES') break;
        throw error;
      }
      const relJsonPath = join(copy, '.ia', 'release.json');
      const relJson = JSON.parse(readFileSync(relJsonPath, 'utf8'));
      relJson.assets.push({ path: 'tests/run.mjs', role: 'asset' });
      writeFileSync(relJsonPath, JSON.stringify(relJson, null, 2) + '\n');

      const report = checkKitLayering({ targets: [copy], cliEntry: CLI, cliVersion: '3.13.0' });
      assert.equal(report.status, 'refused', `${label} file symlink must be refused`);
      assert.ok(
        report.findings.some(f => f.kit === 'inventarch/ia-repo-kit' && f.code === 'DECLARED_ASSET_SYMLINK' && f.message.includes('tests/run.mjs')),
        `expected DECLARED_ASSET_SYMLINK for ${label} tests/run.mjs, got ${JSON.stringify(report.findings)}`,
      );
    }
  }
});

test('current ia-method, ia-repo, ia-design-base and ia-dispatch restore and admit on BOTH inventarch/language 3.2.0 and 3.4.0 consumers', { skip: SKIP_CLI }, t => {
  const bases = JSON.parse(readFileSync(join(ROOT, 'node_modules', '@inventarch', 'cli', 'assets', 'bases.json'), 'utf8'));
  const lang320 = bases.find(b => b.id === 'inventarch/language' && b.version === '3.2.0');
  const lang340 = bases.find(b => b.id === 'inventarch/language' && b.version === '3.4.0');
  assert.ok(lang320 && lang340, 'CLI 3.13.0 carries both 3.2.0 and 3.4.0 bases');

  for (const base of [lang320, lang340]) {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), `ia-lang-${base.version}-`)));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const ws = join(scratch, 'ws');
    const home = join(scratch, 'home');
    mkdirSync(home, { recursive: true });
    const env = { ...process.env, IA_HOME: home, IA_CLI_PATH: CLI, IA_NO_HANDOFF: '1' };

    const init = spawnSync(process.execPath, [CLI, 'init', ws, '--host', 'none', '--apply', '--yes', '--json'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(init.status, 0, init.stdout + init.stderr);

    // Pin the consumer workspace explicitly to this language base version (3.2.0 or 3.4.0).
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

    const cliObj = { argv: [process.execPath, CLI], version: '3.13.0' };
    adopt(ws, findKit('ia-method'), { cli: cliObj, env });
    adopt(ws, findKit('ia-repo'), { cli: cliObj, env });
    adopt(ws, findKit('ia-design-base'), { cli: cliObj, env });
    adopt(ws, findKit('ia-dispatch'), { cli: cliObj, env });

    const wsFile = join(ws, '.ia', 'src', 'workspace.ia');
    writeFileSync(wsFile, readFileSync(wsFile, 'utf8').replace(/systems \[([^\]]+)\]/, 'systems [$1, @system ia-method, @system repo-system, @system design-base-system, @system ia-dispatch]'));

    const validated = spawnSync(process.execPath, [CLI, 'validate', '--root', ws, '--json'], { env, encoding: 'utf8', windowsHide: true });
    assert.equal(validated.status, 0, `${base.version} validate: ${validated.stdout}${validated.stderr}`);
    const verdict = JSON.parse(validated.stdout);
    assert.equal(verdict.status, 'admitted', `${base.version} must admit`);
    assert.equal(verdict.counts.errors, 0, `${base.version} errors`);

    const finalLock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const langRow = finalLock.packages.find(p => p.id === 'inventarch/language');
    assert.equal(langRow.version, base.version, `consumer keeps language ${base.version}`);
  }
});

test('public kit ownership is global even for unselected kits', { skip: SKIP_CLI }, t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-owners-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  for (const name of ['ia-kb', 'ia-method'])
    cpSync(join(ROOT, 'kits', name), join(scratch, name), { recursive: true });
  const path = join(scratch, 'ia-method', 'bindings.json');
  const data = JSON.parse(readFileSync(path));
  data.recommend['knowledge.place'] = data.recommend['knowledge.vocabulary'];
  writeFileSync(path, JSON.stringify(data));
  const result = join(scratch, 'ia-method', '.ia/src/systems/ia-method/records/result.ia');
  const original = readFileSync(result, 'utf8');
  for (const empty of ['[]', '[""]', '[" ", ""]']) {
    writeFileSync(result, original.replace(/^    lines .+$/m, '    lines ' + empty));
    assert.ok(checkKitLayering({ targets: [scratch], cliEntry: CLI }).findings.some(f => f.code === 'RESULT_TEMPLATE_MISSING'));
  }
  rmSync(result);
  const report = checkKitLayering({ targets: [scratch], cliEntry: CLI });
  assert.equal(report.status, 'refused');
  assert.ok(report.findings.some(f => f.code === 'DUPLICATE_PUBLIC_KEY' && f.message.includes('knowledge.place')));
  assert.ok(report.findings.some(f => f.code === 'RESULT_TEMPLATE_MISSING'));
});
