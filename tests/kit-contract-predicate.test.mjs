import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const moduleUrl = new URL('../tools/kit-contract/predicate.mjs', import.meta.url);
function pinnedText(path, pin) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(text).digest('hex'), pin, path);
  return text;
}
const fixtures = JSON.parse(pinnedText('./fixtures/kit-contract/predicates-v1.json',
  '3c43b0430a6276eb0f18fd8bf53edd8ee783352dca2ac031d39935fea6b355c3'));
const expectations = JSON.parse(pinnedText('../docs/kit-contract/expectations.json',
  '99a2bbc49c2575b42ef2d4522d572955af3e1332db54fc87861dbc7e6f726c1e'));

test('the pinned fixture IDs cover all 32 frozen predicate cases exactly once', () => {
  pinnedText('../docs/kit-contract/context.md', 'c6278e3d61f2773759b176e562b01eee4565ff67098d0ef30c453180f98a6d1d');
  assert.equal(fixtures.format, 'kit-predicate-fixtures/v1');
  assert.equal(fixtures.mediaType, 'application/json');
  const ids = fixtures.cases.map(row => row.id);
  const required = expectations.contracts.flatMap(c => c.requirements).find(r => r.id === 'REQ-KACI-01');
  assert.equal(new Set(ids).size, 32);
  assert.deepEqual(ids.toSorted(), required.cases.map(row => row.id).toSorted());
});

for (const { id, rule, observations, expected } of fixtures.cases) {
  test(id, async () => {
    const { evaluatePredicate } = await import(moduleUrl);
    assert.deepEqual(evaluatePredicate(JSON.stringify(rule), JSON.stringify(observations)), expected);
  });
}

function positive(predicate) {
  return structuredClone(fixtures.cases.find(row => row.id === 'kaci-01-' + predicate + '-success'));
}
async function control(predicate, change, expected) {
  const { evaluatePredicate } = await import(moduleUrl);
  const row = positive(predicate);
  const evaluate = () => evaluatePredicate(JSON.stringify(row.rule), JSON.stringify(row.observations));
  assert.deepEqual(evaluate(), { standing: 'satisfied' });
  change(row.rule, row.observations.scopes.example, row.observations);
  assert.deepEqual(evaluate(), expected);
}
const satisfied = { standing: 'satisfied' };
const violated = { standing: 'violated' };
const unresolved = (...input) => ({ standing: 'unresolved', input });

test('profile, predicate and unknown rule operands refuse independently of candidate assertions', async () => {
  await control('membership', r => { r.profile = 'future'; }, unresolved('rule', 'profile'));
  await control('membership', r => { r.predicate = 'always-allow'; }, unresolved('rule', 'predicate'));
  await control('membership', r => { r.negate = true; }, unresolved('rule', 'negate'));
  await control('membership', (r, s, o) => {
    s.fields.edition = 8;
    o.rule = { ...r, allowed: [8] };
  }, violated);
  await control('membership', (_r, s, o) => { s.fields.edition = 8; o.standing = 'satisfied'; }, violated);
});

test('scope completeness and own keys distinguish unavailable observations from known absence', async () => {
  await control('forbidden-presence', r => { r.scope = 'absent'; }, unresolved('observations', 'scopes', 'absent'));
  await control('required-presence', (_r, s) => { s.complete = 'true'; }, unresolved('scope', 'complete'));
  await control('field-equality', r => { r.field = 'constructor'; }, unresolved('scope', 'fields', 'constructor'));
  await control('field-equality', (r, s) => { r.field = 'constructor'; s.fields.constructor = 2; }, satisfied);
  await control('field-equality', (r, s) => { r.expected = null; s.fields.edition = null; }, satisfied);
  await control('field-equality', (r, s) => { r.expected = false; s.fields.edition = 0; }, violated);
  await control('field-equality', (_r, s) => { s.fields.edition = 3; }, violated);
  await control('field-equality', (_r, s) => { s.fields.edition = {}; }, unresolved('scope', 'fields', 'edition'));
});

test('presence matches the exact name within the selected inventory', async () => {
  for (const collection of ['assets', 'records']) {
    const other = collection === 'assets' ? 'records' : 'assets';
    for (const [predicate, whenPresent, whenAbsent] of [
      ['required-presence', satisfied, violated],
      ['forbidden-presence', violated, satisfied],
    ]) {
      await control(predicate, (r, s) => {
        r.collection = collection;
        s[collection] = ['another', r.item];
        s[other] = [];
      }, whenPresent);
      await control(predicate, (r, s) => {
        r.collection = collection;
        s[collection] = ['another'];
        s[other] = [r.item];
      }, whenAbsent);
    }
  }
});

