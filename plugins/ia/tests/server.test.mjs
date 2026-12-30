// The Server option (lib/server.mjs, decision public-server-choice): the
// manifest offers exactly the servers the scripts know; the kit registry follows
// the choice in the CLI's user registry file; Production writes nothing; an
// address the person set, and a file that cannot be read, are left as they are.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { probeConnector } from '../scripts/office-status.mjs';
import { chosenServer, DEFAULT_SERVER, isServerMcpUrl, registryUrl, SERVERS, syncRegistry, userRegistriesFile } from '../scripts/lib/server.mjs';
import { envFor, fakeCli, run, sandbox } from './helpers/fixtures.mjs';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const json = file => JSON.parse(readFileSync(file, 'utf8'));

function place(t) {
  const dir = sandbox(t, 'ia-core-server-');
  const env = { IA_HOME: join(dir, 'ia-home'), IA_CONFIG_HOME: join(dir, 'config'), CLAUDE_CONFIG_DIR: join(dir, 'claude') };
  for (const folder of Object.values(env)) mkdirSync(folder);
  const file = join(env.IA_CONFIG_HOME, 'registries.json');
  return {
    dir, env, file, record: join(env.IA_HOME, 'server-registry.json'),
    pick: origin => syncRegistry({ env: origin ? { ...env, CLAUDE_PLUGIN_OPTION_SERVER: origin } : env }),
    save: registries => writeFileSync(file, JSON.stringify({ format: 'ia.registries.v1', registries })),
    registries: () => json(file).registries,
  };
}

test('the manifest offers exactly the servers the scripts know, Staging by default for now', () => {
  const { server } = json(join(plugin, '.claude-plugin', 'plugin.json')).userConfig;
  assert.deepEqual(server.options, Object.values(SERVERS));
  assert.equal(server.default, DEFAULT_SERVER);
  assert.equal(DEFAULT_SERVER, SERVERS.staging);
  assert.equal(json(join(plugin, '.codex-mcp.json')).mcpServers.inventarch.url, `${DEFAULT_SERVER}/mcp`);
  assert.equal(json(join(plugin, '.mcp.json')).mcpServers.inventarch.url, '${user_config.server}/mcp');
});

test('every server is recognised by its MCP address, and nothing else is', () => {
  for (const origin of Object.values(SERVERS)) assert.ok(isServerMcpUrl(`${origin}/mcp/`));
  for (const url of ['https://example.com/mcp', 'https://api.inventarch.com', 'https://api.inventarch.com.example.com/mcp', undefined, 7]) assert.equal(isServerMcpUrl(url), false);
});

test('the choice is read from the hook environment, else the user settings, else the default', t => {
  const { env: outside } = place(t);
  const env = { ...outside, CLAUDECODE: '1' };
  assert.equal(chosenServer({ env }), DEFAULT_SERVER);
  const settings = join(env.CLAUDE_CONFIG_DIR, 'settings.json');
  const choose = server => writeFileSync(settings, JSON.stringify({ pluginConfigs: { 'ia@inventarch': { options: { server } } } }));
  choose(SERVERS.production);
  assert.equal(chosenServer({ env }), SERVERS.production);
  assert.equal(chosenServer({ env: outside }), DEFAULT_SERVER, 'another host does not take over the choice made in Claude Code');
  assert.equal(chosenServer({ env: { ...env, CLAUDE_PLUGIN_OPTION_SERVER: SERVERS.local } }), SERVERS.local);
  choose('https://example.com');
  assert.equal(chosenServer({ env }), DEFAULT_SERVER, 'an address outside the list is never used');
  writeFileSync(settings, '{ not json');
  assert.equal(chosenServer({ env }), DEFAULT_SERVER);
});

