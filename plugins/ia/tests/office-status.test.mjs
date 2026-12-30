// Tests for plugins/ia/scripts/office-status.mjs (schema
// ia.local-connector-status/1, decision public-local-connector-status):
// strictly read-only, no credential output, zero secret or home-path leakage,
// offline by default, opt-in reachability and harness dock probes.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  collectOfficeStatus,
  sanitizeConnectorUrl,
  STATUS_SCHEMA_VERSION,
} from '../scripts/office-status.mjs';
import { run, sandbox } from './helpers/fixtures.mjs';

function isolated(dir, extra = {}) {
  const home = join(dir, 'fake-home');
  const env = {
    HOME: home,
    USERPROFILE: home,
    IA_HOME: join(dir, 'ia-home'),
    CLAUDE_CONFIG_DIR: join(dir, 'claude-cfg'),
    CODEX_HOME: join(dir, 'codex-cfg'),
    ANTIGRAVITY_HOME: join(dir, 'agy-cfg'),
    PATH: join(dir, 'empty-bin'),
    ...extra,
  };
  for (const folder of [home, env.IA_HOME, env.CLAUDE_CONFIG_DIR, env.CODEX_HOME, env.ANTIGRAVITY_HOME, env.PATH]) {
    mkdirSync(folder, { recursive: true });
  }
  return { home, env };
}

test('default mode is read-only, offline, keeps harness probing opt-in, and never mutates IA_HOME', async t => {
  const dir = sandbox(t, 'ia-office-status-');
  const { home, env } = isolated(dir);
  const before = readdirSync(env.IA_HOME).sort();

  const status = await collectOfficeStatus({ env, home });
  assert.equal(status.schemaVersion, STATUS_SCHEMA_VERSION);
  assert.equal(status.readOnly, true);
  assert.deepEqual(status.iaHome, { configured: true, exists: true, source: 'env' });
  assert.equal(status.connector.provider, 'inventarch');
  assert.equal(status.connector.configured, true);
  assert.equal(status.connector.bundled, true);
  assert.equal(status.connector.userConfigured, false);
  assert.deepEqual(status.connector.sources, ['bundled-plugin-mcp']);
  assert.equal(status.connector.reachable, null);
  assert.equal(status.connector.status, 'configured');
  assert.equal(status.connector.credentialsEmitted, false);

  assert.equal(status.harnesses.probed, false);
  assert.equal(status.harnesses.optInSource, 'default-opt-in-required');
  assert.equal(status.harnesses.activeCount, 0);
  assert.equal(status.harnesses.presentCount, 0);
  assert.deepEqual(
    status.harnesses.docks.map(d => [d.id, d.probed, d.present, d.active, d.status]),
    [
      ['claude', false, false, false, 'not-probed'],
      ['codex', false, false, false, 'not-probed'],
      ['antigravity', false, false, false, 'not-probed'],
    ],
  );
  assert.deepEqual(readdirSync(env.IA_HOME).sort(), before, 'IA_HOME stays untouched');
});

