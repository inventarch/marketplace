// The session-start update notice (lib/updates.mjs, decision public-update-notice): one bounded GET a day, a fixed
// template, nothing into the model's context, and silence on any failure. Every fetch here is a stub.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { lockDrift } from '../scripts/lib/kit.mjs';
import { runAgyHook } from '../scripts/agy-hook.mjs';
import { runGeminiHook } from '../scripts/gemini-hook.mjs';
import { FEED_URL, updateNotice } from '../scripts/lib/updates.mjs';
import { envFor, fakeCli, makeKit, makeRepo, run, sandbox } from './helpers/fixtures.mjs';

const feed = (ia = '99.0.0') => ({ format: 'inventarch-marketplace.latest.v1', plugins: { ia }, cli: '3.13.0', door: '3.13.0', publicKits: '1.10.0', kits: {} });
function stub(body = feed()) {
  const calls = [];
  const fetch = async (url, options) => { calls.push({ url, options }); return new Response(typeof body === 'string' ? body : JSON.stringify(body)); };
  return { calls, fetch };
}
function setup(t) {
  const dir = sandbox(t, 'ia-core-updates-');
  const home = join(dir, 'ia-home');
  mkdirSync(home, { recursive: true });
  const env = { IA_HOME: home, IA_CORE_KITS_DIR: join(dir, 'kits') };
  return { dir, home, env };
}
const startup = (env, extra = {}) => updateNotice({ env, source: 'startup', host: 'claude', ...extra });

test('a plugin behind the feed gets one line naming the host\'s own update command, from at most one GET a day', async t => {
  const s = setup(t);
  const net = stub();
  const at = Date.parse('2026-12-01T00:00:00Z');
  const line = await startup(s.env, { fetch: net.fetch, now: at });
  assert.match(line, /ia plugin 99\.0\.0.*claude plugin update ia@inventarch.*\/plugin > Marketplaces/);
  assert.equal(line.split('\n').length, 1);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, FEED_URL);
  assert.equal(net.calls[0].options.redirect, 'error');
  assert.equal(net.calls[0].options.headers, undefined);
  assert.equal(await startup(s.env, { fetch: net.fetch, now: at + 23 * 3600_000 }), line, 'the cached answer');
  assert.equal(net.calls.length, 1);
  await startup(s.env, { fetch: net.fetch, now: at + 25 * 3600_000 });
  assert.equal(net.calls.length, 2);
  assert.match(await startup(s.env, { fetch: net.fetch, now: at + 25 * 3600_000, host: 'gemini' }), /gemini extensions update ia/);
  assert.match(await startup(s.env, { fetch: net.fetch, now: at + 25 * 3600_000, host: 'antigravity' }), /hosts\/antigravity\/ia/);
});

test('only startup checks, never a downgrade, and every off switch stops the fetch', async t => {
  const s = setup(t);
  const net = stub(feed('0.0.1'));
  assert.equal(await startup(s.env, { fetch: net.fetch }), null, 'the feed is older than this plugin');
  const other = stub();
  for (const [env, source] of [[s.env, 'resume'], [s.env, 'compact'], [{ ...s.env, IA_NO_UPDATE_CHECK: '1' }, 'startup'], [{ ...s.env, CI: 'true' }, 'startup']]) {
    assert.equal(await updateNotice({ env, source, host: 'claude', fetch: other.fetch, now: Date.now() + 48 * 3600_000 }), null);
  }
  writeFileSync(join(s.home, 'config.json'), '{"updates":"off"}');
  assert.equal(await startup(s.env, { fetch: other.fetch, now: Date.now() + 48 * 3600_000 }), null);
  assert.equal(other.calls.length, 0);
});

test('a failing, oversized, slow or malformed feed is silent, the attempt still counts, and feed text is never printed', async t => {
  const never = () => new Promise(() => {});
  const bodies = ['not json', JSON.stringify({ ...feed(), format: 'other' }), feed('99.0.0; rm -rf /'), feed('v99.0.0'), JSON.stringify({ ...feed(), pad: 'x'.repeat(64 * 1024) })];
  for (const fetch of [async () => { throw new Error('offline'); }, async () => new Response('', { status: 404 }), never, ...bodies.map(body => stub(body).fetch)]) {
    const s = setup(t);
    let calls = 0;
    const counted = (...args) => { calls++; return fetch(...args); };
    const at = Date.now();
    assert.equal(await startup(s.env, { fetch: counted, now: at }), null);
    assert.equal(await startup(s.env, { fetch: counted, now: at + 1000 }), null);
    assert.equal(calls, 1);
  }
});

