import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { repinOp } from '../scripts/lib/kit-ops.mjs';
import { runMethodCheck } from '../scripts/lib/method-check.mjs';
import { canonicalMethod, methodDigest } from '../scripts/lib/method-json.mjs';
import { assembleMethodPacket, verifyMethodPacket } from '../scripts/lib/method-packet.mjs';
import { previewMethodRebind, readMethodPin, writeMethodPin } from '../scripts/lib/method-pin.mjs';
import { readPin, writePin } from '../scripts/lib/pin.mjs';

const digest = 'a'.repeat(64), other = 'b'.repeat(64);
const system = 'floor/definition/system/example', workspace = 'workspace-system/definition/workspace/consumer';
const cap = 'agent-composition-system/definition/capability/operate', playbook = 'governance-system/definition/procedure/operate';
function fixture() {
  const records = [
    { identity: cap, discriminator: 'capability', digest, source: { path: 'kit/cap.ia' }, sections: [] },
    { identity: playbook, discriminator: 'playbook', digest, source: { path: 'kit/playbook.ia' }, cells: [{ phase: 'act', primitive: 'Decision', text: 'Execute the retained procedure.' }], sections: [] },
  ];
  return {
    closure: { manifest: { format: 'inventarch.method-closure/1', closureSha256: digest,
      files: records.map(row => ({ path: row.source.path })), checks: [], capabilities: [{ identity: cap, authoringSystem: system, mode: 'executable', playbooks: [playbook], checks: [] }] }, graph: { records } },
    subject: { identity: workspace, revision: other, systems: [{ identity: system, revision: digest }] }, capability: cap,
  };
}

test('method canonical JSON rejects silent coercions and non-Unicode strings', () => {
  assert.equal(canonicalMethod({ z: 1, a: 'é' }), '{"a":"é","z":1}');
  for (const value of [undefined, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, { a: undefined }, [ , 1], '\ud800', new Date()]) assert.throws(() => canonicalMethod(value));
  const cycle = {}; cycle.self = cycle;
  assert.throws(() => canonicalMethod(cycle));
});

test('packet binds instructions, source provenance, subject and required checks without granting authority', () => {
  const input = fixture(), packet = assembleMethodPacket(input);
  assert.equal(packet.executionState, 'authority-required');
  assert.equal(packet.instructions[0].sourcePath, 'kit/playbook.ia');
  assert.equal(packet.instructions[0].digest, digest);
  assert.equal(verifyMethodPacket(packet), packet);
  assert.throws(() => verifyMethodPacket({ ...packet, requiredChecks: [{ id: 'extra' }] }));
  assert.throws(() => assembleMethodPacket({ ...input, subject: { ...input.subject, identity: 'tenant-123' } }));
  input.closure.graph.records.pop();
  assert.throws(() => assembleMethodPacket(input), /unavailable/);
});

test('inspection-only suppresses instructions and checks; required missing runner refuses', () => {
  const input = fixture();
  input.closure.manifest.capabilities[0].mode = 'inspection-only';
  let packet = assembleMethodPacket(input);
  assert.equal(packet.executionState, 'inspection-only');
  assert.deepEqual(packet.instructions, []);
  assert.deepEqual(packet.requiredChecks, []);
  input.closure.manifest.capabilities[0].mode = 'executable';
  input.closure.manifest.capabilities[0].checks = ['compliance-system/check/gate/required'];
  assert.throws(() => assembleMethodPacket(input), /no retained runner/);
  packet = { ...packet, format: 'inventarch.method-packet/9' };
  assert.throws(() => verifyMethodPacket(packet), /Unsupported packet/);
});

