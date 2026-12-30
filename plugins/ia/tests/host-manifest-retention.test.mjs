import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findKit, KitError } from '../scripts/lib/kit.mjs';
import { readPluginManifest } from '../scripts/lib/method-closure.mjs';
import { CARRIER_MANIFESTS, hasCarrierManifest, readCarrierManifest, retainedKit, retainKit } from '../scripts/lib/retained.mjs';

const PLUGIN_SRC = fileURLToPath(new URL('..', import.meta.url));
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function makeCarrier(parent, name, manifestRel, manifestContent = JSON.stringify({ name: 'ia', version: '0.1.0' }, null, 2) + '\n') {
  const carrier = join(parent, name);
  mkdirSync(join(carrier, 'scripts', 'lib'), { recursive: true });
  mkdirSync(join(carrier, 'config'), { recursive: true });
  writeFileSync(join(carrier, 'scripts', 'lib', 'stub.mjs'), 'export const ok = true;\n');
  cpSync(join(PLUGIN_SRC, 'config', 'qualified-process-tools.json'), join(carrier, 'config', 'qualified-process-tools.json'));
  cpSync(join(PLUGIN_SRC, 'config', 'trusted-publishers.json'), join(carrier, 'config', 'trusted-publishers.json'));
  if (manifestRel !== null) {
    const target = join(carrier, manifestRel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, manifestContent);
  }
  return carrier;
}

function assertIntegrityError(fn, pattern, label) {
  assert.throws(
    fn,
    error => {
      assert.ok(error instanceof KitError, `${label}: expected KitError, got ${error?.constructor?.name}: ${error?.message}`);
      assert.equal(error.code, 'IA-CORE-CLOSURE-INTEGRITY', `${label}: expected IA-CORE-CLOSURE-INTEGRITY, got ${error.code}`);
      if (pattern) assert.match(error.message, pattern, `${label}: message mismatch`);
      return true;
    },
    `${label}: expected throw`,
  );
}

test('retained.mjs and method-closure.mjs resolve all four host manifest layouts cleanly and retain exact manifest bytes', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-host-manifests-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const store = join(scratch, 'closures');
  const prevStore = process.env.IA_CORE_CLOSURES_DIR;
  process.env.IA_CORE_CLOSURES_DIR = store;
  t.after(() => {
    if (prevStore === undefined) delete process.env.IA_CORE_CLOSURES_DIR;
    else process.env.IA_CORE_CLOSURES_DIR = prevStore;
  });

  const kit = findKit('ia-repo', join(PLUGIN_SRC, 'config', 'kits'));
  assert.deepEqual([...CARRIER_MANIFESTS], [
    '.claude-plugin/plugin.json',
    'plugin.json',
    '.codex-plugin/plugin.json',
    'gemini-extension.json',
  ]);

  for (const [index, rel] of CARRIER_MANIFESTS.entries()) {
    const body = JSON.stringify({ name: 'ia', version: `1.0.${index}`, hostLayout: rel }, null, 2) + '\n';
    const carrier = makeCarrier(scratch, `carrier-${index}`, rel, body);

    const fromRetained = readCarrierManifest(carrier);
    const fromClosure = readPluginManifest(carrier);
    assert.equal(fromRetained.path, rel);
    assert.equal(fromClosure.path, rel);
    assert.equal(fromRetained.parsed.version, `1.0.${index}`);
    assert.equal(fromClosure.parsed.version, `1.0.${index}`);
    assert.equal(fromRetained.sha256, sha(Buffer.from(body, 'utf8')));

    const retained = retainKit(kit, { pluginDir: carrier });
    assert.ok(retained.retained);
    const reloaded = retainedKit(retained.retained);
    const retainedManifestFile = join(reloaded.pluginDir, rel);
    assert.equal(readFileSync(retainedManifestFile, 'utf8'), body, `${rel} retained bytes must match`);
  }
});

test('root manifest precedes Codex and invalid root never falls through', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-order-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const root = makeCarrier(scratch, 'mixed', '.codex-plugin/plugin.json');
  writeFileSync(join(root, 'plugin.json'), JSON.stringify({ name: 'root', version: '2' }));
  assert.equal(readPluginManifest(root).parsed.name, 'root');
  writeFileSync(join(root, 'plugin.json'), '{');
  assertIntegrityError(() => readCarrierManifest(root), /UTF-8 JSON/, 'invalid root');
});

