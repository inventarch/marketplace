import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/smoke-codex.mjs', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../plugins/ia/.codex-plugin/plugin.json', import.meta.url)));

test('release-named smoke reports must match an installed manifest before a host can write them', t => {
  const directory = mkdtempSync(join(tmpdir(), 'ia-smoke-name-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = join(directory, 'absent-codex');
  const run = path => spawnSync(process.execPath, [script, '--codex', host, '--report', path], {
    encoding: 'utf8', env: { ...process.env, HOME: directory, USERPROFILE: directory },
  });
  for (const name of ['codex-ia-0.0.0.json', 'codex-ia-0.0.0-requalified.json', 'codex-absent-1.0.0.json']) {
    const path = join(directory, name);
    writeFileSync(path, 'retained evidence');
    const refused = run(path);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /release smoke filename/);
    assert.equal(readFileSync(path, 'utf8'), 'retained evidence');
  }
  for (const name of [`codex-ia-${manifest.version}.json`, 'local-smoke.json']) {
    const path = join(directory, name);
    const accepted = run(path);
    assert.equal(accepted.status, 1);
    assert.match(accepted.stderr, /ENOENT/);
    assert.doesNotMatch(accepted.stderr, /release smoke filename/);
    assert.equal(existsSync(path), false);
  }
});

