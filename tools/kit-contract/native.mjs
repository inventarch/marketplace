// Isolated representation qualification. No runtime evaluator, installation or publication.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EditorSnapshot } from '@inventarch/db/editor';
import { verifyArchive } from '@inventarch/distribution/archive';
import { KERNEL_SOURCES, parse } from '@inventarch/language';

const pins = Object.freeze({
  expectations: '99a2bbc49c2575b42ef2d4522d572955af3e1332db54fc87861dbc7e6f726c1e',
  context: 'c6278e3d61f2773759b176e562b01eee4565ff67098d0ef30c453180f98a6d1d',
  manifest: '8e90731ed1d7a5e11fede4a0de97a8ba649f34a5c8c57b7fa1c673a10ca1602f',
  archive: 'c7f34843359616b7e9c4677d773fea80c8d3fd22f3bb05e29b12a2d66a97e367',
});
const owners = ['ia-authoring-record', 'ia-authoring-exec'];
const contextName = 'kit-contract-normative-context';
const authored = { placement: { kind: 'authored', band: 100, reach: '' }, provenance: 'workspace' };
const floor = { placement: { kind: 'floor', band: 10, reach: '' }, provenance: 'bootstrap' };
const adopted = { placement: { kind: 'adopted', band: 90, reach: '' }, provenance: 'methodology' };
const q = JSON.stringify;
const clone = value => structuredClone(value);
const decode = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const hash = text => createHash('sha256').update(text).digest('hex');
let languageSources;

function frozenOracle() {
  const read = (file, pin) => {
    const text = decode(readFileSync(new URL(`../../docs/kit-contract/${file}`, import.meta.url))).replace(/\r\n/g, '\n');
    assert.equal(hash(text), pin, `native expectation oracle pin differs: ${file}`);
    return text;
  };
  return { expectations: JSON.parse(read('expectations.json', pins.expectations)), context: read('context.md', pins.context) };
}

function baseSources() {
  if (languageSources) return languageSources;
  for (const name of ['cli', 'db', 'language', 'graph', 'compliance', 'distribution']) {
    const pkg = JSON.parse(readFileSync(new URL(`../../node_modules/@inventarch/${name}/package.json`, import.meta.url), 'utf8'));
    assert.equal(pkg.version, '3.11.0', `native library pin differs: ${name}`);
  }
  const selection = JSON.parse(readFileSync(new URL('../../node_modules/@inventarch/cli/assets/base.json', import.meta.url), 'utf8'));
  assert.deepEqual(selection, { id: 'inventarch/language', version: '3.4.0', archive: pins.archive, manifest: pins.manifest }, 'native CLI language selection differs');
  const archive = verifyArchive(readFileSync(new URL(`../../node_modules/@inventarch/cli/assets/base/${pins.archive}.ia.tgz`, import.meta.url)), pins.archive);
  assert.equal(archive.manifest.id, 'inventarch/language', 'native language identity differs');
  assert.equal(archive.manifest.version, '3.4.0', 'native language version differs');
  assert.equal(archive.manifestDigest, pins.manifest, 'native language manifest digest differs');
  languageSources = [
    ...KERNEL_SOURCES.map(source => ({ ...source, location: floor })),
    ...archive.manifest.files.filter(file => file.role === 'source').map(file => ({ path: `.ia/pinned-base/${pins.archive}/${file.path}`, text: decode(archive.files.get(file.path)), location: adopted })),
  ];
  return languageSources;
}

function ownerSource(owner) {
  return `#! ia 1.0\n\n@system ${owner}\n  provider "local"\n  version "0.1.0"\n  describes "Isolated expectation representation draft; no installed ownership or execution authority."\n  steward @agent ${owner}-draft-steward\n  requires\n    - agent-system\n    - compliance-system\n    - governance-system\n    - work-system\n\n@agent ${owner}-draft-steward\n  meaning\n    says "Reviews this isolated representation draft only."\n    answers "Who reviews the isolated draft scaffold?"\n  governance\n    applies [contract, case, spec, law]\n\n@law ${owner}-draft-boundary\n  meaning\n    says "Inert admission scaffold for the isolated representation experiment, not an installed rule or qualified contract application."\n    answers "What is this synthetic binding target for?"\n  governance\n    severity advisory\n    requires "Retain the distinction between isolated representation and behavioral qualification."\n  subject\n    subject-word contract\n    subject-kind contract\n`;
}

