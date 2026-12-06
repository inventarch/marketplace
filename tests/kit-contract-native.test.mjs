// Native representation qualification only; none of the baseline's behavioral cases execute.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EditorSnapshot } from '@inventarch/db/editor';
import { verifyArchive } from '@inventarch/distribution/archive';
import { KERNEL_SOURCES } from '@inventarch/language';

const api = () => import('../tools/kit-contract/native.mjs');
const baseline = () => JSON.parse(readFileSync(new URL('../docs/kit-contract/expectations.json', import.meta.url), 'utf8'));
const context = () => readFileSync(new URL('../docs/kit-contract/context.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const first = () => baseline().contracts[0].requirements[0].cases[0];
const clone = value => structuredClone(value);
const archiveDigest = 'c7f34843359616b7e9c4677d773fea80c8d3fd22f3bb05e29b12a2d66a97e367';

// Observe admission ourselves; do not call the candidate extractor for this evidence.
function observeNative(draft) {
  const archive = verifyArchive(readFileSync(new URL(`../node_modules/@inventarch/cli/assets/base/${archiveDigest}.ia.tgz`, import.meta.url)), archiveDigest);
  assert.equal(archive.manifest.id, 'inventarch/language');
  assert.equal(archive.manifest.version, '3.4.0');
  assert.equal(archive.manifestDigest, '8e90731ed1d7a5e11fede4a0de97a8ba649f34a5c8c57b7fa1c673a10ca1602f');
  const authored = { placement: { kind: 'authored', band: 100, reach: '' }, provenance: 'workspace' };
  const floor = { placement: { kind: 'floor', band: 10, reach: '' }, provenance: 'bootstrap' };
  const adopted = { placement: { kind: 'adopted', band: 90, reach: '' }, provenance: 'methodology' };
  const sources = [
    ...KERNEL_SOURCES.map(s => ({ ...s, location: floor })),
    ...archive.manifest.files.filter(f => f.role === 'source').map(f => ({ path: `.ia/pinned-base/${archiveDigest}/${f.path}`, text: archive.files.get(f.path).toString('utf8'), location: adopted })),
    ...draft.sources.map(s => ({ ...s, location: authored })),
  ].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const reader = new EditorSnapshot({ root: process.cwd(), sources, folders: [], floorOrigin: 'embedded', fingerprint: archiveDigest });
  try {
    assert.deepEqual(reader.report.findings.filter(f => f.severity === 'error'), [], 'independent pinned DB admission');
    assert.equal(reader.inspect().unadmitted.length, 0, 'every native source occurrence must admit');
    const { records, membership } = reader.snapshot();
    const { graph } = reader.inspect();
    const edges = new Map(records.filter(record => record.discriminator === 'case').map(record =>
      [record.identity, graph.out.get(record.identity)?.get('implement') ?? []]));
    return { revision: reader.revision, records, membership, edges };
  } finally { reader.close(); }
}

function edit(draft, before, after) {
  const matches = draft.sources.filter(source => source.text.includes(before));
  assert.equal(matches.length, 1, `control must select one native source: ${before.slice(0, 60)}`);
  assert.equal(matches[0].text.split(before).length - 1, 1, 'control must select one occurrence');
  matches[0].text = matches[0].text.replace(before, after);
}

function caseBlock(draft, id) {
  const source = draft.sources.find(item => item.text.includes(`@case ${id}\n`));
  assert.ok(source, `native case ${id} must exist before mutation`);
  const start = source.text.indexOf(`@case ${id}\n`);
  const next = source.text.indexOf('\n@', start + 1);
  return { source, block: source.text.slice(start, next < 0 ? undefined : next + 1) };
}

async function rejectMutation(mutate) {
  const { renderNativeDraft, qualifyNativeDraft } = await api();
  const draft = renderNativeDraft();
  assert.equal(qualifyNativeDraft(draft).status, 'equivalent', 'positive control must qualify first');
  mutate(draft);
  assert.throws(() => qualifyNativeDraft(draft), /native|representation|companion|context|expectation|admission/i);
}

function editCaseField(draft, field, replacement) {
  const { source, block } = caseBlock(draft, first().id);
  const before = `    ${field} ${JSON.stringify(first()[field])}`;
  assert.equal(block.split(before).length - 1, 1, 'control selects the exact case field');
  source.text = source.text.replace(block, block.replace(before, `    ${field} ${JSON.stringify(replacement)}`));
}

test('native: focused qualification oracle matches the fixed owner-frozen text pins', () => {
  for (const [file, pin] of [
    ['expectations.json', '99a2bbc49c2575b42ef2d4522d572955af3e1332db54fc87861dbc7e6f726c1e'],
    ['context.md', 'c6278e3d61f2773759b176e562b01eee4565ff67098d0ef30c453180f98a6d1d'],
  ]) {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(new URL(`../docs/kit-contract/${file}`, import.meta.url)));
    assert.equal(createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex'), pin);
  }
});

test('native: full admitted extraction preserves every frozen value and context byte', async () => {
  const { renderNativeDraft, extractNativeDraft, qualifyNativeDraft } = await api();
  const draft = renderNativeDraft();
  const extracted = extractNativeDraft(draft);
  assert.deepEqual(extracted.expectations, baseline());
  assert.equal(extracted.context, context());
  const result = qualifyNativeDraft(draft);
  assert.equal(result.status, 'equivalent');
  assert.deepEqual(result.counts, { contracts: 4, requirements: 14, cases: 163 });
  assert.equal(result.behavior, 'not-evaluated');
  assert.match(result.nativeRevision, /^[a-f0-9]{64}$/);
  const independentlyAdmitted = observeNative(draft);
  assert.equal(result.nativeRevision, independentlyAdmitted.revision);
  const paths = new Set(draft.sources.map(s => s.path));
  const records = independentlyAdmitted.records.filter(r => paths.has(r.source.path));
  assert.equal(records.filter(r => r.discriminator === 'contract').length, 4);
  assert.equal(records.filter(r => r.discriminator === 'case').length, 163);
  const roots = new Map(independentlyAdmitted.membership.map(row => [row.identity, row.root]));
  const byName = new Map(records.map(record => [record.name, record]));
  for (const contract of baseline().contracts) {
    const root = `.ia/src/systems/${contract.owner}`;
    const target = byName.get(contract.id);
    assert.equal(roots.get(target.identity), root);
    for (const requirement of contract.requirements) {
      for (const example of requirement.cases) {
        const record = byName.get(example.id);
        assert.equal(roots.get(record.identity), root);
        const bindings = independentlyAdmitted.edges.get(record.identity);
        assert.equal(bindings.length, 1);
        assert.equal(bindings[0].to, target.identity);
        assert.equal(bindings[0].fragment, requirement.id);
        assert.equal(bindings[0].condition, undefined);
      }
    }
  }
});

test('native: optional metadata absence never omits a case', async () => {
  const { renderNativeDraft, extractNativeDraft } = await api();
  const actual = extractNativeDraft(renderNativeDraft()).expectations;
  const expectedCases = baseline().contracts.flatMap(c => c.requirements.flatMap(r => r.cases));
  const absent = expectedCases.filter(c => !Object.hasOwn(c, 'grammarCase') || !Object.hasOwn(c, 'variantId'));
  assert.ok(absent.length > 0, 'control must exercise a real missing optional annotation');
  const actualCases = actual.contracts.flatMap(c => c.requirements.flatMap(r => r.cases));
  for (const item of absent) assert.deepEqual(actualCases.find(c => c.id === item.id), item);
});

test('native: omitted case is rejected despite intact companion', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text = source.text.replace(block, '');
}));

