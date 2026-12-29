#!/usr/bin/env node
// Apache-2.0
// Read-only local MCP account connector and harness dock status probe for
// InventArch Office (schema ia.local-connector-status/1, decision
// public-local-connector-status).
//   node scripts/office-status.mjs [--probe-harnesses | --no-probe-harnesses]
//                                  [--check-reachability] [--connector-url <url>]
//                                  [--timeout-ms <100..10000>] [--workspace <dir>]
//
// Invariants:
// - Strictly read-only: never writes, creates, or mutates ~/.ia or any file.
// - Reads host configuration, which can contain credentials. Never requests
//   dedicated token stores. Emit presence signals only, never config values.
// - Offline by default: performs no network call unless --check-reachability is
//   passed, and then sends a credential-free HEAD probe with a bounded timeout.
// - Harness dock probing (claude, codex, antigravity) is strictly opt-in via
//   --probe-harnesses, IA_OFFICE_PROBE_HARNESSES=1, or ~/.ia/config.json
//   ("officeHarnessProbe": true / "officePresence": true), and never scans
//   arbitrary user workspaces.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_URL } from './lib/account.mjs';
import { iaHome } from './lib/home.mjs';
import { parseArgs, printJson, refuse, UsageError } from './lib/workspace.mjs';

export const STATUS_SCHEMA_VERSION = 'ia.local-connector-status/1';
export const HARNESS_IDS = Object.freeze(['claude', 'codex', 'antigravity']);
export const DEFAULT_TIMEOUT_MS = 2500;
export const MIN_TIMEOUT_MS = 100;
export const MAX_TIMEOUT_MS = 10_000;
export const DOCK_HEARTBEAT_TTL_MS = 5 * 60 * 1000;

const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_HEARTBEAT_BYTES = 4096;
const MAX_SUBAGENTS = 64;
const MAX_BUFFER_ENTRIES = 64;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const USAGE = 'usage: office-status.mjs [--probe-harnesses | --no-probe-harnesses] [--check-reachability] [--connector-url <url>] [--timeout-ms <100..10000>] [--workspace <dir>]\n';

const SPEC = {
  'probe-harnesses': 'flag',
  'no-probe-harnesses': 'flag',
  'check-reachability': 'flag',
  'connector-url': 'value',
  'timeout-ms': 'value',
  workspace: 'value',
};

const HARNESS_LABELS = Object.freeze({
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
});

const HARNESS_BINS = Object.freeze({
  claude: 'claude',
  codex: 'codex',
  antigravity: 'agy',
});

const HARNESS_SESSION_ENVS = Object.freeze({
  claude: ['CLAUDE_PID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
  codex: ['CODEX_THREAD_ID', 'CODEX_SESSION_ID'],
  antigravity: ['ANTIGRAVITY_AGENT', 'ANTIGRAVITY_SESSION_ID', 'AGY_SESSION_ID'],
});

function safeRegularStat(path) {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) return null;
    return info;
  } catch {
    return null;
  }
}