test('zero secrets, tokens, or raw machine paths are ever emitted even when credentials and secret env vars exist', async t => {
  const dir = sandbox(t, 'ia-office-status-secret-');
  const syntheticToken = 'synthetic-oauth-access-token-value-9999';
  const syntheticApiSecret = 'synthetic-bearer-api-secret-value-8888';
  const syntheticDesignSecret = 'synthetic-design-binding-marker-7777';
  const { home, env } = isolated(dir, {
    INVENTARCH_ACCESS_TOKEN: syntheticToken,
    INVENTARCH_DESIGN_BINDING: join(dir, syntheticDesignSecret),
    API_SECRET_TOKEN: syntheticApiSecret,
    CLAUDE_PID: '424242',
  });

  // Plant credential files that must never be opened or leaked.
  writeFileSync(
    join(env.CLAUDE_CONFIG_DIR, '.credentials.json'),
    JSON.stringify({ mcpOAuth: { 'plugin:ia:inventarch': { accessToken: syntheticToken } } }),
  );
  writeFileSync(
    join(env.CODEX_HOME, 'auth.json'),
    JSON.stringify({ access_token: syntheticApiSecret }),
  );
  writeFileSync(
    join(env.CLAUDE_CONFIG_DIR, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        inventarch: {
          type: 'http',
          url: 'https://api.inventarch.com/mcp',
          headers: { Authorization: `Bearer ${syntheticToken}` },
        },
      },
    }),
  );
  writeFileSync(
    join(env.CODEX_HOME, 'config.toml'),
    `[mcp_servers.inventarch]\nurl = "https://api.inventarch.com/mcp"\nbearer_token = "${syntheticApiSecret}"\n`,
  );

  // Plant an opt-in dock heartbeat containing extra free-text / secret fields that must never be echoed.
  const docksDir = join(env.IA_HOME, 'office-docks');
  mkdirSync(docksDir, { recursive: true });
  writeFileSync(
    join(docksDir, 'codex.json'),
    JSON.stringify({
      format: 1,
      harness: 'codex',
      state: 'active',
      updatedAt: Date.now(),
      activeSubagents: 2,
      secretNote: syntheticApiSecret,
      workspacePath: join(dir, 'private-workspace'),
    }),
  );

  const ran = run('office-status.mjs', ['--probe-harnesses'], env);
  assert.equal(ran.status, 0, ran.stderr);
  const raw = ran.stdout;
  const parsed = JSON.parse(raw);

  assert.equal(parsed.schemaVersion, STATUS_SCHEMA_VERSION);
  assert.equal(parsed.connector.credentialsEmitted, false);
  assert.equal(parsed.connector.userConfigured, true);
  assert.ok(parsed.connector.sources.includes('claude-user-config'));
  assert.ok(parsed.connector.sources.includes('codex-config-toml'));
  assert.ok(parsed.connector.sources.includes('design-binding-env'));

  for (const forbidden of [syntheticToken, syntheticApiSecret, syntheticDesignSecret, dir, home, env.IA_HOME]) {
    assert.ok(!raw.includes(forbidden), `stdout must never contain ${forbidden}`);
  }

  const claudeDock = parsed.harnesses.docks.find(d => d.id === 'claude');
  const codexDock = parsed.harnesses.docks.find(d => d.id === 'codex');
  assert.equal(claudeDock.active, true);
  assert.equal(claudeDock.status, 'active');
  assert.ok(claudeDock.signals.includes('session-env'));
  assert.equal(codexDock.active, true);
  assert.equal(codexDock.activeSubagents, 2);
  assert.ok(codexDock.signals.includes('dock-heartbeat'));
});

test('harness opt-in respects config.json, env override, and --no-probe-harnesses', async t => {
  const dir = sandbox(t, 'ia-office-status-optin-');
  const { home, env } = isolated(dir);
  writeFileSync(join(env.IA_HOME, 'config.json'), JSON.stringify({ officeHarnessProbe: true }));

  const fromConfig = await collectOfficeStatus({ env, home });
  assert.equal(fromConfig.harnesses.probed, true);
  assert.equal(fromConfig.harnesses.optInSource, 'config');

  const disabledByFlag = await collectOfficeStatus({ env, home, noProbeHarnessesFlag: true });
  assert.equal(disabledByFlag.harnesses.probed, false);
  assert.equal(disabledByFlag.harnesses.optInSource, 'flag-disabled');

  const fromEnv = await collectOfficeStatus({ env: { ...env, IA_OFFICE_PROBE_HARNESSES: '1' }, home });
  assert.equal(fromEnv.harnesses.probed, true);
  assert.equal(fromEnv.harnesses.optInSource, 'env');
});

test('expired dock heartbeats are ignored and antigravity hook buffer reports active status', async t => {
  const dir = sandbox(t, 'ia-office-status-heartbeat-');
  const { home, env } = isolated(dir);
  const now = 1_800_000_000_000;
  const docksDir = join(env.IA_HOME, 'office-docks');
  mkdirSync(docksDir, { recursive: true });
  writeFileSync(
    join(docksDir, 'claude.json'),
    JSON.stringify({ format: 1, harness: 'claude', state: 'active', updatedAt: now - 600_000, activeSubagents: 4 }),
  );

  const agyBuffer = join(env.IA_HOME, 'agy-hook-buffer');
  mkdirSync(agyBuffer, { recursive: true });
  writeFileSync(join(agyBuffer, 'pending-session1.json'), JSON.stringify({ format: 1, updatedAt: Date.now(), items: [] }));

  const status = await collectOfficeStatus({ env, home, probeHarnessesFlag: true, now: Date.now() });
  const claudeDock = status.harnesses.docks.find(d => d.id === 'claude');
  const agyDock = status.harnesses.docks.find(d => d.id === 'antigravity');
  assert.equal(claudeDock.active, false, 'stale heartbeat must not report active');
  assert.equal(claudeDock.activeSubagents, 0);
  assert.equal(agyDock.active, true, 'fresh agy-hook-buffer marks antigravity active');
  assert.ok(agyDock.signals.includes('hook-buffer'));
});

