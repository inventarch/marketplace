// Which InventArch server the plugin uses (decision public-server-choice).
//
// The person picks it in Claude Code, in the plugin's Server option
// (/plugin configure ia@inventarch, or /config). The option's values are the
// origins below, and .mcp.json puts the chosen one in the account connector's
// address. The other hosts have no such option and use DEFAULT_SERVER.
//
// Claude Code gives hooks the choice as CLAUDE_PLUGIN_OPTION_SERVER, and only
// once the person has picked; saving the dialog as it opens is a pick too. Scripts that are not
// hooks read the same choice from the user's settings file, inside Claude Code only.
//
// syncRegistry keeps the kit registry on the same server, for now only for Local:
// no kits are published on Staging yet. The IA CLI reads <its user config
// folder>/registries.json, so Local writes its address there, under "inventarch".
// The others write nothing: they remove what this file wrote before, and the
// CLI's built-in registry applies again. What was written is recorded in
// <IA home>/server-registry.json, and an address the person set is never replaced. IA_REGISTRY, --registry and a workspace's own
// .ia/registries.json still win, by the CLI's own order.
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { iaHome } from './home.mjs';

export const SERVERS = Object.freeze({
  production: 'https://api.inventarch.com',
  staging: 'https://api.staging.inventarch.com',
  local: 'https://api.localhost',
});
// Staging until Production runs (decision public-staging-default). Going back is this line, its copies in
// plugin.json, .codex-mcp.json, tools/validate.py and tools/build-host-plugins.mjs, the tests and the documents;
// then regenerate the host bundles and the export selection.
export const DEFAULT_SERVER = SERVERS.staging;
export const mcpUrl = origin => `${origin}/mcp`;
export const registryUrl = origin => `${origin}/registry`;

export const CLAUDE_SESSION_ENVS = Object.freeze(['CLAUDE_PID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']);

// The servers that kits come from when picked; with any other, the CLI's built-in registry applies. Staging joins once
// kits are published there. Saving the option's dialog counts as a pick, so the default must not be here before that.
const MOVES_REGISTRY = Object.freeze([SERVERS.local]);

const PLUGIN = 'ia@inventarch';
const FORMAT = 'ia.registries.v1';
const PROVIDER = 'inventarch';
const known = value => (Object.values(SERVERS).includes(value) ? value : null);
const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Is this the MCP address of one of the InventArch servers?
export function isServerMcpUrl(url) {
  if (typeof url !== 'string') return false;
  const given = url.replace(/\/+$/, '').toLowerCase();
  return Object.values(SERVERS).some(origin => mcpUrl(origin) === given);
}

// The chosen server's origin; DEFAULT_SERVER when nothing, or nothing known, is chosen, and in every other host.
export function chosenServer({ env = process.env, home = homedir() } = {}) {
  if (env.CLAUDE_PLUGIN_OPTION_SERVER) return known(env.CLAUDE_PLUGIN_OPTION_SERVER) ?? DEFAULT_SERVER;
  if (!CLAUDE_SESSION_ENVS.some(name => env[name])) return DEFAULT_SERVER;
  const dir = env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : join(home, '.claude');
  try {
    return known(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).pluginConfigs?.[PLUGIN]?.options?.server) ?? DEFAULT_SERVER;
  } catch { return DEFAULT_SERVER; }
}

// The IA CLI's user registry file, found the way the CLI finds it.
export function userRegistriesFile({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  const file = dir => join(dir, 'registries.json');
  if (env.IA_CONFIG_HOME) {
    if (!isAbsolute(env.IA_CONFIG_HOME)) throw new Error('IA_CONFIG_HOME must be an absolute path');
    return file(env.IA_CONFIG_HOME);
  }
  if (platform === 'win32') return file(join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'ia'));
  if (platform === 'darwin') return file(join(home, 'Library', 'Preferences', 'ia'));
  return file(join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config'), 'ia'));
}

// The file's text, or null when there is no file.
function read(file) {
  try { return readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

// Replaces the file in one step, with the permissions it had, through a link when the path is one, as the CLI reads it.
function replace(file, value) {
  let target = file, mode = null;
  try { target = realpathSync(file); mode = statSync(target).mode & 0o777; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  mkdirSync(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    if (mode !== null) chmodSync(temporary, mode);
    renameSync(temporary, target);
  } finally { rmSync(temporary, { force: true }); }
}

// The addresses this file wrote to `file`, or was about to; null when nothing says so.
function recorded(path, file) {
  try {
    const value = JSON.parse(read(path) ?? 'null');
    return value?.format === 1 && value.file === file && Array.isArray(value.registries) ? value.registries : null;
  } catch { return null; }
}

// Makes the kit registry follow the chosen server. Returns one line to show the
// person when something changed or could not, else null. Never throws.
// The record is written first, with the old and the new address, so that a start that
// was cut short is never taken for the person's own entry; the next one finishes it.
export function syncRegistry({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  let file = 'registries.json';
  try {
    const origin = known(env.CLAUDE_PLUGIN_OPTION_SERVER) ?? DEFAULT_SERVER;
    const wanted = MOVES_REGISTRY.includes(origin) ? registryUrl(origin) : null;
    const record = join(iaHome(env, home), 'server-registry.json');
    // The usual case, nothing wanted and nothing written before, touches no other file.
    if (!wanted && read(record) === null) return null;
    file = userRegistriesFile({ env, home, platform });
    const ours = recorded(record, file);
    const text = read(file);
    const config = text === null ? { format: FORMAT, registries: {} } : JSON.parse(text);
    if (!plain(config) || config.format !== FORMAT || !plain(config.registries)) throw new Error(`it is not an ${FORMAT} file`);
    const current = Object.hasOwn(config.registries, PROVIDER) ? config.registries[PROVIDER] : null;
    const note = registries => replace(record, { format: 1, file, registries });
    const matched = `InventArch: kits now come from ${wanted}, to match the Server option.`;
    if (current !== null && !ours?.includes(current)) {
      // The person's own entry. An old record must not claim it, now or later.
      if (ours) rmSync(record, { force: true });
      return wanted && current !== wanted ? `InventArch: the Server option is ${origin}, but kits still come from ${current}, which you set in ${file}. Remove its "${PROVIDER}" entry to use the chosen server.` : null;
    }
    if (current === wanted) {
      if (!wanted) {
        if (ours) rmSync(record, { force: true });
        return null;
      }
      if (ours.length === 1) return null;
      note([wanted]);
      return matched;
    }
    const { [PROVIDER]: _, ...others } = config.registries;
    if (!wanted) {
      replace(file, { ...config, registries: others });
      rmSync(record, { force: true });
      return `InventArch: kits no longer come from ${current}, to match the Server option.`;
    }
    note(current === null ? [wanted] : [current, wanted]);
    replace(file, { ...config, registries: { ...others, [PROVIDER]: wanted } });
    if (current !== null) note([wanted]);
    return matched;
  } catch (error) {
    return `InventArch: the kit registry was not matched to the Server option (${file}: ${error.message}).`;
  }
}