test('native: duplicate case is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text += `\n${block}`;
}));

test('native: count-preserving case reassignment is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  assert.ok(block.includes('#REQ-KAC-01'));
  source.text = source.text.replace(block, block.replace('#REQ-KAC-01', '#REQ-KAC-02'));
}));

for (const field of ['given', 'request', 'expected']) {
  test(`native: count-preserving weakened scenario ${field} is rejected`, () => rejectMutation(draft => {
    editCaseField(draft, field, 'Weakened expectation.');
  }));
}

test('native: weakened requirement is rejected', () => rejectMutation(draft => {
  const req = baseline().contracts[0].requirements[0];
  edit(draft, `    ${req.id} ${JSON.stringify(req.says)}`, `    ${req.id} "Only some content is required."`);
}));

test('native: changed case kind is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text = source.text.replace(block, block.replace('kind success', 'kind refusal'));
}));

test('native: fabricated evaluator standing is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text = source.text.replace(block, block.replace('unavailable: checker qualification pending', 'tests/fabricated-pass'));
}));

test('native: changed contract version is rejected', () => rejectMutation(draft => {
  edit(draft, '@contract kit-conformance-contract\n  version "0.1.0"', '@contract kit-conformance-contract\n  version "0.2.0"');
}));

test('native: changed owner is rejected', () => rejectMutation(draft => {
  const source = draft.sources.find(s => s.text.includes('@contract kit-conformance-contract\n'));
  assert.ok(source.path.includes('/ia-authoring-record/'));
  source.path = source.path.replace('/ia-authoring-record/', '/ia-authoring-exec/');
}));

for (const replacement of ['', 'Changed context.', context().trimEnd()]) {
  test(`native: lost or changed context is rejected (${replacement.length} characters)`, () => rejectMutation(draft => {
    edit(draft, `    says ${JSON.stringify(context())}`, `    says ${JSON.stringify(replacement)}`);
  }));
}

test('native: additional expectation record is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text += `\n${block.replace(`@case ${first().id}\n`, '@case extra-expectation\n')}`;
}));

test('native: duplicate source path is rejected', () => rejectMutation(draft => {
  draft.sources.push(clone(draft.sources[0]));
}));

test('native: malformed non-expectation scaffold refuses admission', () => rejectMutation(draft => {
  const source = draft.sources.find(s => s.text.includes('@system ia-authoring-record\n'));
  assert.ok(source, 'native owner scaffold must exist');
  source.text += '\n@unknown-native-word invalid-scaffold\n  meaning\n    says "Must not admit."\n';
}));

