import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalogue, preset } from '../plugins/ia/scripts/lib/catalogue.mjs';
import { DEFAULT_KITS_DIR, findKit, kitBindings, kitChecks, readDescriptor } from '../plugins/ia/scripts/lib/kit.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const anchors = read('.ia/src/agent-specs.ia');
const location = name => 'docs/guide/agent/' + name + '.md';
const guide = read(location(preset));

test('each public name has a native specification and a linked body', () => {
  assert.equal(new Set(catalogue.map(k => k.name)).size, 9);
  for (const { name } of [...catalogue, { name: preset }]) {
    assert.ok(anchors.includes('@spec public-' + name + '-implementation\n'));
    assert.ok(anchors.includes('source "' + location(name) + '"'));
    if (name !== preset) assert.ok(guide.includes('(' + name + '.md)'));
  }
});

for (const { name, id } of catalogue) test(name + ' spec matches published interfaces', () => {
  const kit = findKit(name, DEFAULT_KITS_DIR);
  const spec = read(location(name));
  assert.equal(kit.id, id);
  assert.ok(spec.includes('`' + id + '` at `' + kit.version + '`'));
  assert.ok(spec.includes(readDescriptor(kit.dir).distribution));
  const templatePath = spec.match(/\((?:\.\.\/){3}(kits\/[^)]+\/records\/result\.ia)\)/)[1];
  assert.ok(templatePath.startsWith('kits/' + id.split('/')[1].slice(0, -4) + '/'));
  const template = read(templatePath);
  for (const field of [/@template [\w-]+/, /filename "([^"]+)"/, /parameters \[([^\]]+)\]/]) {
    const match = template.match(field);
    assert.ok(spec.includes('`' + (match[1] ?? match[0]) + '`'));
  }
  const routes = Object.entries(kitBindings(kit).recommend).map(([key, row]) =>
    '| `' + key + '` | `' + row.capability + '` | ' + (row.profile ?? 'Workspace default') + ' |');
  const checks = Object.entries(kitChecks(kit).checks).map(([key, row]) =>
    '| `' + key + '` | ' + row.cwd + ' | ' + row.timeout + ' | `' + JSON.stringify(row.argv) + '` |');
  assert.deepEqual(spec.split(/\r?\n/).filter(line => line.startsWith('| `')), [...routes, ...checks]);
  for (const section of ['**Owns**', '**Process.**', '**Acceptance.**', '## Execution sequence', '## Automatic entry points'])
    assert.ok(spec.includes(section), name + ' needs ' + section);
});
