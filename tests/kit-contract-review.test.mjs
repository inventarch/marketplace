import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const moduleUrl = new URL('../tools/kit-contract/review.mjs', import.meta.url);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const wire = value => Buffer.from(JSON.stringify(value));
const keys = generateKeyPairSync('ed25519');
const otherKeys = generateKeyPairSync('ed25519');

function pinnedText(path, expected) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replaceAll('\r\n', '\n');
  assert.equal(digest(text), expected, path);
  return text;
}
const fixture = JSON.parse(pinnedText('./fixtures/kit-contract/review/cases.json',
  'fb1024cf397e23a4a358f20840958a4d6b8b6add8d229bd793ab9ca89f4d51c2'));
const frozenRecordDigest = '00d5852b0eeba3adc405a73bc9b231645ba5cb8f8aec097cb99871be0669041d';
const beforeCandidateDigest = '862f1954555c4bcb9da7d5c988b890db13caa6e0ff9cee8dbcc1878fa32a8fd7';

function signed(record = fixture.record, key = keys.privateKey) {
  const bytes = record instanceof Uint8Array ? record : wire(record);
  return { record: bytes, signature: sign(null, bytes, key) };
}
function inputs(document = fixture, serviceKeys = keys) {
  const job = {
    ...structuredClone(document.job),
    publicKey: serviceKeys.publicKey,
    policies: document.policies.map(({ id, text }) => ({ id, bytes: Buffer.from(text) })),
  };
  return { job, content: Buffer.from(document.contentText), external: signed(document.record, serviceKeys.privateKey), claim: null };
}
function assess(verify, { job, content, external, claim }) {
  return verify(job, content, external, claim);
}
function expected(scope, standing, reason, evidence = null) {
  return { context: 'review-provenance', scope, standing, reason, evidence };
}
function evidence(record = fixture.record, recordSha256 = frozenRecordDigest) {
  const { service, recordId, reviewer, reviewRun } = record;
  return { service, recordId, reviewer, reviewRun, recordSha256 };
}
function expectRefusal(verify, edit, reason, standing = 'violated', scope = fixture.job.scope) {
  const input = inputs();
  edit(input);
  assert.deepEqual(assess(verify, input), expected(scope, standing, reason));
}

test('fixture outcomes are fixed independently of the evaluator and match the two frozen cases', () => {
  const frozen = JSON.parse(pinnedText('../docs/kit-contract/expectations.json',
    '99a2bbc49c2575b42ef2d4522d572955af3e1332db54fc87861dbc7e6f726c1e'));
  pinnedText('../docs/kit-contract/context.md', 'c6278e3d61f2773759b176e562b01eee4565ff67098d0ef30c453180f98a6d1d');
  const cases = frozen.contracts.find(contract => contract.id === 'kit-conformance-input-contract')
    .requirements.find(requirement => requirement.id === 'REQ-KACI-02').cases;
  assert.equal(fixture.format, 'kit-review-fixtures/v1');
  assert.equal(fixture.mediaType, 'application/json');
  assert.deepEqual(fixture.cases.map(row => [row.id, row.standing]), cases.map(row =>
    [row.id, { success: 'satisfied', refusal: 'violated' }[row.kind]]));
  for (const [document, recordDigest] of [[fixture, frozenRecordDigest], [fixture.beforeCandidate, beforeCandidateDigest]]) {
    assert.equal(digest(wire(document.record)), recordDigest);
    assert.equal(digest(document.contentText), document.record.contentSha256);
    assert.deepEqual(document.policies.map(({ id, text }) => ({ id, sha256: digest(text) })), document.record.policies);
  }
});

for (const row of fixture.cases) {
  test(row.id, async () => {
    const { verifyReviewProvenance } = await import(moduleUrl);
    const input = inputs();
    if (!row.serviceRecord) input.external = null;
    if (row.candidateClaim) input.claim = wire(fixture.record);
    const proof = row.standing === 'satisfied' ? evidence() : null;
    assert.deepEqual(assess(verifyReviewProvenance, input), expected(input.job.scope, row.standing, row.reason, proof));
  });
}