test('native: additional schema cannot widen the isolated draft vocabulary', () => rejectMutation(draft => {
  draft.sources.push({ path: '.ia/src/systems/ia-authoring-record/schemas/extra.schema.ia', text: '#! ia 1.0\n\n@schema extra\n  lowers to definition\n  sections\n    must have meaning\n    closed\n  fields\n    must have meaning.says as text\n' });
}));

test('native: missing resolved case binding is rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  source.text = source.text.replace(block, block.replace('    implements @contract kit-conformance-contract#REQ-KAC-01', '    cites @contract kit-conformance-contract'));
}));

test('native: multiple case requirement bindings are rejected', () => rejectMutation(draft => {
  const { source, block } = caseBlock(draft, first().id);
  const binding = '    implements @contract kit-conformance-contract#REQ-KAC-01';
  assert.ok(block.includes(binding));
  source.text = source.text.replace(block, block.replace(binding, `${binding}\n    implements @contract kit-conformance-contract#REQ-KAC-02`));
}));

test('native: missing original annotation is rejected independently', () => rejectMutation(draft => {
  assert.ok(Object.hasOwn(draft.companion.cases[first().id], 'grammarCase'));
  delete draft.companion.cases[first().id].grammarCase;
}));

test('native: changed original annotation is rejected independently', () => rejectMutation(draft => {
  draft.companion.cases[first().id].variantId = 'substituted-variant';
}));

test('native: fabricated requirement check standing is rejected independently', () => rejectMutation(draft => {
  const check = draft.companion.requirements['kit-conformance-contract#REQ-KAC-01'];
  assert.equal(check.evaluator, 'unavailable: checker qualification pending');
  check.evaluator = 'passed';
}));

test('native: companion cannot add a normative scenario substitute', () => rejectMutation(draft => {
  draft.companion.cases[first().id].expected = first().expected;
}));

test('native: returned mutable drafts cannot mutate the oracle or another draft', async () => {
  const { renderNativeDraft, qualifyNativeDraft } = await api();
  const dirty = renderNativeDraft();
  const clean = renderNativeDraft();
  dirty.companion.cases[first().id].variantId = 'mutated';
  dirty.sources[0].text = '';
  assert.equal(qualifyNativeDraft(clean).status, 'equivalent');
  assert.throws(() => qualifyNativeDraft(dirty));
  assert.equal(qualifyNativeDraft(renderNativeDraft()).status, 'equivalent');
});

test('native: compiled scenario extraction preserves quotes, slashes and multiline text', async () => {
  const { renderNativeDraft, extractNativeDraft } = await api();
  const draft = renderNativeDraft();
  const literal = 'A "quoted" \\path\nSecond line.\n';
  editCaseField(draft, 'given', literal);
  const extracted = extractNativeDraft(draft);
  assert.equal(extracted.expectations.contracts[0].requirements[0].cases[0].given, literal);
});

test('native: admission and lexical extraction read each caller-supplied source value once', async () => {
  const { renderNativeDraft, qualifyNativeDraft } = await api();
  const draft = renderNativeDraft();
  const content = draft.sources.find(source => source.text.includes('@contract kit-conformance-contract\n'));
  const counts = { path: 0, text: 0 };
  for (const key of Object.keys(counts)) {
    const value = content[key];
    Object.defineProperty(content, key, { enumerable: true, get() {
      assert.equal(++counts[key], 1, `source ${key} was read more than once`);
      return value;
    } });
  }
  assert.equal(qualifyNativeDraft(draft).status, 'equivalent');
  assert.deepEqual(counts, { path: 1, text: 1 });
});

test('native: materialization preserves refusal of noncanonical fields and object types', async () => {
  const { renderNativeDraft, qualifyNativeDraft } = await api();
  class SourceRecord {}
  class SourceList extends Array {}
  const controls = [
    draft => { draft.sources.extra = 'unexpected'; },
    draft => { draft[Symbol('extra')] = true; },
    draft => { draft.sources[0][Symbol('extra')] = true; },
    draft => { Object.setPrototypeOf(draft.sources[0], SourceRecord.prototype); },
    draft => { Object.setPrototypeOf(draft.sources, SourceList.prototype); },
    draft => { Object.setPrototypeOf(draft, null); },
    draft => { Object.setPrototypeOf(draft.sources[0], Object.create(Object.prototype)); },
    draft => { Object.setPrototypeOf(draft.sources, Object.create(Array.prototype)); },
    draft => { Object.setPrototypeOf(draft.sources[0], Object.create(Object.prototype)); },
    draft => { Object.setPrototypeOf(draft.sources, Object.create(Array.prototype)); },
  ];
  assert.equal(qualifyNativeDraft(renderNativeDraft()).status, 'equivalent');
  for (const change of controls) {
    const draft = renderNativeDraft();
    change(draft);
    assert.throws(() => qualifyNativeDraft(draft), /native representation/);
  }
});
