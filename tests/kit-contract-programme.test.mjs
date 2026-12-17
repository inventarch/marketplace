import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const moduleUrl = new URL('../tools/kit-contract/programme.mjs', import.meta.url);
const scopeFields = { context: 'programme-audit', candidateConformance: 'not-evaluated' };
function pinnedText(path, digest) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    .decode(readFileSync(new URL(path, import.meta.url))).replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(text).digest('hex'), digest, path);
  return text;
}
function fixture(name, digest) {
  const data = JSON.parse(pinnedText('./fixtures/kit-contract/programme/' + name + '.json', digest));
  assert.equal(data.mediaType, 'application/json');
  return data;
}
const authorities = fixture('authorities', '64f1cc2faf7c20c73d3f864d51edda175f6cd1afb35553f7ccc12f6790e40f8e').documents;
const registers = fixture('registers', '598aaed8ea00a6b3613a6bc6c635ee5ddbf34dc0ed147c483f99aa4c18563b4c').documents;
const observations = fixture('observations', '1126e917293490347bb95565bfc42e2ed47d925f00b5274b1be8b9c3123c59d5').documents;
const oracle = fixture('cases', '123d938177a2d227704e838f1b723a6007cdfefe4237e8bfb76ec8cb46ac41d5');
const complete = 'kacp-case30-complete';
const priority = 'kacp-case28-priority';
const lowering = 'kacp-case34-dispatch';

function inputs(row) {
  return structuredClone([authorities[row.authority], registers[row.register], observations[row.observations]]);
}
function texts(docs) {
  return docs.map(doc => JSON.stringify(doc));
}

test('the independently pinned oracle covers each frozen REQ-KACP-01 case and its kind', () => {
  const frozen = JSON.parse(pinnedText('../docs/kit-contract/expectations.json',
    '99a2bbc49c2575b42ef2d4522d572955af3e1332db54fc87861dbc7e6f726c1e'));
  pinnedText('../docs/kit-contract/context.md', 'c6278e3d61f2773759b176e562b01eee4565ff67098d0ef30c453180f98a6d1d');
  const contract = frozen.contracts.find(item => item.id === 'kit-migration-programme-contract');
  const requirement = contract.requirements.find(item => item.id === 'REQ-KACP-01');
  assert.equal(oracle.format, 'kit-programme-fixtures/v1');
  assert.equal(new Set(oracle.cases.map(row => row.id)).size, 6);
  assert.deepEqual(oracle.cases.map(row => [row.id, row.expected.standing]), requirement.cases.map(row =>
    [row.id, { success: 'satisfied', refusal: 'violated' }[row.kind]]));
  for (const row of oracle.cases) assert.ok(inputs(row).every(Boolean), row.id);
});

for (const row of oracle.cases) {
  test(row.id, async () => {
    const { auditProgramme } = await import(moduleUrl);
    assert.deepEqual(auditProgramme(...texts(inputs(row))), { ...scopeFields, ...row.expected });
  });
}

async function change(id, edit, standing, code, subject, related) {
  const { auditProgramme } = await import(moduleUrl);
  const row = oracle.cases.find(item => item.id === id);
  const docs = inputs(row);
  assert.deepEqual(auditProgramme(...texts(docs)), { ...scopeFields, ...row.expected });
  edit(...docs);
  const result = auditProgramme(...texts(docs));
  assert.equal(result.context, scopeFields.context);
  assert.equal(result.candidateConformance, scopeFields.candidateConformance);
  assert.equal(result.standing, standing, JSON.stringify(result));
  if (standing !== 'satisfied') assert.equal(result.completion, 'unestablished');
  if (code) assert.ok(result.findings.some(finding => finding.code === code
    && finding.subject === subject && (!related || finding.related === related)), JSON.stringify(result));
  return result;
}

test('only the separately selected complete inventory defines the kits and the audit context', async () => {
  await change(complete, (authority, register) => {
    authority.inventory.push({ ...authority.inventory[0], id: 'another-kit' });
    register.inventory = register.entries;
    register.context = 'candidate-release';
    register.candidateConformance = 'satisfied';
  }, 'violated', 'missing-entry', 'another-kit');
  for (const kit of ['hosted-kit', 'source-kit', 'embedded-kit']) {
    await change(complete, (_a, r) => { r.entries = r.entries.filter(row => row.id !== kit); },
      'violated', 'missing-entry', kit);
  }
  await change(complete, (_a, r) => { r.entries.push({ ...r.entries[0], id: 'extra-kit' }); },
    'violated', 'unexpected-entry', 'register');
  const empty = await change(complete, (a, r) => { a.inventory = []; r.entries = []; }, 'satisfied');
  assert.equal(empty.completion, 'empty');
});