test('opt-in --check-reachability probes loopback endpoint without sending Authorization headers', async t => {
  const dir = sandbox(t, 'ia-office-status-net-');
  const { home, env } = isolated(dir, { INVENTARCH_ACCESS_TOKEN: 'must-never-be-sent' });

  let seenMethod = null;
  let seenAuth = null;
  const server = createServer((req, res) => {
    seenMethod = req.method;
    seenAuth = req.headers.authorization ?? null;
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => server.close());
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/mcp`;

  const reachable = await collectOfficeStatus({
    env,
    home,
    checkReachability: true,
    connectorUrl: url,
    timeoutMs: 2000,
  });
  assert.equal(seenMethod, 'HEAD');
  assert.equal(seenAuth, null, 'reachability probe never sends Authorization header');
  assert.equal(reachable.connector.url, url);
  assert.equal(reachable.connector.reachable, true);
  assert.equal(reachable.connector.status, 'reachable');

  const unreachable = await collectOfficeStatus({
    env,
    home,
    checkReachability: true,
    connectorUrl: url,
    timeoutMs: 500,
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.equal(unreachable.connector.reachable, false);
  assert.equal(unreachable.connector.status, 'unreachable');
});

test('respects IA_HOME boundary, rejects relative IA_HOME safely, and never scans workspace inside IA_HOME', async t => {
  const dir = sandbox(t, 'ia-office-status-home-');
  const { home, env } = isolated(dir);
  const insideHome = join(env.IA_HOME, 'nested-workspace');
  mkdirSync(insideHome, { recursive: true });
  writeFileSync(
    join(insideHome, '.mcp.json'),
    JSON.stringify({ mcpServers: { inventarch: { type: 'http', url: 'https://api.inventarch.com/mcp' } } }),
  );

  const inside = await collectOfficeStatus({ env, home, workspace: insideHome, pluginRoot: null });
  assert.equal(inside.connector.configured, false, 'workspace inside IA_HOME is ignored');
  assert.equal(inside.connector.status, 'unconfigured');

  const alias = join(dir, 'alias');
  symlinkSync(env.IA_HOME, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const linked = await collectOfficeStatus({ env, home, workspace: join(alias, 'nested-workspace'), pluginRoot: null });
  assert.equal(linked.connector.configured, false);

  const relativeHome = await collectOfficeStatus({ env: { ...env, IA_HOME: 'relative/ia' }, home, pluginRoot: null });
  assert.deepEqual(relativeHome.iaHome, { configured: false, exists: false, source: 'invalid-relative' });
});

test('status distinguishes enabled servers, unreadable sources and missing deployments', async t => {
  const { home, env } = isolated(sandbox(t, 'ia-config-'));
  const inspect = async () => (await collectOfficeStatus({ home, env, pluginRoot: null })).connector;
  for (const [toml, expected] of [
    ['[mcp_servers.inventarch] # mine', true],
    ['[mcp_servers.alias]\nurl = "https://api.inventarch.com/mcp" # alias', true],
    ['[mcp_servers.inventarch]\nenabled = false # off\nurl = "https://example.org"', false],
  ]) {
    writeFileSync(join(env.CODEX_HOME, 'config.toml'), toml);
    assert.equal((await inspect()).userConfigured, expected);
  }
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, '.claude.json'), ' '.repeat(300000) + '{}');
  assert.equal((await inspect()).userConfigured, null);
  assert.equal((await inspect()).status, 'unknown');
  for (const status of [302, 404]) {
    const result = await collectOfficeStatus({ home, env, checkReachability: true, fetchImpl: async () => ({ status }) });
    assert.equal(result.connector.reachable, false);
  }
});

test('sanitizeConnectorUrl enforces https or loopback http and strips query/hash/credentials', () => {
  assert.equal(sanitizeConnectorUrl('https://api.inventarch.com/mcp?token=secret#frag'), 'https://api.inventarch.com/mcp');
  assert.equal(sanitizeConnectorUrl('http://127.0.0.1:43822/mcp/'), 'http://127.0.0.1:43822/mcp');
  assert.throws(() => sanitizeConnectorUrl('http://example.com/mcp'), /loopback/);
  assert.throws(() => sanitizeConnectorUrl('https://user:pass@api.inventarch.com/mcp'), /credentials/);
  assert.throws(() => sanitizeConnectorUrl('file:///etc/passwd'), /https/);
});

test('CLI exits 2 on invalid arguments', t => {
  const dir = sandbox(t, 'ia-office-status-cli-');
  const { env } = isolated(dir);
  assert.equal(run('office-status.mjs', ['--probe-harnesses', '--no-probe-harnesses'], env).status, 2);
  assert.equal(run('office-status.mjs', ['--timeout-ms', '999999'], env).status, 2);
  assert.equal(run('office-status.mjs', ['--bogus'], env).status, 2);
});