test('the user registry file is where the CLI looks for it', () => {
  const at = (platform, env = {}) => userRegistriesFile({ env, home: join('h'), platform });
  assert.equal(at('win32'), join('h', 'AppData', 'Roaming', 'ia', 'registries.json'));
  assert.equal(at('win32', { APPDATA: join('roaming') }), join('roaming', 'ia', 'registries.json'));
  assert.equal(at('darwin'), join('h', 'Library', 'Preferences', 'ia', 'registries.json'));
  assert.equal(at('linux'), join('h', '.config', 'ia', 'registries.json'));
  assert.equal(at('linux', { XDG_CONFIG_HOME: 'relative' }), join('h', '.config', 'ia', 'registries.json'));
  assert.equal(at('linux', { XDG_CONFIG_HOME: plugin }), join(plugin, 'ia', 'registries.json'));
  assert.throws(() => at('linux', { IA_CONFIG_HOME: 'relative' }), /absolute/);
});

test('Production writes nothing, and neither does the default', t => {
  const { env, pick } = place(t);
  assert.equal(pick(), null);
  assert.equal(pick(SERVERS.production), null);
  assert.deepEqual([...readdirSync(env.IA_HOME), ...readdirSync(env.IA_CONFIG_HOME)], []);
});

test('the registry follows Staging and Local, keeps the other entries, and goes back without a choice', t => {
  const { pick, save, registries, record, env } = place(t);
  save({ '*': 'https://kits.example.com', other: 'https://other.example.com' });
  const others = registries();
  assert.match(pick(SERVERS.staging), /kits now come from https:\/\/api\.staging\.inventarch\.com\/registry/);
  assert.deepEqual(registries(), { ...others, inventarch: registryUrl(SERVERS.staging) });
  assert.equal(pick(SERVERS.staging), null, 'said once');
  assert.match(pick(SERVERS.local), /https:\/\/api\.localhost\/registry/);
  assert.equal(registries().inventarch, registryUrl(SERVERS.local));
  assert.match(pick(), /kits no longer come from https:\/\/api\.localhost\/registry/, 'an option set back to its default is not passed to the hook');
  assert.deepEqual(registries(), others);
  assert.equal(existsSync(record), false);
  assert.deepEqual(readdirSync(env.IA_CONFIG_HOME), ['registries.json'], 'no temporary file stays');
});

test('an address the person set is never replaced or removed', t => {
  const { pick, save, registries } = place(t);
  const own = 'https://mine.example.com/registry';
  save({ inventarch: own });
  assert.match(pick(SERVERS.staging), /kits still come from https:\/\/mine\.example\.com\/registry, which you set/);
  assert.equal(registries().inventarch, own);
  assert.equal(pick(), null);
  // Set by hand to the same address the option would write: still the person's own.
  save({ inventarch: registryUrl(SERVERS.local) });
  assert.equal(pick(SERVERS.local), null);
  assert.equal(pick(), null);
  assert.equal(registries().inventarch, registryUrl(SERVERS.local));
  // Changed by hand after this plugin wrote it.
  save({});
  pick(SERVERS.staging);
  save({ inventarch: own });
  assert.equal(pick(), null);
  assert.equal(registries().inventarch, own);
});

test('a start that was cut short is finished by the next one, and never taken for the entry of the person', t => {
  const { env, pick, save, registries, record, file } = place(t);
  const [staging, local] = [SERVERS.staging, SERVERS.local].map(registryUrl);
  const cutShort = (addresses, entry) => {
    writeFileSync(record, JSON.stringify({ format: 1, file, registries: addresses }));
    save(entry ? { inventarch: entry } : {});
  };
  // Before and after the registry file was written, from nothing and from another server.
  for (const [addresses, entry] of [[[staging], null], [[local, staging], local], [[local, staging], staging]]) {
    cutShort(addresses, entry);
    assert.match(pick(SERVERS.staging), /kits now come from/);
    assert.equal(registries().inventarch, staging);
    assert.deepEqual(json(record).registries, [staging]);
    assert.equal(pick(SERVERS.staging), null);
    cutShort(addresses, entry);
    pick();
    assert.deepEqual(registries(), {});
    assert.equal(existsSync(record), false);
  }
  // Without a record nothing is written, and what the person hears is true.
  const blocked = join(env.IA_CONFIG_HOME, 'a-file');
  writeFileSync(blocked, '');
  assert.match(syncRegistry({ env: { ...env, IA_HOME: join(blocked, 'home'), CLAUDE_PLUGIN_OPTION_SERVER: SERVERS.staging } }), /was not matched/);
  assert.deepEqual(registries(), {});
});