test('absent, partial, conflicting or ambiguous input never becomes complete', async () => {
  for (const index of [0, 1, 2]) {
    await change(complete, (...docs) => { docs[index].complete = false; }, 'unresolved');
    await change(complete, (...docs) => { docs[index].scope = 'another-scope'; }, 'unresolved');
  }
  await change(complete, a => { delete a.inventory; }, 'unresolved');
  await change(complete, a => { a.profile = 'future'; }, 'unresolved');
  await change(complete, a => { a.inventory.push(a.inventory[0]); }, 'unresolved');
  await change(complete, (_a, r) => { r.entries.push(r.entries[0]); }, 'unresolved');
  await change(complete, a => { a.prerequisites.checker = a.prerequisites.contract; }, 'unresolved');
  await change(complete, a => { delete a.prerequisites.contract; }, 'unresolved');
  await change(priority, a => { a.priority.push('unknown'); }, 'unresolved');
  await change(lowering, a => { a.firstGroupLowerings[0].kit = 'unknown'; }, 'unresolved');
});

test('independent programme scopes distinguish otherwise identical results and bound conflicting input', async () => {
  const { auditProgramme } = await import(moduleUrl);
  const row = oracle.cases.find(item => item.id === priority);
  const docs = inputs(row);
  const expected = { ...scopeFields, ...row.expected };
  assert.deepEqual(auditProgramme(...texts(docs)), expected);
  for (const doc of docs) doc.scope = 'second-example';
  assert.deepEqual(auditProgramme(...texts(docs)), { ...expected, scope: 'second-example' });
  for (const [index, label] of [[1, 'register'], [2, 'observations']]) {
    const conflict = structuredClone(docs);
    conflict[index].scope = 'outside-example';
    const result = auditProgramme(...texts(conflict));
    assert.equal(result.scope, 'second-example');
    assert.equal(result.standing, 'unresolved');
    assert.deepEqual(result.evidence, []);
    assert.deepEqual(result.findings, [{ code: 'input', subject: label }]);
  }
  for (const authority of [undefined, {}, { ...docs[0], complete: false }, { ...docs[0], scope: ' ' }]) {
    const result = auditProgramme(...texts([authority, docs[1], docs[2]]));
    assert.equal(result.scope, null);
    assert.equal(result.standing, 'unresolved');
    assert.deepEqual(result.evidence, []);
  }
});

test('each tracked migration carries accountable work and the policy-defined criterion and revision', async () => {
  for (const key of ['owner', 'issue', 'criterion', 'revision']) {
    await change(complete, (_a, r) => { r.entries[1][key] = key === 'owner' || key === 'issue' ? ' ' : 'other'; },
      'violated', key, 'source-kit');
  }
  await change(complete, (_a, r) => { r.entries[1].dependencies = []; }, 'violated', 'required-dependency', 'source-kit', 'contract-v1');
  await change(complete, (_a, r) => { r.entries[1].dependencies.pop(); }, 'violated', 'required-dependency', 'source-kit', 'checker-v1');
});

test('declared priority, schedule position and dependency identity constrain different orders', async () => {
  await change(priority, (_a, r) => { [r.entries[0], r.entries[1]] = [r.entries[1], r.entries[0]]; },
    'violated', 'priority-order', 'foundation', 'blocker');
  await change(priority, (a, r) => {
    a.priority = [];
    r.entries[2].group = 1;
    [r.entries[1], r.entries[2]] = [r.entries[2], r.entries[1]];
  }, 'violated', 'dependency-order', 'consumer', 'foundation');
  await change(priority, (_a, r) => { r.entries[2].dependencies.pop(); }, 'violated', 'required-dependency', 'consumer', 'blocker');
  await change(complete, (_a, r) => { r.entries[1].dependencies.push('hosted-kit'); }, 'satisfied');
  await change(complete, (_a, r) => { r.entries[1].dependencies.push('unknown'); }, 'violated', 'unknown-dependency', 'source-kit');
  await change(complete, (_a, r) => { r.entries[1].dependencies.push('source-kit'); }, 'violated', 'dependency-order', 'source-kit', 'source-kit');
});