test('only the selected external service key authenticates the actual record bytes', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const edit of [
    input => { input.external.signature[0] ^= 1; },
    input => { input.external.signature = input.external.signature.subarray(0, 63); },
    input => { input.external.signature = null; },
    input => { input.external.record = Buffer.concat([input.external.record, Buffer.from('\n')]); },
    input => { input.job.publicKey = otherKeys.publicKey; },
    input => { input.external = { ...signed(fixture.record, otherKeys.privateKey), publicKey: otherKeys.publicKey }; },
  ]) expectRefusal(verify, edit, 'unauthenticated-record');

  const input = inputs();
  input.external = signed(Buffer.concat([Buffer.from('\n'), input.external.record, Buffer.from('\n')]));
  assert.deepEqual(assess(verify, input),
    expected(input.job.scope, 'satisfied', 'approved', evidence(fixture.record, digest(input.external.record))));
  expectRefusal(verify, input => { input.external = null; }, 'missing-record', 'unresolved');
});

test('authentication, interpretation and reported identity share one service record snapshot', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  const input = inputs();
  const { record, signature } = input.external;
  let reads = 0;
  input.external = {
    signature,
    get record() {
      reads += 1;
      return reads === 1 ? record : Buffer.concat([record, Buffer.from(' ')]);
    },
  };
  assert.deepEqual(assess(verify, input), expected(input.job.scope, 'satisfied', 'approved', evidence()));
  assert.equal(reads, 1);
});

test('signed approvals identify the selected scope, revision, author, and exact materialized bytes', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const [field, replacement] of [
    ['service', 'other-service'], ['scope', 'other/scope'], ['revision', '0'.repeat(40)],
    ['author', 'other-author'], ['authorRun', 'other-author-run'], ['contentSha256', '1'.repeat(64)],
  ]) expectRefusal(verify, input => {
    input.external = signed({ ...fixture.record, [field]: replacement });
  }, 'review-mismatch');
  expectRefusal(verify, input => { input.content = Buffer.from(fixture.contentText.replaceAll('\r\n', '\n')); },
    'review-mismatch');
  expectRefusal(verify, input => { input.job.policies[0].bytes = Buffer.from('primary policy'); }, 'review-mismatch');
  const otherScope = inputs();
  otherScope.job.scope = 'other/scope';
  assert.deepEqual(assess(verify, otherScope), expected('other/scope', 'violated', 'review-mismatch'));
});

test('the whole policy basis is matched by identity and digest independently of source ordering', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const change of [
    policies => policies.slice(1),
    policies => [...policies, { id: 'extra', sha256: '0'.repeat(64) }],
    policies => [{ ...policies[0], id: 'elsewhere' }, policies[1]],
    policies => [{ ...policies[0], sha256: policies[1].sha256 }, policies[1]],
  ]) expectRefusal(verify, input => {
    input.external = signed({ ...fixture.record, policies: change(fixture.record.policies) });
  }, 'review-mismatch');
  const input = inputs();
  input.job.policies.reverse();
  input.claim = wire({ policies: fixture.record.policies.toReversed() });
  assert.deepEqual(assess(verify, input), expected(input.job.scope, 'satisfied', 'approved', evidence()));
});

test('reviewer authorization and the service-attested execution identify independence', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const run of [fixture.job.authorRun, ...fixture.job.candidateRuns]) {
    expectRefusal(verify, input => { input.external = signed({ ...fixture.record, reviewRun: run }); }, 'shared-run');
  }
  expectRefusal(verify, input => {
    input.external = signed({ ...fixture.record, reviewer: 'outside-reviewer' });
  }, 'unauthorized-reviewer');
  expectRefusal(verify, input => { input.job.reviewers = [fixture.job.author]; }, 'unauthorized-reviewer');
  expectRefusal(verify, input => { input.job.candidateRuns.push(fixture.record.reviewRun); }, 'shared-run');
  expectRefusal(verify, input => { input.external = signed({ ...fixture.record, decision: 'refused' }); }, 'review-refused');

  const input = inputs();
  const record = { ...fixture.record, reviewer: fixture.job.author };
  input.external = signed(record);
  assert.deepEqual(assess(verify, input),
    expected(input.job.scope, 'satisfied', 'approved', evidence(record, digest(input.external.record))));
});

