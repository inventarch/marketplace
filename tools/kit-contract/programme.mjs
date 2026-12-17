// Local development evaluator for the separate REQ-KACP-01 programme audit.
import { readFileSync } from 'node:fs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && value.trim().length > 0;
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const names = value => Array.isArray(value) && value.every(name) && new Set(value).size === value.length;
const onlyKeys = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
// Scope and completeness are shared. A second set of role-defining fields makes an input ambiguous.
const authorityFields = ['profile', 'prerequisites', 'inventory', 'priority', 'firstGroupLowerings'];
const observationFields = ['qualifications', 'completions'];
const hasFields = (value, fields) => fields.every(key => Object.hasOwn(value, key));
const unsupportedNumber = Symbol('outside the integer profile');

function document(text) {
  if (typeof text !== 'string') return null;
  let value;
  try {
    value = JSON.parse(text, (_key, parsed, context) => {
      if (typeof parsed !== 'number') return parsed;
      return Number.isSafeInteger(parsed) && /^-?\d+$/.test(context.source) ? parsed : unsupportedNumber;
    });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return null;
    throw error;
  }
  if (!object(value) || value.complete !== true || !name(value.scope)) return null;

  // JSON.parse checks the grammar, but keeps only the last occurrence of a key.
  const objects = [];
  for (const [token, colon] of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      const keys = objects.at(-1);
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return value;
}

// Validate the owner's dependency and priority graph independently of the register order.
function admitsSchedule(obligations, prerequisites, priority) {
  const successors = new Map();
  const incoming = new Map();
  for (const id of obligations.keys()) {
    successors.set(id, []);
    incoming.set(id, 0);
  }
  function precedes(earlier, later) {
    successors.get(earlier).push(later);
    incoming.set(later, incoming.get(later) + 1);
  }
  for (const item of obligations.values()) {
    for (const dep of item.dependencies) {
      if (prerequisites.includes(dep)) continue;
      if (!obligations.has(dep)) return false;
      precedes(dep, item.id);
    }
  }
  for (let i = 1; i < priority.length; i++) precedes(priority[i - 1], priority[i]);
  const ready = [...incoming.keys()].filter(id => incoming.get(id) === 0);
  for (const id of ready) {
    for (const next of successors.get(id)) {
      const remaining = incoming.get(next) - 1;
      incoming.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }
  return ready.length === obligations.size;
}

function readAuthority(text) {
  const doc = document(text);
  if (!onlyKeys(doc, ['scope', 'complete', ...authorityFields])
    || doc.profile !== 'kacp-01/v1' || !onlyKeys(doc.prerequisites, ['contract', 'checker'])
    || !Array.isArray(doc.inventory) || !Array.isArray(doc.firstGroupLowerings) || !names(doc.priority)) return null;
  const prerequisites = [doc.prerequisites.contract, doc.prerequisites.checker];
  if (!names(prerequisites)) return null;
  const obligations = new Map();
  const common = ['id', 'criterion', 'revision', 'dependencies'];
  function add(row, kind) {
    if (!name(row.id) || !name(row.criterion) || !name(row.revision) || !names(row.dependencies)
      || obligations.has(row.id) || prerequisites.includes(row.id)) return false;
    obligations.set(row.id, { ...row, kind });
    return true;
  }
  for (const kit of doc.inventory) {
    if (!onlyKeys(kit, [...common, 'visibility', 'form']) || !['public', 'proprietary'].includes(kit.visibility)
      || !['hosted', 'source-package', 'in-host'].includes(kit.form) || !add(kit, 'migration')) return null;
  }
  if (!doc.priority.every(id => obligations.has(id))) return null;
  for (const task of doc.firstGroupLowerings) {
    if (!onlyKeys(task, [...common, 'kit']) || obligations.get(task.kit)?.form !== 'source-package'
      || !add(task, 'native-lowering')) return null;
  }
  if (!admitsSchedule(obligations, prerequisites, doc.priority)) return null;
  return { scope: doc.scope, prerequisites, obligations, priority: doc.priority };
}

function readRegister(text, scope) {
  const doc = document(text);
  if (doc?.scope !== scope || !Array.isArray(doc.entries)
    || hasFields(doc, observationFields) || hasFields(doc, authorityFields)) return null;
  const entries = new Map();
  for (const row of doc.entries) {
    if (!object(row) || !name(row.id) || entries.has(row.id) || !positiveInteger(row.group)
      || !names(row.dependencies) || !['open', 'complete'].includes(row.status)) return null;
    for (const field of ['kind', 'kit', 'owner', 'issue', 'revision', 'criterion']) {
      if (Object.hasOwn(row, field) && typeof row[field] !== 'string') return null;
    }
    entries.set(row.id, { ...row, position: entries.size });
  }
  return entries;
}

function tuple(subject, revision, criterion) {
  return JSON.stringify([subject, revision, criterion]);
}

function readObservations(text, scope) {
  const doc = document(text);
  if (doc?.scope !== scope || !Array.isArray(doc.qualifications) || !Array.isArray(doc.completions)
    || Object.hasOwn(doc, 'entries') || hasFields(doc, authorityFields)) return null;
  const qualifications = new Map();
  for (const row of doc.qualifications) {
    if (!object(row) || !name(row.id) || qualifications.has(row.id) || !positiveInteger(row.order)
      || !['qualified', 'refused'].includes(row.verdict)) return null;
    qualifications.set(row.id, row);
  }
  const records = new Set();
  const completions = new Map();
  for (const row of doc.completions) {
    if (!object(row) || ![row.subject, row.revision, row.criterion, row.record, row.authorRun, row.verifierRun, row.verifier].every(name)
      || records.has(row.record) || !positiveInteger(row.order) || !['verified', 'refused'].includes(row.verdict)) return null;
    records.add(row.record);
    const key = tuple(row.subject, row.revision, row.criterion);
    if (!completions.has(key)) completions.set(key, []);
    completions.get(key).push(row);
  }
  return { qualifications, completions };
}

function result(scope, standing, completion, findings, evidence) {
  return { context: 'programme-audit', scope, candidateConformance: 'not-evaluated', standing, completion, findings, evidence };
}

function invalidInput(scope, label) {
  return result(scope, 'unresolved', 'unestablished', [{ code: 'input', subject: label }], []);
}

function reconcile(policy, entries, observations) {
  let standing = 'satisfied';
  const findings = new Map();
  const evidence = [];
  const completionOrders = new Map();
  function finding(disposition, code, subject, related) {
    if (standing !== 'violated') standing = disposition;
    const detail = related === undefined ? { code, subject } : { code, subject, related };
    findings.set(JSON.stringify([subject, code, related]), detail);
  }
  const violated = (...args) => finding('violated', ...args);
  const unresolved = (...args) => finding('unresolved', ...args);

  for (const item of policy.obligations.values()) {
    if (!entries.has(item.id)) violated(item.kind === 'migration' ? 'missing-entry' : 'missing-lowering', item.id);
  }
  let precedingPriority;
  for (const id of policy.priority) {
    const row = entries.get(id);
    if (!row) continue;
    if (precedingPriority && precedingPriority.position > row.position) violated('priority-order', id, precedingPriority.id);
    precedingPriority = row;
  }
  let previousGroup = 0;
  for (const row of entries.values()) {
    const item = policy.obligations.get(row.id);
    if (!item) {
      violated('unexpected-entry', 'register');
      continue;
    }
    if ((!previousGroup && row.group !== 1) || row.group < previousGroup) violated('group-order', row.id);
    previousGroup = row.group;
    if (row.kind !== item.kind) violated('entry-kind', row.id);
    for (const field of ['owner', 'issue']) if (!name(row[field])) violated(field, row.id);
    for (const field of ['revision', 'criterion']) if (row[field] !== item[field]) violated(field, row.id);
    if (item.kind === 'native-lowering') {
      if (row.kit !== item.kit) violated('lowering-kit', row.id);
      if (row.group !== 1) violated('first-group', row.id);
      if (row.status === 'open') unresolved('lowering-open', row.id);
    }
    const dependencies = new Set(row.dependencies);
    for (const id of [...policy.prerequisites, ...item.dependencies]) {
      if (!dependencies.has(id)) violated('required-dependency', row.id, id);
    }
    for (const id of dependencies) {
      if (policy.prerequisites.includes(id)) continue;
      if (!policy.obligations.has(id)) violated('unknown-dependency', row.id);
      else if (entries.has(id) && entries.get(id).position >= row.position) violated('dependency-order', row.id, id);
    }

    if (row.status !== 'complete' || row.kind !== item.kind || row.revision !== item.revision || row.criterion !== item.criterion
      || (item.kind === 'native-lowering' && row.kit !== item.kit)) continue;
    const matches = observations.completions.get(tuple(item.id, item.revision, item.criterion)) ?? [];
    const authorRuns = new Set(matches.map(proof => proof.authorRun));
    if (matches.some(proof => proof.verdict === 'refused' && !authorRuns.has(proof.verifierRun))) {
      violated('completion-refused', row.id);
    } else if (matches.some(proof => authorRuns.has(proof.verifierRun))) {
      unresolved('review-independence', row.id);
    } else if (!matches.length || matches.some(proof => proof.order !== matches[0].order)) {
      unresolved('completion-evidence', row.id);
    } else {
      completionOrders.set(row.id, matches[0].order);
      for (const proof of matches) evidence.push({ subject: row.id, record: proof.record });
    }
  }

  // Schedule position is a plan. Compare independently observed event order for each completion.
  for (const row of entries.values()) {
    const item = policy.obligations.get(row.id);
    if (!item || row.status !== 'complete') continue;
    const order = completionOrders.get(row.id);
    for (const id of policy.prerequisites) {
      const qualification = observations.qualifications.get(id);
      if (!qualification) unresolved('prerequisite-evidence', row.id, id);
      else if (qualification.verdict === 'refused') violated('prerequisite-refused', row.id, id);
      else if (order !== undefined && qualification.order >= order) violated('prerequisite-order', row.id, id);
    }
    for (const id of new Set([...item.dependencies, ...row.dependencies])) {
      if (!policy.obligations.has(id) || !entries.has(id)) continue;
      if (entries.get(id).status === 'open') violated('dependency-open', row.id, id);
      else if (order !== undefined && completionOrders.get(id) >= order) violated('dependency-order', row.id, id);
    }
  }
  let completion = 'unestablished';
  if (standing === 'satisfied') {
    if (entries.size === 0) completion = 'empty';
    else completion = entries.size === completionOrders.size ? 'evidenced' : 'open';
  }
  const orderedFindings = [...findings.keys()].sort().map(key => findings.get(key));
  return result(policy.scope, standing, completion, orderedFindings, evidence);
}

export function auditProgramme(authorityText, registerText, observationsText) {
  const policy = readAuthority(authorityText);
  if (!policy) return invalidInput(null, 'authority');
  const entries = readRegister(registerText, policy.scope);
  if (!entries) return invalidInput(policy.scope, 'register');
  const observations = readObservations(observationsText, policy.scope);
  if (!observations) return invalidInput(policy.scope, 'observations');
  return reconcile(policy, entries, observations);
}

function localText(path) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  } catch {
    return undefined;
  }
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  const audit = paths.length === 3 ? auditProgramme(...paths.map(localText)) : invalidInput(null, 'arguments');
  process.stdout.write(JSON.stringify(audit) + '\n');
  process.exitCode = { satisfied: 0, violated: 1, unresolved: 2 }[audit.standing];
}