test('each public prerequisite requires its own independently observed earlier qualification', async () => {
  for (const id of ['contract-v2', 'checker-v2']) {
    await change(priority, (_a, r, o) => {
      r.qualifications = o.qualifications;
      o.qualifications = o.qualifications.filter(q => q.id !== id);
    }, 'unresolved', 'prerequisite-evidence', 'blocker', id);
    await change(priority, (_a, _r, o) => { o.qualifications.find(q => q.id === id).verdict = 'refused'; },
      'violated', 'prerequisite-refused', 'blocker', id);
    await change(priority, (_a, _r, o) => { o.qualifications.find(q => q.id === id).order = 5; },
      'violated', 'prerequisite-order', 'blocker', id);
  }
});

test('qualification and completion must each supply a positive safe integer event order', async () => {
  for (const collection of ['qualifications', 'completions']) {
    await change(priority, (_a, _r, o) => { delete o[collection][0].order; }, 'unresolved');
    for (const invalid of [0, -1, 1.5, '2', null, Number.MAX_SAFE_INTEGER + 1]) {
      await change(priority, (_a, _r, o) => { o[collection][0].order = invalid; }, 'unresolved');
    }
  }
  await change(priority, (_a, _r, o) => { o.completions[0].order = Number.MAX_SAFE_INTEGER; }, 'satisfied');
});

test('a first-group lowering binds its own work, kit, dependencies and completion', async () => {
  await change(lowering, (_a, r) => { r.entries.splice(1, 1); }, 'violated', 'missing-lowering', 'lower-package');
  await change(lowering, (_a, r) => { r.entries[1].group = 2; }, 'violated', 'first-group', 'lower-package');
  await change(lowering, (_a, r) => { r.entries[1].kind = 'migration'; }, 'violated', 'entry-kind', 'lower-package');
  await change(lowering, (_a, r) => { r.entries[1].kit = 'base-kit'; }, 'violated', 'lowering-kit', 'lower-package');
  await change(lowering, (_a, r) => { r.entries[1].dependencies.pop(); }, 'violated', 'required-dependency', 'lower-package', 'base-kit');
  await change(lowering, (_a, r) => { r.entries[0].status = 'open'; }, 'violated', 'dependency-open', 'lower-package', 'base-kit');
  await change(lowering, (_a, _r, o) => { o.completions[0].order = o.completions[1].order; },
    'violated', 'dependency-order', 'lower-package', 'base-kit');
  await change(lowering, (_a, r) => { r.entries[1].status = 'open'; }, 'unresolved', 'lowering-open', 'lower-package');
});

