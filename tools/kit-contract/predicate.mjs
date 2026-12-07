// Development evaluator for REQ-KACI-01. Both inputs are inert JSON documents.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const operands = new Map([
  ['field-equality', ['field', 'expected']],
  ['identifier-pattern', ['field', 'pattern']],
  ['membership', ['field', 'allowed']],
  ['cardinality', ['collection', 'min', 'max']],
  ['required-presence', ['collection', 'item']],
  ['forbidden-presence', ['collection', 'item']],
  ['reference', ['name', 'target']],
  ['composition', ['systems', 'sources']],
]);
const collections = new Set(['records', 'assets', 'systems', 'sources', 'targets']);
const invalidNumber = Symbol('number outside the local profile');
const dictionary = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && value.length > 0;
const scalar = value => value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value);
const bound = value => Number.isSafeInteger(value) && value >= 0;
const setOf = validate => value => Array.isArray(value) && value.every(validate) && new Set(value).size === value.length;
const names = setOf(name);
const scalars = setOf(scalar);

class Unresolved extends Error {
  constructor(input) {
    super('Unresolved predicate input');
    this.input = input;
  }
}

function requireValue(value, validate, path) {
  if (!validate(value)) throw new Unresolved(path);
  return value;
}

function member(object, key, validate, parent) {
  const path = [...parent, key];
  if (!Object.hasOwn(object, key)) throw new Unresolved(path);
  return requireValue(object[key], validate, path);
}

// JSON.parse validates syntax but discards earlier entries with the same name.
// On valid JSON these tokens distinguish names from string contents at every object level.
function rejectDuplicateKeys(text, path) {
  const objects = [];
  for (const [token, separator] of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (separator) {
      const key = JSON.parse(token.slice(0, -separator.length));
      const keys = objects.at(-1);
      if (keys.has(key)) throw new Unresolved(path);
      keys.add(key);
    }
  }
}

function document(text, label) {
  const path = [label];
  if (typeof text !== 'string') throw new Unresolved(path);
  let value;
  try {
    value = JSON.parse(text, (_key, parsed, context) => {
      if (typeof parsed !== 'number') return parsed;
      // Preserve unsupported numeric spellings until the selected operand is inspected.
      return Number.isSafeInteger(parsed) && /^-?\d+$/.test(context.source) ? parsed : invalidNumber;
    });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) throw new Unresolved(path);
    throw error;
  }
  requireValue(value, dictionary, path);
  rejectDuplicateKeys(text, path);
  return value;
}

function matches(rule, observations) {
  const operand = (key, validate) => member(rule, key, validate, ['rule']);
  operand('profile', value => value === 'kaci-01/v1');
  const predicate = operand('predicate', value => operands.has(value));
  const supported = ['profile', 'predicate', 'scope', ...operands.get(predicate)];
  for (const key of Object.keys(rule)) {
    if (!supported.includes(key)) throw new Unresolved(['rule', key]);
  }
  const scopeName = operand('scope', name);
  const scopes = member(observations, 'scopes', dictionary, ['observations']);
  const scope = member(scopes, scopeName, dictionary, ['observations', 'scopes']);
  const observed = (key, validate) => member(scope, key, validate, ['scope']);
  observed('complete', value => value === true);

  function field(validate) {
    const key = operand('field', name);
    return member(observed('fields', dictionary), key, validate, ['scope', 'fields']);
  }

  switch (predicate) {
    case 'field-equality':
      return field(scalar) === operand('expected', scalar);
    case 'identifier-pattern': {
      operand('pattern', value => value === 'lower-kebab');
      return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(field(value => typeof value === 'string'));
    }
    case 'membership': {
      const allowed = operand('allowed', scalars);
      return allowed.includes(field(scalar));
    }
    case 'cardinality': {
      const collection = operand('collection', value => collections.has(value));
      const min = operand('min', bound);
      const max = operand('max', value => bound(value) && value >= min);
      const count = observed(collection, names).length;
      return count >= min && count <= max;
    }
    case 'required-presence':
    case 'forbidden-presence': {
      const collection = operand('collection', value => value === 'records' || value === 'assets');
      const item = operand('item', name);
      const present = observed(collection, names).includes(item);
      return predicate === 'required-presence' ? present : !present;
    }
    case 'reference': {
      const key = operand('name', name);
      const expected = operand('target', name);
      const actual = member(observed('references', dictionary), key, name, ['scope', 'references']);
      const targets = observed('targets', names);
      return actual === expected && targets.includes(actual);
    }
    case 'composition': {
      const requiredSystems = operand('systems', names);
      const requiredSources = operand('sources', names);
      const systems = new Set(observed('systems', names));
      const sources = new Set(observed('sources', names));
      const targets = new Set(observed('targets', names));
      const references = observed('references', dictionary);
      const referents = Object.entries(references).map(([key, value]) => {
        requireValue(key, name, ['scope', 'references', key]);
        return requireValue(value, name, ['scope', 'references', key]);
      });
      return requiredSystems.every(item => systems.has(item))
        && requiredSources.every(item => sources.has(item))
        && referents.every(item => targets.has(item));
    }
    default:
      throw new Unresolved(['rule', 'predicate']);
  }
}

export function evaluatePredicate(ruleText, observationsText) {
  try {
    const rule = document(ruleText, 'rule');
    const observations = document(observationsText, 'observations');
    return { standing: matches(rule, observations) ? 'satisfied' : 'violated' };
  } catch (error) {
    if (error instanceof Unresolved) return { standing: 'unresolved', input: error.input };
    throw error;
  }
}

function readDocument(path) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  } catch {
    return undefined;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [rule, observations] = process.argv.slice(2);
  const result = process.argv.length === 4
    ? evaluatePredicate(readDocument(rule), readDocument(observations))
    : { standing: 'unresolved', input: ['arguments'] };
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = { satisfied: 0, violated: 1, unresolved: 2 }[result.standing];
}