test('method pin CAS preserves history and previews every activity sharing a kit', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'method-pin-test-'));
  try {
    const state = { workspace: { identity: workspace, revision: digest },
      kits: { example: { id: 'example', version: '1.0.0', closureSha256: digest } },
      keys: { 'work.act': { kit: 'example', capability: cap, profile: null }, 'work.plan': { kit: 'example', capability: cap, profile: null } } };
    const first = writeMethodPin(root, state, null);
    const before = readFileSync(join(root, 'binding.json'), 'utf8');
    assert.deepEqual(previewMethodRebind(first, 'example', other).affectedKeys, ['work.act', 'work.plan']);
    assert.throws(() => writeMethodPin(root, state, null), /changed/);
    assert.equal(readFileSync(join(root, 'binding.json'), 'utf8'), before);
    const next = writeMethodPin(root, state, 1);
    assert.equal(next.revision, 2);
    assert.equal(readFileSync(join(root, 'binding.1.json'), 'utf8'), before);
    assert.equal(methodDigest(readMethodPin(root)), methodDigest(next));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a method pin of another repository is refused on every read and before a write', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'method-pin-owner-'))), mine = join(dir, 'mine'), theirs = join(dir, 'theirs');
  try {
    for (const root of [mine, theirs]) mkdirSync(join(root, '.ia', 'src'), { recursive: true });
    const state = root => ({ workspace: { identity: workspace, revision: digest, repositoryRoot: root }, kits: { example: { id: 'example', version: '1.0.0', closureSha256: digest } }, keys: { 'work.act': { kit: 'example', capability: cap, profile: null } } });
    const mismatch = error => error.code === 'IA-CORE-RUN-MISMATCH';
    for (const format of [1, 2, 3, 4]) {
      const pinRoot = join(dir, `pin-${format}`);
      mkdirSync(pinRoot);
      const bytes = JSON.stringify({ ...state(theirs), format, revision: 1, supersedes: null, task: null, ...(format < 4 ? { workspace: { root: theirs } } : {}) });
      writeFileSync(join(pinRoot, 'binding.json'), bytes);
      assert.throws(() => readMethodPin(pinRoot, { workspaceRoot: mine, allowLegacy: true }), mismatch, `format ${format} read`);
      assert.throws(() => readMethodPin(pinRoot, { workspaceRoot: mine }), mismatch, `format ${format} read without a rebind`);
      assert.throws(() => readPin(pinRoot, mine), mismatch, `format ${format} read by the ordinary resolver`);
      assert.equal(readMethodPin(pinRoot, { workspaceRoot: theirs, allowLegacy: true }).revision, 1);
      // The writer read revision 1 of its own pin; another repository's pin at that revision took its place.
      assert.throws(() => writeMethodPin(pinRoot, state(mine), 1, { allowLegacyRebind: true }), mismatch, `format ${format} write`);
      assert.deepEqual(readdirSync(pinRoot), ['binding.json']);
      assert.equal(readFileSync(join(pinRoot, 'binding.json'), 'utf8'), bytes);
    }
    const own = join(dir, 'pin-own');
    writeMethodPin(own, state(mine), null);
    assert.throws(() => writePin(own, { workspace: { root: mine }, task: null, kits: {}, keys: {} }), error => error.code === 'IA-CORE-PIN-CONFLICT', 'a format 4 pin of the same repository is a concurrent change, not a foreign pin');
    assert.throws(() => readPin(own, mine), error => error.code === 'IA-CORE-PIN-MALFORMED');
    const pinRoot = join(dir, 'pin-4'), env = { IA_CORE_RUN_ROOT: pinRoot };
    assert.throws(() => repinOp(mine, { env }), mismatch, 'repin reports no other repository\'s keys');
    assert.equal(repinOp(theirs, { env }).revision, 1);
    await assert.rejects(runMethodCheck({ input: { pinRevision: 1 }, activityKey: 'work.act', pinRoot, workspaceRoot: mine }), mismatch);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('independent process pin writers have exactly one CAS winner', async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'method-pin-race-'));
  try {
    const state = { workspace: { identity: workspace, revision: digest }, kits: { example: { id: 'example', version: '1', closureSha256: digest } }, keys: { 'work.act': { kit: 'example', capability: cap, profile: null } } };
    const moduleUrl = new URL('../scripts/lib/method-pin.mjs', import.meta.url).href;
    const script = `import {writeMethodPin} from ${JSON.stringify(moduleUrl)}; try { writeMethodPin(process.argv[1], JSON.parse(process.argv[2]), null); } catch(e) { if(e.code === 'IA-CORE-PIN-CONFLICT') process.exitCode=3; else throw e; }`;
    const run = () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, root, JSON.stringify(state)], { windowsHide: true, stdio: 'ignore' });
      child.once('error', reject); child.once('exit', resolve);
    });
    assert.deepEqual((await Promise.all([run(), run()])).sort(), [0, 3]);
    assert.equal(readMethodPin(root).revision, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
