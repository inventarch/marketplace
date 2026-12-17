// resolve.mjs --qualified --rebind moves an older task pin to format 4: its own workspace's only, through the real pinned CLI.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveCli } from '../plugins/ia/scripts/lib/cli.mjs';

const CLI = resolveCli(process.cwd()).argv[1], PLUGIN = fileURLToPath(new URL('../plugins/ia/', import.meta.url));
const KIT = 'inventarch/ia-kb-kit', capability = 'kb-place-content', intent = { entry: 'knowledge', activity: 'place' };

test('a qualified rebind refuses an older pin of another workspace, byte for byte untouched, and moves its own', t => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'qualified-rebind-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mine = join(dir, 'mine'), theirs = join(dir, 'theirs'), home = join(dir, 'home');
  for (const folder of [theirs, home]) mkdirSync(folder);
  const run = (args, runRoot) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, HOME: home, USERPROFILE: home, IA_HOME: join(home, '.ia'), IA_CLI_PATH: CLI, IA_CORE_NO_NPX: '1', ...(runRoot ? { IA_CORE_RUN_ROOT: runRoot } : {}) } });
  for (const args of [[CLI, 'init', mine, '--apply', '--yes', '--json'], [join(PLUGIN, 'scripts/kit.mjs'), 'add', KIT, mine, '--apply']]) {
    const made = run(args);
    assert.equal(made.status, 0, made.stdout + made.stderr);
  }
  const source = join(mine, '.ia/src/workspace.ia');
  writeFileSync(source, readFileSync(source, 'utf8').replace('systems [', 'systems [@system ia-kb, '));
  writeFileSync(join(mine, '.ia/bindings.json'), JSON.stringify({ format: 1, bindings: { 'knowledge.place': { kit: KIT, capability } } }));
  const pin = (format, root) => ({ format, revision: 1, workspace: { root }, task: 'task',
    ...(format === 1 ? { kit: { id: KIT, version: '0.0.1' }, capability, intent } : { kits: { [KIT]: { version: '0.0.1' } }, keys: { 'knowledge.place': { kit: KIT, capability, intent } } }) });
  const rebind = (format, root) => {
    const folder = join(dir, `pin-${format}-${root === mine ? 'mine' : 'theirs'}`), bytes = JSON.stringify(pin(format, root));
    mkdirSync(folder);
    writeFileSync(join(folder, 'binding.json'), bytes);
    const ran = run([join(PLUGIN, 'scripts/resolve.mjs'), '--entry', 'knowledge', '--activity', 'place', '--root', mine, '--qualified', '--qualification', join(PLUGIN, 'config/method-qualification-ia-kb.json'), '--rebind'], folder);
    return { folder, bytes, ran };
  };
  for (const format of [1, 2, 3]) {
    const { folder, bytes, ran } = rebind(format, theirs);
    assert.equal(readFileSync(join(folder, 'binding.json'), 'utf8'), bytes, `format ${format}: the other workspace's pin is untouched`);
    assert.deepEqual(readdirSync(folder), ['binding.json']);
    assert.equal(ran.status, 1, ran.stdout + ran.stderr);
    assert.equal(JSON.parse(ran.stdout).error.code, 'IA-CORE-RUN-MISMATCH');
  }
  const own = rebind(3, mine);
  assert.equal(own.ran.status, 0, own.ran.stdout + own.ran.stderr);
  assert.equal(readFileSync(join(own.folder, 'binding.1.json'), 'utf8'), own.bytes);
  assert.deepEqual((({ format, revision, workspace }) => [format, revision, workspace.repositoryRoot])(JSON.parse(readFileSync(join(own.folder, 'binding.json'), 'utf8'))), [4, 2, mine]);
});