// This canonical profile is deliberately narrower than all valid IA formatting.
function renderData(expectations, context) {
  const sources = owners.map(owner => ({ path: `.ia/src/systems/${owner}/system.ia`, text: ownerSource(owner) }));
  sources.push({ path: '.ia/src/kit-contract-context.ia', text: `#! ia 1.0\n\n@spec ${contextName}\n  meaning\n    says ${q(context)}\n    answers "What complete context accompanies the isolated expectation draft?"\n  work\n    title "Frozen kit-contract normative context"\n    status draft\n` });
  const companion = { format: expectations.format, standing: expectations.standing, requirements: {}, cases: {} };
  for (const [index, contract] of expectations.contracts.entries()) {
    assert.ok(owners.includes(contract.owner), 'native expectation owner is outside the isolated profile');
    const lines = ['#! ia 1.0', '', `@contract ${contract.id}`, `  version ${q(contract.version)}`, '  meaning', `    says ${q(contract.says)}`, '    answers "What expectations does this isolated draft retain?"', '  invariants'];
    for (const requirement of contract.requirements) {
      lines.push(`    ${requirement.id} ${q(requirement.says)}`);
      companion.requirements[`${contract.id}#${requirement.id}`] = clone(requirement.check);
    }
    lines.push('  relationships', `    governs @law ${contract.owner}-draft-boundary`, `    cites @agent ${contract.owner}-draft-steward`);
    for (const requirement of contract.requirements) for (const example of requirement.cases) {
      const annotations = {};
      for (const key of ['grammarCase', 'variantId']) if (Object.hasOwn(example, key)) annotations[key] = example[key];
      companion.cases[example.id] = annotations;
      lines.push('', `@case ${example.id}`, '  meaning', '    says "Retains one frozen expectation; its behavior is not evaluated here."', '    answers "What scenario must later qualification evaluate?"', '  scenario', `    kind ${example.kind}`);
      for (const field of ['given', 'request', 'expected', 'evaluator']) lines.push(`    ${field} ${q(example[field])}`);
      lines.push('  relationships', `    implements @contract ${contract.id}#${requirement.id}`);
    }
    sources.push({ path: `.ia/src/systems/${contract.owner}/records/${String(index + 1).padStart(2, '0')}-${contract.id}.ia`, text: `${lines.join('\n')}\n` });
  }
  return { sources, companion };
}

export function renderNativeDraft() {
  const oracle = frozenOracle();
  return renderData(oracle.expectations, oracle.context);
}

function admittedSourceRecords(sources) {
  const records = new Map();
  for (const source of sources) {
    const result = parse(source.text, source.path);
    assert.equal(result.diagnostics.length, 0, 'native representation source failed to parse');
    for (const record of result.ast.records) {
      records.set(source.path + ':' + record.span.line, record);
    }
  }
  return records;
}

// The IA compiler normalizes physical line feeds encoded as JSON escapes and literal backslash-n
// to the same text. Read their distinct token spellings from the identical admitted source.
function sourceText(record, originals, section, key, compiledText) {
  const original = originals.get(record.source.path + ':' + record.source.line);
  assert.ok(original && original.name === record.name && original.discriminator === record.discriminator,
    'native representation record must match its admitted source');
  const groups = section === 'head' ? [original.head] : original.sections.filter(s => s.name === section).map(s => s.children);
  assert.equal(groups.length, 1, 'native representation source section cardinality');
  const fields = groups[0].filter(field => field.key === key);
  assert.equal(fields.length, 1, 'native representation source field cardinality');
  const value = fields[0].value;
  assert.equal(value.text, compiledText, 'native representation token must match the compiled field');
  if (value.kind === 'scalar') return value.text;
  assert.equal(value.kind, 'string', 'native representation expects a canonical quoted string');
  return JSON.parse(value.raw);
}

function textField(record, originals, section, key) {
  const sections = section === 'head' ? [{ fields: record.head }] : record.sections.filter(item => item.name === section);
  assert.equal(sections.length, 1, 'native representation section cardinality');
  const fields = sections[0].fields.filter(item => item.key === key);
  assert.equal(fields.length, 1, 'native representation field cardinality');
  return sourceText(record, originals, section, key, fields[0].value.text);
}

function assertCanonicalShape(value, prototype, keys) {
  assert.ok(value && Object.getPrototypeOf(value) === prototype, 'native representation object shape');
  const fields = Reflect.ownKeys(value).filter(key => Object.prototype.propertyIsEnumerable.call(value, key));
  assert.deepEqual(new Set(fields), new Set(keys), 'native representation must retain exactly its canonical fields');
}

