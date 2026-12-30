// Tests for tools/office-catalog.mjs and kits/office-catalog.json (decision
// public-office-catalog-spine, schema ia.marketplace-catalog/1).
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildOfficeCatalog,
  CATALOG_SCHEMA_VERSION,
  CATALOG_TARGETS,
  catalogText,
  officeCatalogMain,
  SPINE_STAGES,
  validateOfficeCatalog,
} from '../tools/office-catalog.mjs';
import { main as kitMain } from '../tools/kit.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function copySources(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'office-catalog-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const rel of [
    'kits',
    'sources.lock.json',
    'packages/public-kits/package.json',
    'plugins/ia/config/office-catalog.json',
  ]) {
    cpSync(join(ROOT, rel), join(dir, rel), { recursive: true });
  }
  return dir;
}

const run = (root, ...argv) => {
  let out = '';
  let err = '';
  const status = officeCatalogMain(argv, root, t => { out += t; }, t => { err += t; });
  return { status, out, err };
};

test('checked-in office-catalog.json files match sources byte-for-byte and obey ia.marketplace-catalog/1', () => {
  const checked = run(ROOT, '--check');
  assert.equal(checked.status, 0, checked.err);
  assert.match(checked.out, /ia\.marketplace-catalog\/1/);

  const viaKit = (() => {
    let out = '';
    let err = '';
    const status = kitMain(['office-catalog', '--check'], ROOT, t => { out += t; }, t => { err += t; });
    return { status, out, err };
  })();
  assert.equal(viaKit.status, 0, viaKit.err);

  const catalog = buildOfficeCatalog(ROOT);
  validateOfficeCatalog(catalog);
  assert.equal(catalog.schemaVersion, CATALOG_SCHEMA_VERSION);
  assert.equal(catalog.accountRequired, false);
  assert.deepEqual(catalog.spineStages, [...SPINE_STAGES]);

  const index = JSON.parse(readFileSync(join(ROOT, 'kits', 'index.json'), 'utf8'));
  assert.equal(catalog.kits.length, index.kits.length);
  assert.deepEqual(catalog.kits.map(k => k.id), index.kits.map(k => k.id).sort());

  // Every canonical spine stage is equipped by at least one public kit.
  const coveredStages = new Set(catalog.kits.map(k => k.spineStage));
  assert.deepEqual([...coveredStages].sort(), [...SPINE_STAGES].sort());

  for (const kit of catalog.kits) {
    assert.equal(kit.license, 'Apache-2.0');
    assert.equal(kit.accountRequired, false);
    assert.ok(kit.capabilities.length > 0, `${kit.id} has capabilities`);
    assert.match(kit.installCommand, /^npx -y -p @inventarch\/cli@\d+\.\d+\.\d+ -- ia install --package @inventarch\/public-kits@\d+\.\d+\.\d+ --apply --yes$/);
    assert.doesNotMatch(kit.installCommand, /[A-Za-z]:[\\/]|\/Users\/|\/home\//);
  }

  for (const rel of CATALOG_TARGETS) {
    assert.equal(readFileSync(join(ROOT, rel), 'utf8'), catalogText(catalog), `${rel} matches generated text`);
  }
});

test('office-catalog --check detects drift and --write restores reproducibility', t => {
  const root = copySources(t);
  assert.equal(run(root, '--check').status, 0);

  const target = join(root, 'kits', 'office-catalog.json');
  writeFileSync(target, '{"drifted": true}\n', 'utf8');
  const drifted = run(root, '--check');
  assert.equal(drifted.status, 1);
  assert.match(drifted.err, /kits\/office-catalog\.json/);

  const rewritten = run(root, '--write');
  assert.equal(rewritten.status, 0, rewritten.err);
  assert.equal(run(root, '--check').status, 0);

  // Drift in plugin copy alone is also caught.
  writeFileSync(join(root, 'plugins/ia/config/office-catalog.json'), '{"drifted": true}\n', 'utf8');
  const pluginDrift = run(root, '--check');
  assert.equal(pluginDrift.status, 1);
  assert.match(pluginDrift.err, /plugins\/ia\/config\/office-catalog\.json/);
});

test('office-catalog fails closed when kits/index.json adds an unmapped kit or license is not Apache-2.0', t => {
  const root = copySources(t);
  const indexPath = join(root, 'kits', 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  index.kits.push({
    id: 'inventarch/ia-unmapped-kit',
    folder: 'kits/ia-unmapped',
    releases: 'kits/ia-unmapped/releases.json',
    latest: { version: '0.1.0' },
    versions: ['0.1.0'],
    offers: [],
  });
  writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8');
  const unmapped = run(root, '--check');
  assert.equal(unmapped.status, 1);
  assert.match(unmapped.err, /missing spine metadata/);

  const root2 = copySources(t);
  const releasePath = join(root2, 'kits', 'ia-approval', '.ia', 'release.json');
  const release = JSON.parse(readFileSync(releasePath, 'utf8'));
  release.license = 'Proprietary';
  writeFileSync(releasePath, JSON.stringify(release, null, 2) + '\n', 'utf8');
  const badLicense = run(root2, '--check');
  assert.equal(badLicense.status, 1);
  assert.match(badLicense.err, /license must be Apache-2\.0/);
});

test('validateOfficeCatalog refuses invalid schemaVersion, unknown spineStage, accountRequired true, or machine paths', () => {
  const valid = buildOfficeCatalog(ROOT);
  assert.throws(() => validateOfficeCatalog({ ...valid, schemaVersion: 'ia.marketplace-catalog/99' }), /schemaVersion/);
  assert.throws(() => validateOfficeCatalog({ ...valid, accountRequired: true }), /accountRequired/);
  assert.throws(
    () => validateOfficeCatalog({ ...valid, kits: [{ ...valid.kits[0], spineStage: 'basement' }] }),
    /spineStage/,
  );
  assert.throws(
    () => validateOfficeCatalog({ ...valid, kits: [{ ...valid.kits[0], accountRequired: true }] }),
    /accountRequired/,
  );
  assert.throws(
    () => validateOfficeCatalog({ ...valid, kits: [{ ...valid.kits[0], installCommand: 'node /opt/custom/kit.mjs' }] }),
    /machine path/,
  );
  assert.throws(
    () => validateOfficeCatalog({ ...valid, kits: [{ ...valid.kits[0], installCommand: 'node D:/local/kit.mjs' }] }),
    /machine path/,
  );
});

test('bad usage exits 2', t => {
  const root = copySources(t);
  assert.equal(run(root).status, 2);
  assert.equal(run(root, '--check', '--write').status, 2);
  assert.equal(run(root, '--bogus').status, 2);
});