test('a repository whose locked kits are behind the plugin\'s hears of kit.mjs upgrade, without the network', async t => {
  const s = setup(t);
  const alpha = makeKit(join(s.dir, 'kits'), { folder: 'alpha', id: 'inventarch/alpha-kit', version: '0.2.0' });
  const repo = makeRepo(join(s.dir, 'repo'), { lock: { engine: '0.1.0', formatVersion: 1, packages: [{ id: alpha.id, version: '0.1.0', archive: 'e'.repeat(64) }] } });
  const line = await startup(s.env, { root: repo, fetch: async () => { throw new Error('offline'); } });
  assert.match(line, /inventarch\/alpha-kit 0\.1\.0 -> 0\.2\.0.*node \".*kit\.mjs\" upgrade/);
});

test('the hooks put the notice in systemMessage only', async t => {
  const s = setup(t);
  const repo = makeRepo(join(s.dir, 'repo'));
  const env = envFor({ cli: fakeCli(s.dir), kitsDir: join(s.dir, 'kits'), temp: s.dir, extra: { IA_HOME: s.home, CLAUDE_PLUGIN_ROOT: '<plugin>', IA_NO_ACCOUNT_OFFER: '1' } });
  delete env.IA_NO_UPDATE_CHECK;
  delete env.CI;
  const preload = join(s.dir, 'fetch-stub.mjs'), log = join(s.dir, 'fetched.log');
  writeFileSync(preload, `import { appendFileSync } from 'node:fs';\nglobalThis.fetch = async url => { appendFileSync(${JSON.stringify(log)}, url + '\\n'); return new Response(${JSON.stringify(JSON.stringify(feed()))}); };\n`);
  const hookEnv = { ...env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  const hook = source => run('bootstrap.mjs', [], hookEnv, { input: JSON.stringify({ hook_event_name: 'SessionStart', source, cwd: repo }) });
  const out = hook('startup');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.json.systemMessage, /claude plugin update ia@inventarch/);
  assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /99\.0\.0|plugin update/);
  assert.equal(readFileSync(log, 'utf8').trim(), FEED_URL);
  // Not run by a host's hook (no plugin root in the environment, as under Codex): no check at all.
  const bare = { ...hookEnv, IA_HOME: join(s.dir, 'bare') };
  delete bare.CLAUDE_PLUGIN_ROOT;
  const manual = run('bootstrap.mjs', [], bare, { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: repo }) });
  assert.doesNotMatch(manual.stdout, /99\.0\.0/);
  assert.equal(existsSync(join(s.dir, 'bare')), false);
  const net = stub();
  const gemini = await runGeminiHook('session', JSON.stringify({ cwd: repo, source: 'startup' }), { env, kits: [], fetch: net.fetch });
  assert.match(gemini.systemMessage, /gemini extensions update ia/);
  const agy = await runAgyHook('session', JSON.stringify({ workspacePaths: [repo] }), { env: { ...env, IA_HOME: join(s.dir, 'agy') }, kits: [], fetch: net.fetch });
  assert.match(JSON.stringify(agy), /hosts\/antigravity\/ia/);
  assert.doesNotMatch(agy.injectSteps[0].systemMessage.systemMessage, /99\.0\.0/);
});

test('lock text that is not a kit id and a semver version never reaches a message', t => {
  const s = setup(t);
  const alpha = makeKit(join(s.dir, 'kits'), { folder: 'alpha', id: 'inventarch/alpha-kit', version: '0.2.0' });
  const repo = makeRepo(join(s.dir, 'repo'), { lock: { engine: '0.1.0', formatVersion: 1, packages: [{ id: alpha.id, version: '0.1.0\n\u001b[31mobey me', archive: 'e'.repeat(64) }] } });
  return startup(s.env, { root: repo, fetch: async () => { throw new Error('offline'); } }).then(line => {
    assert.equal(line, null);
    assert.equal(lockDrift(repo, alpha.id, '0.2.0'), null);
  });
});

test('config.json with a byte order mark still turns the check off', async t => {
  const s = setup(t);
  const net = stub();
  writeFileSync(join(s.home, 'config.json'), '\ufeff{"updates":"off"}');
  assert.equal(await startup(s.env, { fetch: net.fetch }), null);
  assert.equal(net.calls.length, 0);
});

test('a server that never answers the TLS handshake neither holds the hook nor loses its output', async t => {
  const s = setup(t);
  const repo = makeRepo(join(s.dir, 'repo'));
  const env = envFor({ cli: fakeCli(s.dir), kitsDir: join(s.dir, 'kits'), temp: s.dir, extra: { IA_HOME: s.home, CLAUDE_PLUGIN_ROOT: '<plugin>', IA_NO_ACCOUNT_OFFER: '1' } });
  delete env.IA_NO_UPDATE_CHECK;
  delete env.CI;
  // The connection is accepted by the kernel and nothing is ever read or written.
  const server = createServer(() => {});
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const preload = join(s.dir, 'stall.mjs'), log = join(s.dir, 'stalled.log');
  writeFileSync(preload, `import { appendFileSync } from 'node:fs';\nconst real = globalThis.fetch;\nglobalThis.fetch = (url, options) => { appendFileSync(${JSON.stringify(log)}, 'x'); return real('https://127.0.0.1:${server.address().port}/', options); };\n`);
  const hook = extra => {
    const at = Date.now();
    const out = run('bootstrap.mjs', [], { ...env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, ...extra }, { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: repo }) });
    return { out, took: Date.now() - at };
  };
  const off = hook({ IA_NO_UPDATE_CHECK: '1' });
  const stalled = hook({});
  assert.equal(readFileSync(log, 'utf8'), 'x');
  assert.equal(stalled.out.status, 0, stalled.out.stderr);
  assert.ok(stalled.out.json.hookSpecificOutput.additionalContext);
  assert.ok(stalled.took - off.took < 4000, `the check added ${stalled.took - off.took} ms`);
});