test('symlinked or non-regular .claude-plugin fails closed instead of falling through to plugin.json', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-host-symlink-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  // 1. Real OS directory junction/symlink at .claude-plugin pointing to an empty directory, beside a valid plugin.json.
  {
    const emptyTarget = join(scratch, 'empty-dir');
    mkdirSync(emptyTarget, { recursive: true });
    const carrier = makeCarrier(scratch, 'junction-claude-dir', 'plugin.json');
    symlinkSync(emptyTarget, join(carrier, '.claude-plugin'), process.platform === 'win32' ? 'junction' : 'dir');

    assertIntegrityError(() => readCarrierManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'retained junction');
    assertIntegrityError(() => readPluginManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'closure junction');
  }

  // 2. Non-regular component: .claude-plugin is a regular file while plugin.json sits beside it.
  {
    const carrier = makeCarrier(scratch, 'file-at-claude-dir', 'plugin.json');
    writeFileSync(join(carrier, '.claude-plugin'), 'not a directory\n');

    assertIntegrityError(() => readCarrierManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'retained file-as-dir');
    assertIntegrityError(() => readPluginManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'closure file-as-dir');
  }

  // 3. Deterministic injected lstatSync test for a dangling symlink at .claude-plugin and a file symlink at plugin.json.
  {
    const carrier = makeCarrier(scratch, 'injected-symlink', 'plugin.json');
    const claudeDir = join(carrier, '.claude-plugin');
    const danglingLstat = p => {
      if (p === claudeDir) return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
      return lstatSync(p);
    };
    assertIntegrityError(
      () => hasCarrierManifest(carrier, '.claude-plugin/plugin.json', danglingLstat),
      /not regular.*\.claude-plugin\/plugin\.json/,
      'dangling .claude-plugin symlink',
    );
    assertIntegrityError(
      () => readCarrierManifest(carrier, { lstatFn: danglingLstat }),
      /not regular.*\.claude-plugin\/plugin\.json/,
      'readCarrierManifest dangling symlink',
    );
    assertIntegrityError(
      () => readPluginManifest(carrier, { lstatFn: danglingLstat }),
      /not regular.*\.claude-plugin\/plugin\.json/,
      'readPluginManifest dangling symlink',
    );
  }

  // 4. Real OS dangling directory symlink and file symlink when host permits symlinks (always runs on Linux/macOS CI).
  {
    const carrier = makeCarrier(scratch, 'real-file-symlink', 'plugin.json');
    mkdirSync(join(carrier, '.claude-plugin'), { recursive: true });
    let created = false;
    try {
      symlinkSync(join(carrier, 'plugin.json'), join(carrier, '.claude-plugin', 'plugin.json'), 'file');
      created = true;
    } catch (error) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
    }
    if (created) {
      assertIntegrityError(() => readCarrierManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'real file symlink retained');
      assertIntegrityError(() => readPluginManifest(carrier), /not regular.*\.claude-plugin\/plugin\.json/, 'real file symlink closure');
    }
  }
});