export function extractNativeDraft(draft) {
  assertCanonicalShape(draft, Object.prototype, ['companion', 'sources']);
  const { sources: inputSources, companion } = draft;
  assert.ok(Array.isArray(inputSources) && companion, 'native representation draft shape');
  assertCanonicalShape(inputSources, Array.prototype, Array.from({ length: inputSources.length }, (_, index) => String(index)));
  const paths = new Set();
  const authoredSources = inputSources.map(source => {
    assertCanonicalShape(source, Object.prototype, ['path', 'text']);
    const { path, text } = source;
    assert.ok(typeof path === 'string' && /^\.ia\/src\/[a-z0-9/.-]+\.ia$/.test(path) && !path.split('/').includes('..'), 'native representation path');
    assert.ok(!paths.has(path), 'native representation duplicate source');
    assert.equal(typeof text, 'string', 'native representation source text');
    paths.add(path);
    return { path, text, location: authored };
  });
  const base = baseSources();
  assert.ok(base.every(source => !paths.has(source.path)), 'native representation cannot replace the pinned language');
  const sources = [...base, ...authoredSources].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const reader = new EditorSnapshot({ root: process.cwd(), sources, folders: [], floorOrigin: 'embedded', fingerprint: pins.archive });
  try {
    const view = reader.inspect();
    assert.deepEqual(reader.report.findings.filter(finding => finding.severity === 'error'), [], 'native admission errors');
    assert.equal(view.unadmitted.length, 0, 'native admission left unadmitted occurrences');
    const originals = admittedSourceRecords(authoredSources);
    const order = new Map(authoredSources.map((source, index) => [source.path, index]));
    const snapshot = reader.snapshot();
    const records = snapshot.records.filter(record => paths.has(record.source.path)).sort((a, b) => order.get(a.source.path) - order.get(b.source.path) || a.source.line - b.source.line);
    const membership = new Map(snapshot.membership.map(row => [row.identity, row.root]));
    const contentOwner = record => {
      const root = membership.get(record.identity);
      const owner = owners.find(name => root === `.ia/src/systems/${name}`);
      assert.ok(owner, 'native content owner requires an admitted system seat');
      assert.ok(records.some(item => item.discriminator === 'system' && item.name === owner), 'native content system declaration must admit');
      return owner;
    };
    const contexts = records.filter(record => record.discriminator === 'spec' && record.name === contextName);
    assert.equal(contexts.length, 1, 'native normative context cardinality');
    const context = textField(contexts[0], originals, 'meaning', 'says');
    const contracts = records.filter(record => record.discriminator === 'contract');
    const byIdentity = new Map();
    const expectations = { format: companion.format, standing: companion.standing, contracts: contracts.map(record => {
      assert.equal(record.system, 'compliance-system', 'native contract vocabulary owner must remain public compliance-system');
      const contract = { kind: 'contract', id: record.name, says: textField(record, originals, 'meaning', 'says'), owner: contentOwner(record), version: textField(record, originals, 'head', 'version'), requirements: record.requirements.map(requirement => {
        assert.equal(requirement.kind, 'invariants', 'native expectation requirement kind');
        assert.equal(requirement.condition, undefined, 'native expectation cannot add a condition');
        const check = companion.requirements[`${record.name}#${requirement.id}`];
        assert.ok(check, 'native companion missing requirement check');
        return { id: requirement.id, says: sourceText(record, originals, 'invariants', requirement.id, requirement.text), cases: [], check: clone(check) };
      }) };
      byIdentity.set(record.identity, contract);
      return contract;
    }) };
    for (const record of records.filter(item => item.discriminator === 'case')) {
      const bindings = view.graph.out.get(record.identity)?.get('implement') ?? [];
      assert.equal(bindings.length, 1, 'native case binding cardinality');
      const binding = bindings[0];
      assert.equal(binding.condition, undefined, 'native case binding cannot be conditional');
      const contract = byIdentity.get(binding.to);
      assert.ok(contract, 'native case binding must resolve to an extracted contract');
      const requirements = contract.requirements.filter(item => item.id === binding.fragment);
      assert.equal(requirements.length, 1, 'native case requirement binding must resolve exactly');
      assert.equal(record.system, 'compliance-system', 'native case vocabulary owner must remain public compliance-system');
      assert.equal(contentOwner(record), contract.owner, 'native case content owner must match its contract');
      const annotation = companion.cases[record.name];
      assert.ok(annotation, 'native companion missing case annotation entry');
      const example = { id: record.name, kind: textField(record, originals, 'scenario', 'kind') };
      for (const key of ['grammarCase', 'variantId']) if (Object.hasOwn(annotation, key)) example[key] = annotation[key];
      for (const key of ['given', 'request', 'expected', 'evaluator']) example[key] = textField(record, originals, 'scenario', key);
      requirements[0].cases.push(example);
    }
    // Comparison covers all scaffold/ignored fields too. This reconstruction reads no oracle.
    const materialized = { sources: authoredSources.map(({ path, text }) => ({ path, text })), companion };
    assert.deepEqual(materialized, renderData(expectations, context), 'native representation or companion differs from the canonical isolated profile');
    return { expectations, context, nativeRevision: reader.revision };
  } finally { reader.close(); }
}

export function qualifyNativeDraft(draft) {
  const oracle = frozenOracle();
  const extracted = extractNativeDraft(draft);
  assert.deepEqual(extracted.expectations, oracle.expectations, 'native expectation representation differs from the frozen oracle');
  assert.equal(extracted.context, oracle.context, 'native context differs from the frozen oracle');
  return {
    status: 'equivalent', behavior: 'not-evaluated', nativeRevision: extracted.nativeRevision,
    counts: { contracts: extracted.expectations.contracts.length, requirements: extracted.expectations.contracts.flatMap(c => c.requirements).length, cases: extracted.expectations.contracts.flatMap(c => c.requirements.flatMap(r => r.cases)).length },
    pins: { ...pins },
  };
}