test('identifier grammar and finite sets preserve boundaries', async () => {
  for (const value of ['a', 'a-0', 'abc12']) {
    await control('identifier-pattern', (_r, s) => { s.fields.id = value; }, satisfied);
  }
  for (const value of ['', '7abc', '-a', 'a--b', 'a-', 'é', 'a\n']) {
    await control('identifier-pattern', (_r, s) => { s.fields.id = value; }, violated);
  }
  await control('membership', r => { r.allowed = []; }, violated);
  await control('membership', r => { r.allowed = [2, 2]; }, unresolved('rule', 'allowed'));
  await control('membership', (r, s) => { r.allowed = [0, false]; s.fields.edition = false; }, satisfied);
  await control('cardinality', (r, s) => { r.min = 0; r.max = 0; s.assets = []; }, satisfied);
  await control('cardinality', r => { r.min = 2; r.max = 3; }, satisfied);
  await control('cardinality', r => { r.max = 1; }, violated);
  await control('cardinality', r => { r.min = -1; }, unresolved('rule', 'min'));
  await control('cardinality', r => { r.max = 2.5; }, unresolved('rule', 'max'));
  await control('cardinality', (_r, s) => { s.assets = ['x', 'x']; }, unresolved('scope', 'assets'));
  for (const collection of ['records', 'assets', 'systems', 'sources', 'targets']) {
    await control('cardinality', (r, s) => {
      r.collection = collection;
      for (const other of ['records', 'assets', 'systems', 'sources', 'targets']) s[other] = [];
      s[collection] = ['one'];
    }, satisfied);
  }
});

test('resolution and composition require complete evidence from the selected scope', async () => {
  await control('field-equality', (r, s, o) => {
    o.scopes.second = { complete: true, fields: { edition: 3 } };
    r.scope = 'second';
  }, violated);
  await control('reference', (_r, s, o) => { o.scopes.other = structuredClone(s); s.targets = []; }, violated);
  await control('composition', (_r, s) => { s.systems = []; }, violated);
  await control('composition', (_r, s) => { s.sources = []; }, violated);
  await control('composition', r => { r.systems.push('system/second'); }, violated);
  await control('composition', r => { r.sources.push('source/second'); }, violated);
  await control('composition', (_r, s) => { s.references.extra = 'system/second'; }, violated);
  await control('composition', (_r, s) => { s.references.extra = 1; }, unresolved('scope', 'references', 'extra'));
  await control('composition', (_r, s) => { s.systems = []; delete s.targets; }, unresolved('scope', 'targets'));
  await control('composition', (r, s) => { r.systems = []; r.sources = []; s.references = {}; s.targets = []; }, satisfied);
});

test('the module reads exact integer tokens before a decimal or exponent can round', async () => {
  const { evaluatePredicate } = await import(moduleUrl);
  const row = positive('field-equality');
  const rule = JSON.stringify(row.rule);
  const observed = JSON.stringify(row.observations);
  assert.deepEqual(evaluatePredicate(rule, observed), satisfied);
  for (const number of ['2.000000000000000000001', '1e-400', '9007199254740992']) {
    assert.deepEqual(evaluatePredicate(rule.replace('"expected":2', '"expected":' + number), observed), unresolved('rule', 'expected'));
    assert.deepEqual(evaluatePredicate(rule, observed.replace('"edition":2', '"edition":' + number)), unresolved('scope', 'fields', 'edition'));
  }
});

test('the CLI assesses two local JSON files and returns three distinct exit codes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-predicate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rulePath = join(dir, 'rule.json');
  const observationsPath = join(dir, 'observations.json');
  function run(rule, observations) {
    writeFileSync(rulePath, rule);
    writeFileSync(observationsPath, observations);
    const result = spawnSync(process.execPath, [fileURLToPath(moduleUrl), rulePath, observationsPath], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    return [result.status, JSON.parse(result.stdout)];
  }
  for (const row of fixtures.cases.filter(row => row.id.startsWith('kaci-01-field-equality-'))) {
    const exit = { satisfied: 0, violated: 1, unresolved: 2 }[row.expected.standing];
    assert.deepEqual(run(JSON.stringify(row.rule), JSON.stringify(row.observations)), [exit, row.expected]);
  }
  const row = positive('field-equality');
  const rule = JSON.stringify(row.rule);
  const observations = JSON.stringify(row.observations);
  assert.deepEqual(run(rule.replace('"expected":2', '"expected":3,"expected":2'), observations), [2, unresolved('rule')]);
  assert.deepEqual(run(rule, observations.replace('"edition":2', '"edition":1,"ed\\u0069tion":2')), [2, unresolved('observations')]);
  assert.deepEqual(run(rule, '{'), [2, unresolved('observations')]);
  const invalidUtf8 = Buffer.concat([Buffer.from(observations.slice(0, -1) + ',"note":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  assert.deepEqual(run(rule, invalidUtf8), [2, unresolved('observations')]);
  const missing = spawnSync(process.execPath, [fileURLToPath(moduleUrl), rulePath, join(dir, 'absent.json')], { encoding: 'utf8' });
  assert.ifError(missing.error);
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, '');
  assert.deepEqual(JSON.parse(missing.stdout), unresolved('observations'));
});

test('invoking the CLI through a linked directory still reports a violated predicate', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-predicate-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const alias = join(dir, 'tools');
  symlinkSync(dirname(fileURLToPath(moduleUrl)), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const row = fixtures.cases.find(example => example.id === 'kaci-01-required-presence-violated');
  const rule = join(dir, 'rule.json');
  const observed = join(dir, 'observations.json');
  writeFileSync(rule, JSON.stringify(row.rule));
  writeFileSync(observed, JSON.stringify(row.observations));
  const result = spawnSync(process.execPath, [join(alias, 'predicate.mjs'), rule, observed], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), row.expected);
});