test('an old record does not claim what the person sets later', t => {
  const { pick, save, registries, record } = place(t);
  const staging = registryUrl(SERVERS.staging);
  for (const [between, option] of [[{}, undefined], [{ inventarch: 'https://mine.example.com' }, undefined], [{ inventarch: 'https://mine.example.com' }, SERVERS.staging]]) {
    save({});
    pick(SERVERS.staging);
    save(between);
    pick(option);
    assert.equal(existsSync(record), false);
    save({ inventarch: staging });
    assert.equal(pick(), null);
    assert.equal(registries().inventarch, staging);
  }
});

test('the registry file keeps its permissions', { skip: process.platform === 'win32' && 'Windows has no POSIX modes' }, t => {
  const { pick, save, file } = place(t);
  save({});
  chmodSync(file, 0o600);
  pick(SERVERS.staging);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a file that is not a registry file is left as it is and named', t => {
  const { pick, file } = place(t);
  for (const text of ['{ not json', '[]', '{"format":"other","registries":{}}', '{"format":"ia.registries.v1","registries":[]}']) {
    writeFileSync(file, text);
    assert.match(pick(SERVERS.staging), /was not matched to the Server option \(.*registries\.json: /);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
});

test('an address outside the list writes nothing', t => {
  const { env, pick } = place(t);
  assert.equal(pick('https://example.com'), null);
  assert.deepEqual(readdirSync(env.IA_CONFIG_HOME), []);
});

test('a linked registry file stays a link, and its target is updated', { skip: process.platform === 'win32' && 'file links need a privilege on Windows' }, t => {
  const { dir, pick, file } = place(t);
  const target = join(dir, 'shared.json');
  writeFileSync(target, '{"format":"ia.registries.v1","registries":{}}');
  symlinkSync(target, file);
  pick(SERVERS.staging);
  assert.equal(json(target).registries.inventarch, registryUrl(SERVERS.staging));
});

test('the session start applies the choice and says so once, outside a workspace too; a compaction does not', t => {
  const { dir, env, file } = place(t);
  const all = { ...envFor({ cli: fakeCli(dir), kitsDir: join(dir, 'kits'), temp: dir }), ...env, IA_NO_ACCOUNT_OFFER: '1', CLAUDE_PLUGIN_OPTION_SERVER: SERVERS.staging };
  const start = source => run('bootstrap.mjs', [], all, { input: JSON.stringify({ session_id: 's', hook_event_name: 'SessionStart', source, cwd: dir }) });
  assert.equal(start('compact').stdout, '');
  assert.equal(existsSync(file), false);
  const first = start('startup');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.json.systemMessage, /^InventArch: kits now come from https:\/\/api\.staging/);
  assert.equal(start('resume').stdout, '');
  // By hand, as CODEX.md says: no option is given, and that is not the choice of Production.
  const { CLAUDE_PLUGIN_OPTION_SERVER: _, ...byHand } = all;
  assert.equal(run('bootstrap.mjs', [], byHand, { input: JSON.stringify({ cwd: dir, source: 'startup' }) }).stdout, '');
  assert.equal(json(file).registries.inventarch, registryUrl(SERVERS.staging));
});

test('the connector status reports the chosen server in Claude Code and the default elsewhere', async t => {
  const { dir, env } = place(t);
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ pluginConfigs: { 'ia@inventarch': { options: { server: SERVERS.production } } } }));
  assert.equal((await probeConnector({ env: { ...env, CLAUDECODE: '1' }, home: dir })).url, `${SERVERS.production}/mcp`);
  assert.equal((await probeConnector({ env, home: dir })).url, `${DEFAULT_SERVER}/mcp`);
});