test('completion evidence binds the exact tuple and an independent verifier execution', async () => {
  for (const field of ['subject', 'criterion', 'revision']) {
    await change(lowering, (_a, _r, o) => { o.completions[1][field] = 'elsewhere'; },
      'unresolved', 'completion-evidence', 'lower-package');
  }
  await change(lowering, (_a, r, o) => {
    r.completions = o.completions;
    r.entries[1].verified = true;
    o.completions = [o.completions[0]];
  }, 'unresolved', 'completion-evidence', 'lower-package');
  await change(lowering, (_a, _r, o) => { o.completions[1].verifierRun = o.completions[1].authorRun; },
    'unresolved', 'review-independence', 'lower-package');
  for (const field of ['authorRun', 'verifierRun']) {
    await change(lowering, (_a, _r, o) => { delete o.completions[1][field]; }, 'unresolved');
    await change(lowering, (_a, _r, o) => { o.completions[1][field] = ' '; }, 'unresolved');
  }
  await change(lowering, (_a, _r, o) => { o.completions[1].verifier = ''; }, 'unresolved');
  await change(lowering, (_a, _r, o) => { o.completions[1].record = o.completions[0].record; }, 'unresolved');
  await change(lowering, (_a, _r, o) => {
    o.completions.push({ ...o.completions[1], record: 'old-refusal', revision: 'previous', verdict: 'refused' });
  }, 'satisfied');
  await change(lowering, (_a, _r, o) => {
    o.completions.push({ ...o.completions[1], record: 'current-refusal', verdict: 'refused' });
  }, 'violated', 'completion-refused', 'lower-package');
  // Reciprocal reviews across two records for the same completion violate review independence in any order.
  await change(lowering, (_a, r, o) => {
    r.entries[2].status = 'complete';
    o.completions.push(
      { subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-k1',
        authorRun: 'write-k', verifierRun: 'verify-k', verifier: 'reviewer-k1', verdict: 'verified', order: 5 },
      { subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-k2',
        authorRun: 'verify-k', verifierRun: 'write-k', verifier: 'reviewer-k2', verdict: 'verified', order: 5 },
    );
  }, 'unresolved', 'review-independence', 'package-kit');
  await change(lowering, (_a, r, o) => {
    r.entries[2].status = 'complete';
    o.completions.push(
      { subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-k2',
        authorRun: 'verify-k', verifierRun: 'write-k', verifier: 'reviewer-k2', verdict: 'verified', order: 5 },
      { subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-k1',
        authorRun: 'write-k', verifierRun: 'verify-k', verifier: 'reviewer-k1', verdict: 'verified', order: 5 },
    );
  }, 'unresolved', 'review-independence', 'package-kit');
  // A historical revision authored by the current verifier does not taint an independent current review.
  await change(lowering, (_a, r, o) => {
    r.entries[2].status = 'complete';
    o.completions.push(
      { subject: 'package-kit', revision: 'p2', criterion: 'package-migrated', record: 'review-old-k',
        authorRun: 'verify-k', verifierRun: 'other-verifier', verifier: 'reviewer-old', verdict: 'verified', order: 4 },
      { subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-k1',
        authorRun: 'write-k', verifierRun: 'verify-k', verifier: 'reviewer-k1', verdict: 'verified', order: 5 },
    );
  }, 'satisfied');
});

test('programme completion is evidenced only after every tracked entry has matching evidence', async () => {
  const result = await change(lowering, (_a, r, o) => {
    r.entries[2].status = 'complete';
    o.completions.push({ subject: 'package-kit', revision: 'p3', criterion: 'package-migrated', record: 'review-j',
      authorRun: 'write-j', verifierRun: 'verify-j', verifier: 'reviewer-j', verdict: 'verified', order: 5 });
  }, 'satisfied');
  assert.equal(result.completion, 'evidenced');
  assert.deepEqual(result.evidence.at(-1), { subject: 'package-kit', record: 'review-j' });
});

function invalidRole(scope, subject) {
  return { ...scopeFields, scope, standing: 'unresolved', completion: 'unestablished',
    findings: [{ code: 'input', subject }], evidence: [] };
}

for (const [label, roles, expected] of [
  ['one combined register and observations document supplied twice', ['authority', 'combined', 'combined'], 'register'],
  ['a combined register supplied with separate observations', ['authority', 'combined', 'observations'], 'register'],
  ['combined observations supplied with a separate register', ['authority', 'register', 'combined'], 'observations'],
  ['authority mixed into the register', ['authority', 'authorityRegister', 'observations'], 'register'],
  ['authority mixed into observations', ['authority', 'register', 'authorityObservations'], 'observations'],
  ['a register mixed into authority', ['authorityRegister', 'register', 'observations'], 'authority'],
  ['observations mixed into authority', ['authorityObservations', 'register', 'observations'], 'authority'],
  ['register and observations swapped', ['authority', 'observations', 'register'], 'register'],
]) {
  test('programme module refuses ' + label, async () => {
    const { auditProgramme } = await import(moduleUrl);
    const row = oracle.cases.find(item => item.id === lowering);
    const [authority, register, observed] = inputs(row);
    assert.deepEqual(auditProgramme(...texts([authority, register, observed])), { ...scopeFields, ...row.expected });
    const docs = { authority, register, observations: observed, combined: { ...register, ...observed },
      authorityRegister: { ...authority, ...register }, authorityObservations: { ...authority, ...observed } };
    assert.deepEqual(auditProgramme(...texts(roles.map(role => docs[role]))),
      invalidRole(expected === 'authority' ? null : 'lowering-example', expected));
  });
}