function readSafeText(path, limit = MAX_CONFIG_BYTES) {
  const info = safeRegularStat(path);
  if (!info || !info.isFile() || info.size > limit) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function readSafeJson(path, limit = MAX_CONFIG_BYTES) {
  const text = readSafeText(path, limit);
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function dirExistsNonLink(path) {
  const info = safeRegularStat(path);
  return Boolean(info && info.isDirectory());
}

function fileExistsNonLink(path) {
  const info = safeRegularStat(path);
  return Boolean(info && info.isFile());
}

function normalizeUrl(raw) {
  return String(raw).replace(/\/+$/, '').toLowerCase();
}

export function sanitizeConnectorUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new UsageError('--connector-url must be a non-empty https or loopback http URL');
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new UsageError('--connector-url must be a valid URL');
  }
  if (parsed.username || parsed.password) {
    throw new UsageError('--connector-url must not embed credentials');
  }
  const protocol = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  if (protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new UsageError('--connector-url allows http only for loopback hosts (127.0.0.1, localhost, [::1])');
    }
  } else if (protocol !== 'https:') {
    throw new UsageError('--connector-url must use https (or loopback http)');
  }
  const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname}`;
}

function sameFolder(a, b) {
  return String(a).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === String(b).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isInsideDir(parent, candidate) {
  const rel = relative(resolve(parent), resolve(candidate));
  return rel === '' || (!/^\.\.(?:[\\/]|$)/.test(rel) && !isAbsolute(rel));
}

function isInventarchServer(name, server) {
  if (server?.enabled === false || server?.disabled === true) return false;
  if (String(name).toLowerCase() === 'inventarch') return true;
  for (const field of ['url', 'httpUrl']) {
    if (typeof server?.[field] === 'string' && normalizeUrl(server[field]) === normalizeUrl(MCP_URL)) {
      return true;
    }
  }
  return false;
}

function listsInventarch(servers) {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return false;
  return Object.entries(servers).some(([name, server]) => isInventarchServer(name, server));
}

function resolveIaHomeInfo(env, home) {
  const explicit = Boolean(env.IA_HOME);
  try {
    const path = iaHome(env, home);
    return {
      path,
      configured: true,
      exists: dirExistsNonLink(path),
      source: explicit ? 'env' : 'default-home',
    };
  } catch {
    return {
      path: null,
      configured: false,
      exists: false,
      source: 'invalid-relative',
    };
  }
}

function readIaConfig(homePath) {
  if (!homePath) return null;
  return readSafeJson(join(homePath, 'config.json'));
}

function resolveHarnessOptIn({ env, iaConfig, probeFlag, noProbeFlag }) {
  if (probeFlag && noProbeFlag) {
    throw new UsageError('cannot pass both --probe-harnesses and --no-probe-harnesses');
  }
  if (noProbeFlag) return { enabled: false, source: 'flag-disabled' };
  if (probeFlag) return { enabled: true, source: 'flag' };
  if (env.IA_OFFICE_PROBE_HARNESSES === '0') return { enabled: false, source: 'env-disabled' };
  if (env.IA_OFFICE_PROBE_HARNESSES === '1') return { enabled: true, source: 'env' };
  if (iaConfig?.officeHarnessProbe === true || iaConfig?.officePresence === true) {
    return { enabled: true, source: 'config' };
  }
  if (iaConfig?.officeHarnessProbe === false || iaConfig?.officePresence === false) {
    return { enabled: false, source: 'config-disabled' };
  }
  return { enabled: false, source: 'default-opt-in-required' };
}

function hasBinaryOnPath(binName, env, platform = process.platform) {
  const rawPath = env.PATH ?? env.Path ?? '';
  if (!rawPath) return false;
  const exts = platform === 'win32'
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean).map(e => e.toLowerCase())
    : [''];
  const dirs = rawPath.split(delimiter).filter(Boolean).slice(0, 128);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, ext ? `${binName}${ext}` : binName);
      if (existsSync(candidate)) {
        try {
          if (lstatSync(candidate).isFile() || lstatSync(candidate).isSymbolicLink()) return true;
        } catch {
          // ignore unreadable PATH entry
        }
      }
    }
  }
  return false;
}

function readDockHeartbeat(homePath, harnessId, now) {
  if (!homePath) return null;
  const file = join(homePath, 'office-docks', `${harnessId}.json`);
  const parsed = readSafeJson(file, MAX_HEARTBEAT_BYTES);
  if (!parsed) return null;
  if (parsed.format !== 1 || parsed.harness !== harnessId) return null;
  if (!['active', 'connected', 'idle'].includes(parsed.state)) return null;
  if (typeof parsed.updatedAt !== 'number' || !Number.isFinite(parsed.updatedAt)) return null;
  if (now - parsed.updatedAt > DOCK_HEARTBEAT_TTL_MS || parsed.updatedAt - now > DOCK_HEARTBEAT_TTL_MS) {
    return null;
  }
  const active = parsed.state === 'active' || parsed.state === 'connected';
  const rawCount = parsed.activeSubagents;
  const activeSubagents = active && Number.isInteger(rawCount) && rawCount >= 0
    ? Math.min(rawCount, MAX_SUBAGENTS)
    : 0;
  return { active, activeSubagents };
}

function hasFreshAgyHookBuffer(homePath, now) {
  if (!homePath) return false;
  const dir = join(homePath, 'agy-hook-buffer');
  if (!dirExistsNonLink(dir)) return false;
  let names;
  try {
    names = readdirSync(dir).slice(0, MAX_BUFFER_ENTRIES);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!name.startsWith('pending-') && !name.startsWith('stop-cap-')) continue;
    const info = safeRegularStat(join(dir, name));
    if (info && info.isFile() && now - info.mtimeMs <= DOCK_HEARTBEAT_TTL_MS) {
      return true;
    }
  }
  return false;
}

function claudePaths(env, home) {
  const dir = env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR)
    ? resolve(env.CLAUDE_CONFIG_DIR)
    : join(home, '.claude');
  const jsonFile = env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR)
    ? join(resolve(env.CLAUDE_CONFIG_DIR), '.claude.json')
    : join(home, '.claude.json');
  return { dir, jsonFile };
}

function codexPaths(env, home) {
  const dir = env.CODEX_HOME && isAbsolute(env.CODEX_HOME)
    ? resolve(env.CODEX_HOME)
    : join(home, '.codex');
  return { dir, configToml: join(dir, 'config.toml') };
}

function antigravityPaths(env, home) {
  const dir = env.ANTIGRAVITY_HOME && isAbsolute(env.ANTIGRAVITY_HOME)
    ? resolve(env.ANTIGRAVITY_HOME)
    : join(home, '.gemini', 'antigravity');
  const pluginDir = join(home, '.gemini', 'config', 'plugins', 'ia');
  return {
    dir,
    pluginDir,
    mcpConfigs: [join(dir, 'mcp_config.json'), join(pluginDir, 'mcp_config.json')],
  };
}

function hasBundledConnector(pluginRoot) {
  if (!pluginRoot) return false;
  for (const rel of ['.mcp.json', '.codex-mcp.json', 'mcp_config.json', 'gemini-extension.json']) {
    const data = readSafeJson(join(pluginRoot, rel));
    if (listsInventarch(data?.mcpServers)) return true;
  }
  return false;
}

// Inspect simple server tables only. Do not infer absence from unsupported TOML.
function codexConnector(text) {
  if (text.includes('\"\"\"') || text.includes("'''")) return null;
  let name = null;
  let server = {};
  let uncertain = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      if (name && isInventarchServer(name, server)) return true;
      const match = /^\[\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]\s*(?:#.*)?$/.exec(line);
      name = match ? match[1] ?? match[2] ?? match[3] : null;
      server = {};
      if (!name && /^\[\s*mcp_servers\b/.test(line) && !line.includes('.env]')) uncertain = true;
    } else if (name && /^(enabled|url)\s*=/.test(line)) {
      const enabled = /^enabled\s*=\s*(true|false)\s*(?:#.*)?$/.exec(line);
      const url = /^url\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
      if (enabled) server.enabled = enabled[1] === 'true';
      else if (url) server.url = url[1] ?? url[2];
      else return null;
    } else if (/^mcp_servers\s*[.=]/.test(line)) uncertain = true;
  }
  if (name && isInventarchServer(name, server)) return true;
  return uncertain ? null : false;
}

function outsideHome(workspace, home) {
  if (!workspace || !home || !dirExistsNonLink(workspace) || isInsideDir(home, workspace)) return false;
  try {
    return !isInsideDir(realpathSync(home), realpathSync(workspace));
  } catch (error) {
    return error.code === 'ENOENT' && !existsSync(home);
  }
}

export async function probeConnector({
  env = process.env,
  home = homedir(),
  workspace = null,
  iaHomePath = null,
  pluginRoot = PLUGIN_ROOT,
  connectorUrl = null,
  checkReachability = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const url = connectorUrl ? sanitizeConnectorUrl(connectorUrl) : MCP_URL;
  const sources = [];
  let bundled = false;
  let userConfigured = false;
  let incomplete = false;
  function config(path, read = readSafeJson) {
    try { lstatSync(path); } catch (error) {
      if (error.code !== 'ENOENT') incomplete = true;
      return null;
    }
    const value = read(path);
    if (value === null) incomplete = true;
    return value;
  }
  if (!outsideHome(workspace, iaHomePath ?? resolveIaHomeInfo(env, home).path)) workspace = null;

  if (hasBundledConnector(pluginRoot)) {
    bundled = true;
    sources.push('bundled-plugin-mcp');
  }
  if (typeof env.INVENTARCH_DESIGN_BINDING === 'string' && env.INVENTARCH_DESIGN_BINDING.trim()) {
    userConfigured = true;
    sources.push('design-binding-env');
  }

  const claude = claudePaths(env, home);
  const claudeConfig = config(claude.jsonFile);
  if (listsInventarch(claudeConfig?.mcpServers)) {
    userConfigured = true;
    sources.push('claude-user-config');
  }
  if (workspace && claudeConfig?.projects && typeof claudeConfig.projects === 'object') {
    for (const [folder, project] of Object.entries(claudeConfig.projects)) {
      if (sameFolder(folder, workspace) && listsInventarch(project?.mcpServers)) {
        userConfigured = true;
        sources.push('claude-project-config');
        break;
      }
    }
  }

  if (workspace) {
    const resolvedWorkspace = resolve(workspace);
    const workspaceMcp = config(join(resolvedWorkspace, '.mcp.json'));
    if (listsInventarch(workspaceMcp?.mcpServers)) {
      userConfigured = true;
      sources.push('workspace-mcp-json');
    }
  }

  const codex = codexPaths(env, home);
  const codexToml = config(codex.configToml, readSafeText);
  const detected = codexToml === null ? false : codexConnector(codexToml);
  if (detected === null) incomplete = true;
  if (detected) {
    userConfigured = true;
    sources.push('codex-config-toml');
  }

  const agy = antigravityPaths(env, home);
  for (const cfgPath of agy.mcpConfigs) {
    if (listsInventarch(config(cfgPath)?.mcpServers)) {
      userConfigured = true;
      sources.push('antigravity-mcp-config');
      break;
    }
  }

  if (!userConfigured && incomplete) userConfigured = null;
  const configured = bundled || userConfigured;
  let reachable = null;
  let status = configured === null ? 'unknown' : configured ? 'configured' : 'unconfigured';

  if (checkReachability && configured) {
    if (typeof fetchImpl !== 'function') {
      reachable = false;
      status = 'unreachable';
    } else {
      try {
        const response = await fetchImpl(url, {
          method: 'HEAD',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const code = Number(response?.status ?? 0);
        reachable = (code >= 200 && code < 300) || code === 401 || code === 403 || code === 405;
        status = reachable ? 'reachable' : 'unreachable';
      } catch {
        reachable = false;
        status = 'unreachable';
      }
    }
  }

  return {
    provider: 'inventarch',
    url,
    configured,
    userConfigured,
    bundled,
    sources: [...new Set(sources)].sort(),
    reachable,
    status,
    credentialsEmitted: false,
  };
}

export function probeHarnesses({
  env = process.env,
  home = homedir(),
  iaHomePath = null,
  optIn = { enabled: false, source: 'default-opt-in-required' },
  now = Date.now(),
  platform = process.platform,
} = {}) {
  if (!optIn.enabled) {
    return {
      probed: false,
      optInSource: optIn.source,
      activeCount: 0,
      presentCount: 0,
      docks: HARNESS_IDS.map(id => ({
        id,
        label: HARNESS_LABELS[id],
        probed: false,
        present: false,
        active: false,
        status: 'not-probed',
        signals: [],
        activeSubagents: 0,
      })),
    };
  }

  const claude = claudePaths(env, home);
  const codex = codexPaths(env, home);
  const agy = antigravityPaths(env, home);

  const docks = HARNESS_IDS.map(id => {
    const signals = [];
    if (id === 'claude') {
      if (dirExistsNonLink(claude.dir) || fileExistsNonLink(claude.jsonFile)) signals.push('config-dir');
    } else if (id === 'codex') {
      if (dirExistsNonLink(codex.dir) || fileExistsNonLink(codex.configToml)) signals.push('config-dir');
    } else if (id === 'antigravity') {
      if (dirExistsNonLink(agy.dir) || dirExistsNonLink(agy.pluginDir)) signals.push('config-dir');
    }

    if (hasBinaryOnPath(HARNESS_BINS[id], env, platform)) {
      signals.push('cli-on-path');
    }

    const sessionActive = HARNESS_SESSION_ENVS[id].some(name => typeof env[name] === 'string' && env[name].trim().length > 0);
    if (sessionActive) signals.push('session-env');

    const heartbeat = readDockHeartbeat(iaHomePath, id, now);
    if (heartbeat) signals.push('dock-heartbeat');

    const bufferActive = id === 'antigravity' && hasFreshAgyHookBuffer(iaHomePath, now);
    if (bufferActive) signals.push('hook-buffer');

    const active = Boolean(sessionActive || heartbeat?.active || bufferActive);
    const present = signals.length > 0;
    const status = active ? 'active' : present ? 'present' : 'absent';
    const activeSubagents = heartbeat?.activeSubagents ?? 0;

    return {
      id,
      label: HARNESS_LABELS[id],
      probed: true,
      present,
      active,
      status,
      signals: [...new Set(signals)].sort(),
      activeSubagents,
    };
  });

  return {
    probed: true,
    optInSource: optIn.source,
    activeCount: docks.filter(d => d.active).length,
    presentCount: docks.filter(d => d.present).length,
    docks,
  };
}

export async function collectOfficeStatus({
  env = process.env,
  home = homedir(),
  workspace = null,
  pluginRoot = PLUGIN_ROOT,
  probeHarnessesFlag = false,
  noProbeHarnessesFlag = false,
  checkReachability = false,
  connectorUrl = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  platform = process.platform,
} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    throw new UsageError(`--timeout-ms must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
  }
  const homeInfo = resolveIaHomeInfo(env, home);
  const iaConfig = readIaConfig(homeInfo.path);
  const optIn = resolveHarnessOptIn({
    env,
    iaConfig,
    probeFlag: probeHarnessesFlag,
    noProbeFlag: noProbeHarnessesFlag,
  });

  const connector = await probeConnector({
    env,
    home,
    workspace,
    iaHomePath: homeInfo.path,
    pluginRoot,
    connectorUrl,
    checkReachability,
    timeoutMs,
    fetchImpl,
  });

  const harnesses = probeHarnesses({
    env,
    home,
    iaHomePath: homeInfo.path,
    optIn,
    now,
    platform,
  });

  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    readOnly: true,
    iaHome: {
      configured: homeInfo.configured,
      exists: homeInfo.exists,
      source: homeInfo.source,
    },
    connector,
    harnesses,
  };
}

export async function run(argv, deps = {}) {
  const { options } = parseArgs(argv, SPEC, { positionals: 0 });
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (options['timeout-ms'] !== undefined) {
    if (!/^\d+$/.test(options['timeout-ms'])) {
      throw new UsageError(`--timeout-ms must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
    }
    timeoutMs = Number.parseInt(options['timeout-ms'], 10);
  }
  return collectOfficeStatus({
    ...deps,
    workspace: options.workspace ?? null,
    probeHarnessesFlag: Boolean(options['probe-harnesses']),
    noProbeHarnessesFlag: Boolean(options['no-probe-harnesses']),
    checkReachability: Boolean(options['check-reachability']),
    connectorUrl: options['connector-url'] ?? null,
    timeoutMs,
  });
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
})();

if (isMain) {
  try {
    const result = await run(process.argv.slice(2));
    printJson(result);
  } catch (error) {
    if (error?.code === 'IA-CORE-USAGE') {
      process.stderr.write(USAGE);
      process.exit(2);
    }
    process.exit(refuse(error));
  }
}
