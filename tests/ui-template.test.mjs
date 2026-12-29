import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';

function asset(kind) {
  const path = new URL(`../kits/ia-design-base/assets/ui-template.${kind}.json`, import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8'));
}

const validate = new Ajv2020({ allowUnionTypes: true }).compile(asset('schema'));
const example = asset('example');

test('the offline host example validates and rejects unknown surface tokens', () => {
  assert.ok(validate(example), JSON.stringify(validate.errors));
  assert.equal(validate({ ...example, tokens: { ...example.tokens, surface: 'invented' } }), false);
});

const placements = {
  slot: slot => ({ ...example, slots: [slot] }),
  table: slot => ({
    ...example,
    body: {
      arrangement: 'data-table',
      columns: [{ key: 'a', label: 'A', origin: slot.origin }],
      rows: [{ rowId: 'row', standing: 'unmarked', cells: { a: slot } }],
    },
  }),
  matrix: slot => ({
    ...example,
    body: {
      arrangement: 'comparison-matrix',
      subjects: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      criteria: [{ id: 'status', label: 'Status', cells: { a: slot, b: example.slots[0] } }],
    },
  }),
};

for (const [name, place] of Object.entries(placements)) {
  test(`bundled workbench slot constraints apply in ${name}`, () => {
    const slot = example.slots[0];
    const record = { ...slot, origin: 'record-sourced', fieldPath: 'status' };
    assert.ok(validate(place(record)), JSON.stringify(validate.errors));
    assert.equal(validate(place({ ...slot, availability: 'withheld', value: 'hidden' })), false);
    assert.equal(validate(place({ ...slot, origin: 'record-sourced' })), false);
    for (const extra of [{ edit: 'number' }, { itemView: { word: 'part', source: 'parts' } }, { items: ['one'] }]) {
      assert.equal(validate(place({ ...record, ...extra })), false, JSON.stringify(extra));
    }
  });
}