test('an independently reviewed fixture can precede the first candidate authoring run', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  const document = fixture.beforeCandidate;
  const input = inputs(document, otherKeys);
  assert.deepEqual(input.job.candidateRuns, []);
  assert.deepEqual(assess(verify, input),
    expected(input.job.scope, 'satisfied', 'approved', evidence(document.record, beforeCandidateDigest)));

  input.external = signed({ ...document.record, reviewRun: document.job.authorRun }, otherKeys.privateKey);
  assert.deepEqual(assess(verify, input), expected(input.job.scope, 'violated', 'shared-run'));
  input.external = signed(document.record, otherKeys.privateKey);
  delete input.job.candidateRuns;
  input.claim = wire({ candidateRuns: [] });
  assert.deepEqual(assess(verify, input), expected(null, 'unresolved', 'input-unavailable'));
});

test('candidate labels can contradict an authenticated review and can never replace it', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const claim of [
    { reviewer: 'outside-reviewer' }, { reviewRun: 'other-review' }, { recordId: 'other-record' },
    { decision: 'refused' }, { contentSha256: '0'.repeat(64) }, { policies: fixture.record.policies.slice(1) },
    { publicKey: 'candidate-key' }, {}, [],
  ]) expectRefusal(verify, input => { input.claim = wire(claim); }, 'conflicting-claim');
  expectRefusal(verify, input => {
    input.claim = Buffer.from('{"reviewer":"wrong","rev\\u0069ewer":"example-reviewer"}');
  }, 'conflicting-claim');
  expectRefusal(verify, input => {
    input.external = null;
    input.claim = wire({ reviewer: fixture.record.reviewer });
  }, 'self-asserted-review');
  for (const claim of [fixture.record, { reviewer: fixture.record.reviewer, reviewRun: fixture.record.reviewRun }]) {
    const input = inputs();
    input.claim = wire(claim);
    assert.deepEqual(assess(verify, input), expected(input.job.scope, 'satisfied', 'approved', evidence()));
  }
});

test('a valid service signature cannot supply meaning to malformed or ambiguous record fields', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  const text = JSON.stringify(fixture.record);
  const { recordId: _unused, ...missingId } = fixture.record;
  for (const malformed of [
    Buffer.from('{'), Buffer.from([0xff]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), wire(fixture.record)]),
    Buffer.from(text.replace('"reviewer":', '"rev\\u0069ewer":"other","reviewer":')),
    Buffer.from(text.replace('"sha256":', '"sha256":"wrong","sha256":')),
    null, [], missingId, { ...fixture.record, profile: 'other' }, { ...fixture.record, reviewer: ' ' },
    { ...fixture.record, reviewRun: 3 }, { ...fixture.record, revision: '31a36f' },
    { ...fixture.record, contentSha256: fixture.record.contentSha256.toUpperCase() },
    { ...fixture.record, decision: 'pending' }, { ...fixture.record, publish: true },
    { ...fixture.record, policies: [fixture.record.policies[0], fixture.record.policies[0]] },
    { ...fixture.record, policies: [{ ...fixture.record.policies[0], other: 'field' }, fixture.record.policies[1]] },
  ]) expectRefusal(verify, input => { input.external = signed(malformed); }, 'invalid-record');
});

test('missing trusted inputs or materialized bytes cannot establish provenance', async () => {
  const { verifyReviewProvenance: verify } = await import(moduleUrl);
  for (const edit of [
    input => { input.job = null; }, input => { delete input.job.publicKey; },
    input => { input.job.publicKey = keys.privateKey; },
    input => { input.job.publicKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey; },
    input => { input.job.scope = ''; }, input => { input.job.revision = 'refs/heads/latest'; },
    input => { input.job.authorRun = ' '; }, input => { delete input.job.candidateRuns; },
    input => { input.job.candidateRuns = null; }, input => { input.job.candidateRuns = [' ']; },
    input => { input.job.candidateRuns.push(input.job.candidateRuns[0]); }, input => { input.job.reviewers = []; },
    input => { input.job.policies = []; }, input => { input.job.policies.push(input.job.policies[0]); },
    input => { input.job.policies[0].bytes = fixture.record.policies[0].sha256; },
  ]) expectRefusal(verify, edit, 'input-unavailable', 'unresolved', null);
  for (const substitute of [undefined, null, fixture.record.contentSha256]) {
    expectRefusal(verify, input => { input.content = substitute; }, 'input-unavailable', 'unresolved');
  }
});
