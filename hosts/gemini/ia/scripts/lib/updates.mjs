// The session-start update notice (decision public-update-notice). At startup only, at most once in 24 hours, one GET of
// the versions this catalogue publishes: no headers or parameters of ours, no redirect, 1.5 s and 16 KiB at most. The
// attempt is recorded in the IA home before fetching. Only a strict x.y.z is taken from the answer and only the fixed
// lines below are printed, to the person (systemMessage), never into the model's context. Nothing is updated. Off by
// "updates": "off" in <IA home>/config.json, IA_NO_UPDATE_CHECK=1 or a non-empty CI. Every failure is silent. The request
// runs in a child process that is killed at CHILD_MS, so a stalled lookup, connect or handshake cannot hold the hook.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iaHome } from './home.mjs';
import { installedKits, kitsDir, listKits, printableRow, upgradeCommand } from './kit.mjs';
import { compareVersions } from './releases.mjs';

export const FEED_URL = 'https://raw.githubusercontent.com/inventarch/marketplace/stable/releases/latest.json';
const FEED_FORMAT = 'inventarch-marketplace.latest.v1';
const DAY_MS = 24 * 3_600_000;
const TIMEOUT_MS = 1500;
const CHILD_MS = 2000;
const MAX_BYTES = 16 * 1024;
const STRICT = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const version = value => (typeof value === 'string' && STRICT.test(value) ? value : null);
const readJson = path => { try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

// The command that updates this plugin on each host that runs the bootstrap.
const HOW = {
  claude: 'Update with: claude plugin update ia@inventarch (auto-update can be turned on in /plugin > Marketplaces).',
  gemini: 'Update with: gemini extensions update ia (a linked checkout updates with git pull).',
  antigravity: 'Update your inventarch/marketplace checkout with git pull (and copy hosts/antigravity/ia again if you installed it globally).',
};

// This plugin's version, from whichever host manifest the installed folder has.
function ownVersion() {
  for (const manifest of ['.claude-plugin/plugin.json', 'plugin.json', 'gemini-extension.json', '.codex-plugin/plugin.json']) {
    const found = version(readJson(new URL(`../../${manifest}`, import.meta.url))?.version);
    if (found) return found;
  }
  return null;
}

async function fetchLatest(fetch) {
  const abort = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error('timeout')); }, TIMEOUT_MS); });
  const read = async () => {
    const response = await fetch(FEED_URL, { redirect: 'error', signal: abort.signal });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) { abort.abort(); throw new Error('too large'); }
      chunks.push(chunk);
    }
    const feed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return feed?.format === FEED_FORMAT ? version(feed.plugins?.ia) : null;
  };
  try { return await Promise.race([read(), deadline]); } finally { clearTimeout(timer); }
}

// The same request in a child of this file (--fetch), which prints the version; whatever it is stuck in dies with it.
function fetchInChild() {
  const ran = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--fetch'], { encoding: 'utf8', timeout: CHILD_MS, killSignal: 'SIGKILL', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return version(ran.stdout?.trim());
}

// The newest published ia version, from the day's cache or one fetch.
async function latestPlugin(home, fetch, now) {
  const file = join(home, 'update-check.json');
  const cache = readJson(file);
  const known = version(cache?.ia);
  if (Number.isFinite(cache?.attempted) && Math.abs(now - cache.attempted) < DAY_MS) return known;
  const record = ia => {
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ attempted: now, ia })}\n`);
    renameSync(temporary, file);
  };
  mkdirSync(home, { recursive: true });
  record(known);
  const latest = fetch ? await fetchLatest(fetch) : fetchInChild();
  if (latest) record(latest);
  return latest ?? known;
}

// The repository's locked kits behind the ones this plugin carries, as "id old -> new".
function behindKits(root, env) {
  const carried = new Map(listKits(kitsDir(env)).map(k => [k.id, k.latest?.version]));
  return installedKits(root).filter(k => printableRow(k) && carried.get(k.id) && compareVersions(k.version, carried.get(k.id)) < 0).map(k => `${k.id} ${k.version} -> ${carried.get(k.id)}`);
}

// The notice lines for one session start, or null.
export async function updateNotice({ env = process.env, source, host, root = null, fetch = null, now = Date.now() } = {}) {
  if (source !== 'startup' || env.IA_NO_UPDATE_CHECK === '1' || (env.CI ?? '') !== '') return null;
  let home;
  try { home = iaHome(env); } catch { return null; }
  if (readJson(join(home, 'config.json'))?.updates === 'off') return null;
  const lines = [];
  try {
    const mine = ownVersion(), latest = await latestPlugin(home, fetch, now);
    if (mine && latest && compareVersions(mine, latest) < 0) lines.push(`InventArch: ia plugin ${latest} is available; this session runs ${mine}. ${HOW[host]}`);
  } catch { /* offline, refused or unwritable: say nothing */ }
  try {
    const behind = root ? behindKits(root, env) : [];
    if (behind.length) lines.push(`InventArch: this repository's lock is behind the kits this plugin carries (${behind.join(', ')}). Preview with ${upgradeCommand(root, null, false)}, then add --apply.`);
  } catch { /* an unreadable lock says nothing here */ }
  return lines.join('\n') || null;
}

if (process.argv[2] === '--fetch' && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchLatest(globalThis.fetch).then(found => { if (found) process.stdout.write(found); }, () => { /* silent */ });
}
