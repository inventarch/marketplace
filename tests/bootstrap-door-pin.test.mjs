// After a compaction the bootstrap offers ia_method only for the pin the plugin's pinned door would read, checked with that door's own runtime.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as runtime from '@inventarch/runtime/method';
import { pinSummary } from '../plugins/ia/scripts/bootstrap.mjs';
import { doorProjects, writePin } from '../plugins/ia/scripts/lib/pin.mjs';

test('ia_method is offered only where the pinned door reads the pin the summary shows', t => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bootstrap-door-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  mkdirSync(root);
  const { named, keyed } = doorProjects(root), record = { workspace: { root }, task: 'one', kits: {}, keys: {} };
  const summary = (name, projects) => {
    const env = { IA_HOME: join(dir, name) };
    for (const [project, revisions] of projects) for (let i = 0, pin; i < revisions; i++) pin = writePin(join(env.IA_HOME, 'work-v1', project, 'one'), record, pin);
    const text = pinSummary(root, env), [, project, revision] = /^Current task pin \((.+)\/one, revision (\d+)\)/.exec(text);
    // What the door does with ia_method {key, task: "one", root}.
    const read = runtime.readPin(runtime.pinRootFor({ env, project: runtime.projectOf(root), task: 'one' }), root);
    const reads = read?.path === join(env.IA_HOME, 'work-v1', project, 'one', 'binding.json') && read.revision === Number(revision);
    const offered = /ia_method/.test(text);
    if (offered) assert.ok(reads, `${name}: ia_method is offered and the door reads ${read?.path ?? 'no pin'}`);
    if (offered) assert.ok(text.includes(`ia_method {key, task: "one"} with root ${JSON.stringify(root)}`), 'the root makes the door derive this project wherever it was started');
    else assert.ok(text.includes(join(env.IA_HOME, 'work-v1', project, 'one', 'binding.json')), 'without the offer the pin is named by its path');
    assert.match(text, new RegExp(` --project ${project} --task one --json`));
    return { project, offered };
  };
  assert.deepEqual(summary('keyed', [[keyed, 1]]), { project: keyed, offered: false });
  assert.deepEqual(summary('both', [[keyed, 1], [named, 2]]), { project: keyed, offered: false });
  assert.deepEqual(summary('folder-name', [[named, 1]]), { project: named, offered: true });
  assert.deepEqual(summary('caller', [['own-name', 1]]), { project: 'own-name', offered: false });
});