test('the CLI refuses a combined register and observations at one path and at two paths with identical bytes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-programme-roles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ['authority.json', 'register.json', 'observations.json'].map(name => join(dir, name));
  const row = oracle.cases.find(item => item.id === lowering);
  const [authority, register, observed] = inputs(row);
  function run(args) {
    const child = spawnSync(process.execPath, [fileURLToPath(moduleUrl), ...args], { encoding: 'utf8' });
    assert.ifError(child.error);
    assert.equal(child.stderr, '');
    return { exit: child.status, result: JSON.parse(child.stdout) };
  }
  texts([authority, register, observed]).forEach((doc, i) => writeFileSync(paths[i], doc));
  assert.deepEqual(run(paths), { exit: 0, result: { ...scopeFields, ...row.expected } });
  const combined = JSON.stringify({ ...register, ...observed });
  writeFileSync(paths[1], combined);
  writeFileSync(paths[2], combined);
  const refused = { exit: 2, result: invalidRole('lowering-example', 'register') };
  const separateFiles = run(paths);
  const sameFile = run([paths[0], paths[1], paths[1]]);
  assert.deepEqual([separateFiles, sameFile], [refused, refused]);
});

test('the local CLI emits scoped JSON and distinguishes success, known failure and missing input', async t => {
  const { auditProgramme } = await import(moduleUrl);
  const dir = mkdtempSync(join(tmpdir(), 'kit-programme-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ['authority.json', 'register.json', 'observations.json'].map(name => join(dir, name));
  function run(args, exit) {
    const child = spawnSync(process.execPath, [fileURLToPath(moduleUrl), ...args], { encoding: 'utf8' });
    assert.ifError(child.error);
    assert.equal(child.stderr, '');
    assert.equal(child.status, exit);
    const result = JSON.parse(child.stdout);
    assert.equal(result.context, scopeFields.context);
    assert.equal(result.candidateConformance, scopeFields.candidateConformance);
    return result;
  }
  for (const row of oracle.cases) {
    const documents = texts(inputs(row));
    documents.forEach((doc, i) => writeFileSync(paths[i], doc));
    assert.deepEqual(run(paths, row.expected.standing === 'satisfied' ? 0 : 1), { ...scopeFields, ...row.expected });
  }
  const selected = inputs(oracle.cases[0]);
  for (const scope of ['first-example', 'second-example']) {
    selected.forEach((doc, i) => writeFileSync(paths[i], JSON.stringify({ ...doc, scope })));
    assert.deepEqual(run(paths, 0), { ...scopeFields, ...oracle.cases[0].expected, scope });
  }
  writeFileSync(paths[1], JSON.stringify(selected[1]));
  assert.equal(run(paths, 2).scope, 'second-example');
  assert.equal(run(paths.slice(1), 2).scope, null);
  selected.forEach((doc, i) => writeFileSync(paths[i], JSON.stringify(doc)));
  for (let i = 0; i < 3; i++) {
    const docs = texts(inputs(oracle.cases[0]));
    const broken = [...paths];
    broken[i] = join(dir, 'missing.json');
    assert.equal(run(broken, 2).scope, i === 0 ? null : 'inventory-example');
    assert.equal(auditProgramme(...docs.map((doc, j) => j === i ? undefined : doc)).standing, 'unresolved');
    assert.equal(auditProgramme(...docs.map((doc, j) => j === i ? JSON.stringify({ ...JSON.parse(doc), complete: false }) : doc)).standing, 'unresolved');
    writeFileSync(paths[i], Buffer.from([0xff]));
    assert.equal(run(paths, 2).standing, 'unresolved');
    writeFileSync(paths[i], docs[i]);
  }
  const [authText, regText, obsText] = texts(selected);
  assert.equal(auditProgramme('{"scope":"inventory-example","\\u0073cope":"inventory-example",' + authText.slice(1), regText, obsText).standing, 'unresolved');
  assert.equal(auditProgramme(authText, '{"scope":"inventory-example","scope":"inventory-example",' + regText.slice(1), obsText).standing, 'unresolved');
  assert.equal(auditProgramme(authText, regText, '{"scope":"inventory-example","\\u0073cope":"inventory-example",' + obsText.slice(1)).standing, 'unresolved');
});