test('missing, oversized (>256 KiB), invalid UTF-8, and non-object JSON manifests fail closed with typed KitError', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-host-invalid-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  // Missing manifest (never raw ENOENT)
  {
    const carrier = makeCarrier(scratch, 'missing', null);
    assertIntegrityError(() => readCarrierManifest(carrier), /missing: expected one of/, 'missing retained');
    assertIntegrityError(() => readPluginManifest(carrier), /missing: expected one of/, 'missing closure');
  }

  // Oversized (> 256 KiB)
  {
    const oversized = `{"name":"ia","version":"0.1.0","pad":"${'a'.repeat(256 * 1024)}"}`;
    assert.ok(Buffer.byteLength(oversized, 'utf8') > 256 * 1024);
    const carrier = makeCarrier(scratch, 'oversized', 'plugin.json', oversized);
    assertIntegrityError(() => readCarrierManifest(carrier), /too large: plugin\.json/, 'oversized retained');
    assertIntegrityError(() => readPluginManifest(carrier), /too large: plugin\.json/, 'oversized closure');
  }

  // Invalid UTF-8
  {
    const badUtf8 = Buffer.from([0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]);
    const carrier = makeCarrier(scratch, 'bad-utf8', 'plugin.json', badUtf8);
    assertIntegrityError(() => readCarrierManifest(carrier), /not UTF-8 JSON: plugin\.json/, 'bad UTF-8 retained');
    assertIntegrityError(() => readPluginManifest(carrier), /not UTF-8 JSON: plugin\.json/, 'bad UTF-8 closure');
  }

  // Invalid JSON syntax
  {
    const carrier = makeCarrier(scratch, 'bad-json', 'gemini-extension.json', '{"name":');
    assertIntegrityError(() => readCarrierManifest(carrier), /not UTF-8 JSON: gemini-extension\.json/, 'bad JSON retained');
    assertIntegrityError(() => readPluginManifest(carrier), /not UTF-8 JSON: gemini-extension\.json/, 'bad JSON closure');
  }

  // Valid JSON that is not an object
  for (const [label, text] of [
    ['array', '["ia"]'],
    ['null', 'null'],
    ['string', '"ia"'],
    ['number', '42'],
    ['boolean', 'true'],
  ]) {
    const carrier = makeCarrier(scratch, `non-object-${label}`, '.codex-plugin/plugin.json', text);
    assertIntegrityError(() => readCarrierManifest(carrier), /must be a JSON object/, `non-object ${label} retained`);
    assertIntegrityError(() => readPluginManifest(carrier), /must be a JSON object/, `non-object ${label} closure`);
  }

  // Missing required string name/version fields
  {
    const carrier = makeCarrier(scratch, 'empty-obj', 'plugin.json', '{}\n');
    assertIntegrityError(() => readCarrierManifest(carrier), /non-empty string name and version/, 'empty object retained');
    assertIntegrityError(() => readPluginManifest(carrier), /non-empty string name and version/, 'empty object closure');
  }
});

test('UTF-8 BOM manifest is parsed cleanly while retaining exact original BOM bytes untouched', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-host-bom-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const store = join(scratch, 'closures');
  const prevStore = process.env.IA_CORE_CLOSURES_DIR;
  process.env.IA_CORE_CLOSURES_DIR = store;
  t.after(() => {
    if (prevStore === undefined) delete process.env.IA_CORE_CLOSURES_DIR;
    else process.env.IA_CORE_CLOSURES_DIR = prevStore;
  });

  const payload = Buffer.concat([BOM, Buffer.from('{"name":"ia","version":"2.3.4"}\n', 'utf8')]);
  const carrier = makeCarrier(scratch, 'bom-carrier', 'plugin.json', payload);

  const fromRetained = readCarrierManifest(carrier);
  const fromClosure = readPluginManifest(carrier);
  assert.equal(fromRetained.path, 'plugin.json');
  assert.equal(fromClosure.path, 'plugin.json');
  assert.equal(fromRetained.parsed.name, 'ia');
  assert.equal(fromRetained.parsed.version, '2.3.4');
  assert.equal(fromClosure.parsed.version, '2.3.4');
  assert.ok(fromRetained.data.equals(payload), 'in-memory manifest bytes must preserve BOM');
  assert.equal(fromRetained.sha256, sha(payload));

  const kit = findKit('ia-repo', join(PLUGIN_SRC, 'config', 'kits'));
  const retained = retainKit(kit, { pluginDir: carrier });
  const reloaded = retainedKit(retained.retained);
  const savedBytes = readFileSync(join(reloaded.pluginDir, 'plugin.json'));
  assert.ok(savedBytes.equals(payload), 'retained payload on disk must preserve exact BOM bytes');
});

test('post-read manifest removal or ENOTDIR throws IA-CORE-CLOSURE-INTEGRITY instead of raw ENOENT', t => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ia-host-postread-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  const carrier = makeCarrier(scratch, 'vanishing-carrier', 'plugin.json');
  const target = join(carrier, 'plugin.json');

  for (const code of ['ENOENT', 'ENOTDIR']) {
    for (const [label, reader] of [
      ['readCarrierManifest', readCarrierManifest],
      ['readPluginManifest', readPluginManifest],
    ]) {
      let seen = 0;
      const racingLstat = (p, opts) => {
        if (p === target) {
          seen += 1;
          // Call 1: hasCarrierManifest; Call 2: readRegular pre-open; Call 3: readRegular post-read.
          if (seen === 3) throw Object.assign(new Error(`simulated ${code}`), { code });
        }
        return lstatSync(p, opts);
      };
      assertIntegrityError(
        () => reader(carrier, { lstatFn: racingLstat }),
        /core support input changed while it was read: plugin\.json/,
        `${label} post-read ${code}`,
      );
      assert.equal(seen, 3, `${label} must reach post-read lstat check`);
    }
  }
});
