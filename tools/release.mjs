#!/usr/bin/env node
// Release notes and automatic plugin releases (decision public-automatic-releases). A pull request that changes a
// plugin's shipped bytes adds a note under releases/pending/ and never edits a version. When Gates passes on main, the
// Release workflow (.github/workflows/release.yml) stamps that commit with the next version and commits it to the
// `stable` branch. That branch holds the state: a note is used once a changeset there records its id for the plugin, and
// the stable commit's last parent is the main commit it released. Main never records a used note.
//   node tools/release.mjs note --plugin <name> --bump <patch|minor|major|none> --title <t> --summary <s> [--id <id>]
//   node tools/release.mjs check                         every pending note and changeset is well formed
//   node tools/release.mjs plan --base <ref>             the release this commit would make after <ref>
//   node tools/release.mjs stamp --base <ref>            write that release into the working tree
//   node tools/release.mjs prune --base <ref>            remove the notes <ref> already released
//   node tools/release.mjs show <tag>                    one changeset as release notes
//   node tools/release.mjs notes <changeset file>        the same, for a changeset read from another commit
// <ref> is the last release: `stable`, or a <plugin>-v<version> tag before stable exists. stamp raises both manifests,
// the Codex launcher, sources.lock.json pluginVersion and the CHANGELOG, carries the changesets and CHANGELOG of <ref>
// forward, records releases/changesets/<plugin>-<version>.json and releases/latest.json, and removes the notes; run
// python tools/selection.py --write after it. A note with bump none satisfies the consistency check but never starts a
// release. Built-ins only: the workflow runs this with a write token and no dependency install. Exit 0 on success, 1 on
// a refusal, 2 on bad usage.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHostPlugins } from './build-host-plugins.mjs';

export const NOTE_FORMAT = 'inventarch-marketplace.release-note.v1';
export const CHANGESET_FORMAT = 'inventarch-marketplace.changeset.v1';
const BUMPS = ['none', 'patch', 'minor', 'major'];
export const LATEST_FORMAT = 'inventarch-marketplace.latest.v1';
const PENDING = 'releases/pending';
const CHANGESETS = 'releases/changesets';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const USAGE = `usage:
  node tools/release.mjs note --plugin <name> --bump <patch|minor|major|none> --title <t> --summary <s> [--id <id>]
  node tools/release.mjs check
  node tools/release.mjs plan --base <ref>
  node tools/release.mjs stamp --base <ref>
  node tools/release.mjs prune --base <ref>
  node tools/release.mjs show <plugin>-v<version>
  node tools/release.mjs notes <changeset file>
`;

const readJson = (root, rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
const writeText = (root, rel, text) => writeFileSync(join(root, rel), text, { encoding: 'utf8' });
const jsonText = value => `${JSON.stringify(value, null, 2)}\n`;

export function plugins(root) {
  return readJson(root, '.claude-plugin/marketplace.json').plugins.map(p => p.name).sort();
}

function files(root, dir) {
  const full = join(root, dir);
  return existsSync(full) ? readdirSync(full).filter(n => n.endsWith('.json')).sort() : [];
}

// A bare @word is a GitHub mention wherever release notes are published; IA words go in backticks.
export function mentions(text) {
  return [...text.replace(/(`+)(?:(?!\1).)+?\1/g, ' ').matchAll(/(?:^|[^\w`/.])@([A-Za-z0-9][\w-]*)/g)].map(m => `@${m[1]}`);
}

export function noteProblems(note, known, name = 'note') {
  const problems = [];
  if (!note || typeof note !== 'object' || Array.isArray(note)) return [`${name}: not a JSON object`];
  const keys = Object.keys(note).sort().join(',');
  if (keys !== 'bump,format,plugins,summary,title') problems.push(`${name}: keys must be exactly format, bump, title, summary and plugins (found ${keys})`);
  if (note.format !== NOTE_FORMAT) problems.push(`${name}: format must be ${NOTE_FORMAT}`);
  if (!BUMPS.includes(note.bump)) problems.push(`${name}: bump must be one of ${BUMPS.join(', ')}`);
  for (const field of ['title', 'summary']) {
    if (typeof note[field] !== 'string' || !note[field].trim()) problems.push(`${name}: ${field} must be a non-empty string`);
    else if (note[field] !== note[field].trim()) problems.push(`${name}: ${field} has leading or trailing whitespace`);
    else for (const m of mentions(note[field])) problems.push(`${name}: ${field} names ${m} bare; put it in backticks`);
  }
  if (typeof note.title === 'string' && note.title.includes('\n')) problems.push(`${name}: title is one line`);
  if (!Array.isArray(note.plugins) || note.plugins.length === 0) problems.push(`${name}: plugins must list at least one plugin`);
  else {
    if (new Set(note.plugins).size !== note.plugins.length || note.plugins.join() !== [...note.plugins].sort().join()) problems.push(`${name}: plugins must be sorted and unique`);
    for (const p of note.plugins) if (!known.includes(p)) problems.push(`${name}: no plugin ${p} in the catalogue`);
  }
  return problems;
}

export function changesetProblems(changeset, known, name) {
  const problems = [];
  if (changeset?.format !== CHANGESET_FORMAT) problems.push(`${name}: format must be ${CHANGESET_FORMAT}`);
  if (!known.includes(changeset?.plugin)) problems.push(`${name}: no plugin ${changeset?.plugin} in the catalogue`);
  for (const field of ['version', 'previous']) if (!SEMVER.test(changeset?.[field] ?? '')) problems.push(`${name}: ${field} must be a release version`);
  if (!BUMPS.slice(1).includes(changeset?.bump)) problems.push(`${name}: bump must be patch, minor or major`);
  if (name !== `${changeset?.plugin}-${changeset?.version}.json`) problems.push(`${name}: the file is named <plugin>-<version>.json`);
  if (!Array.isArray(changeset?.notes) || changeset.notes.length === 0) problems.push(`${name}: notes must list the notes it consumed`);
  else for (const note of changeset.notes) {
    if (!ID.test(note?.id ?? '')) problems.push(`${name}: a note id must be lower-case words joined by hyphens`);
    const { id: _id, ...rest } = note ?? {};
    problems.push(...noteProblems({ format: NOTE_FORMAT, plugins: [changeset?.plugin], ...rest }, known, `${name} ${note?.id}`));
  }
  return problems;
}

export function readPending(root) {
  return files(root, PENDING).map(file => ({ id: file.slice(0, -5), file: `${PENDING}/${file}`, note: readJson(root, `${PENDING}/${file}`) }));
}

export function check(root) {
  const known = plugins(root);
  const problems = [];
  for (const { id, file } of readPending(root)) {
    if (!ID.test(id)) problems.push(`${file}: the id must be lower-case words joined by hyphens`);
    let note;
    try { note = readJson(root, file); } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    problems.push(...noteProblems(note, known, file));
  }
  for (const file of files(root, CHANGESETS)) {
    let changeset;
    try { changeset = readJson(root, `${CHANGESETS}/${file}`); } catch (error) { problems.push(`${CHANGESETS}/${file}: ${error.message}`); continue; }
    problems.push(...changesetProblems(changeset, known, file));
  }
  return problems;
}

export function bumpVersion(version, bump) {
  const [, major, minor, patch] = version.match(SEMVER).map(Number);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// What <ref> released: its files, and the main commit they were made from. A stable commit's last parent is that commit;
// a tag made before stable existed names it directly.
export function lastRelease(root, ref) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const list = dir => git('ls-tree', '-r', '--name-only', commit, '--', dir).split('\n').filter(Boolean);
  const show = rel => git('show', `${commit}:${rel}`);
  const stamped = list('releases/latest.json').length > 0;
  const source = stamped ? git('rev-list', '--parents', '-n', '1', commit).trim().split(' ').at(-1) : commit;
  if (stamped && source === commit) throw new Error(`${ref} is a stamped release without the main commit it released`);
  return { commit, source, list, show };
}

// Which notes a release up to <ref> used for a plugin, by id: a later edit of a used note releases nothing.
function usedNotes(last) {
  const used = new Set();
  for (const file of last.list(CHANGESETS)) {
    const { plugin, notes } = JSON.parse(last.show(file));
    for (const { id } of notes) used.add(`${plugin}/${id}`);
  }
  return (id, plugin) => used.has(`${plugin}/${id}`);
}

// The version a plugin was last released with; one that <ref> does not hold yet starts from its own.
function previousVersion(root, last, plugin) {
  const rel = manifestOf(plugin);
  return last.list(rel).length ? JSON.parse(last.show(rel)).version : readJson(root, rel).version;
}

// The release each plugin with a fresh note that bumps would get; plugins whose notes are all bump none stay unreleased.
export function plan(root, last) {
  const used = usedNotes(last);
  const fresh = readPending(root).filter(p => p.note.plugins.some(plugin => !used(p.id, plugin)));
  const releases = [];
  for (const plugin of plugins(root)) {
    const notes = fresh.filter(p => p.note.plugins.includes(plugin) && !used(p.id, plugin));
    const bump = notes.reduce((top, p) => (BUMPS.indexOf(p.note.bump) > BUMPS.indexOf(top) ? p.note.bump : top), 'none');
    if (bump === 'none') continue;
    const previous = previousVersion(root, last, plugin);
    releases.push({ plugin, previous, version: bumpVersion(previous, bump), bump, notes });
  }
  return { action: releases.length ? 'release' : 'none', pending: fresh.length, releases };
}

const sentence = text => (/[.!?]$/.test(text) ? text : `${text}.`);

export function changelogEntry(release) {
  const bumping = release.notes.filter(n => n.note.bump !== 'none');
  const lead = `${bumping.map(n => n.note.title).join('; ')}.`;
  const items = release.notes.map(n => `- **${sentence(n.note.title)}** ${n.note.summary}`);
  return `## ${release.version}\n\n${lead}\n\n${items.join('\n')}\n`;
}

export function changesetFor(release) {
  return {
    format: CHANGESET_FORMAT, plugin: release.plugin, version: release.version, previous: release.previous, bump: release.bump,
    notes: release.notes.map(n => ({ id: n.id, bump: n.note.bump, title: n.note.title, summary: n.note.summary })),
  };
}

export function releaseNotes(changeset) {
  const items = changeset.notes.map(n => `- **${sentence(n.title)}** ${n.summary}`);
  return `${changeset.plugin} ${changeset.version} (${changeset.bump}, from ${changeset.previous}).\n\n${items.join('\n')}\n`;
}

const manifestOf = plugin => `plugins/${plugin}/.claude-plugin/plugin.json`;

function setVersion(root, rel, to) {
  const from = readJson(root, rel).version;
  const text = readFileSync(join(root, rel), 'utf8');
  if (!text.includes(`"version": "${from}"`)) throw new Error(`${rel}: no "version": "${from}" to replace`);
  writeText(root, rel, text.replace(`"version": "${from}"`, `"version": "${to}"`));
}

function setPluginVersion(root, plugin, version) {
  const current = readJson(root, manifestOf(plugin)).version;
  for (const host of ['.claude-plugin', '.codex-plugin']) setVersion(root, `plugins/${plugin}/${host}/plugin.json`, version);
  const launcher = `plugins/${plugin}/.codex-mcp.json`;
  if (plugin === 'ia' && existsSync(join(root, launcher))) {
    const spec = readJson(root, launcher);
    const args = spec.mcpServers.ia.args;
    if (args[0] === '-e') {
      if (args[2] !== current) throw new Error('Launcher cache version drift');
      args[2] = version;
      writeText(root, launcher, jsonText(spec));
    }
  }
  const lock = readFileSync(join(root, 'sources.lock.json'), 'utf8');
  const pinned = new RegExp(`("pluginVersion": \\{[^}]*"${plugin}": ")${current.replaceAll('.', '\\.')}"`);
  if (!pinned.test(lock)) throw new Error(`sources.lock.json: pluginVersion ${plugin} is not ${current}`);
  writeText(root, 'sources.lock.json', lock.replace(pinned, `$1${version}"`));
}

// The newest released version of everything a consumer may hold, for the update notice.
export function latest(root) {
  const released = readJson(root, 'sources.lock.json').released;
  const publicKits = 'packages/public-kits/package.json';
  const kits = existsSync(join(root, publicKits)) ? readJson(root, publicKits) : null;
  return {
    format: LATEST_FORMAT,
    plugins: Object.fromEntries(plugins(root).map(p => [p, readJson(root, manifestOf(p)).version])),
    cli: released.cli, door: released.cli,
    ...(kits ? { publicKits: kits.version, kits: Object.fromEntries(kits.ia.kits.map(k => [k.id, k.version])) } : {}),
  };
}

export function stamp(root, last, result) {
  const released = new Map(result.releases.map(r => [r.plugin, r]));
  mkdirSync(join(root, CHANGESETS), { recursive: true });
  for (const file of last.list(CHANGESETS)) writeText(root, file, last.show(file));
  for (const plugin of plugins(root)) {
    const release = released.get(plugin);
    // A plugin with nothing to release keeps the version it was last released with.
    const version = release?.version ?? previousVersion(root, last, plugin);
    setPluginVersion(root, plugin, version);
    const changelog = `plugins/${plugin}/CHANGELOG.md`;
    const text = last.list(changelog).length ? last.show(changelog) : readFileSync(join(root, changelog), 'utf8');
    if (!release) { writeText(root, changelog, text); continue; }
    const at = text.indexOf('\n## ');
    if (!text.startsWith('# Changelog\n') || at < 0) throw new Error(`${changelog}: expected "# Changelog" and an earlier entry`);
    writeText(root, changelog, `${text.slice(0, at + 1)}${changelogEntry(release)}\n${text.slice(at + 1)}`);
    writeText(root, `${CHANGESETS}/${plugin}-${version}.json`, jsonText(changesetFor(release)));
  }
  for (const { file } of readPending(root)) rmSync(join(root, file));
  writeText(root, 'releases/latest.json', jsonText(latest(root)));
  if (existsSync(join(root, 'hosts'))) buildHostPlugins(root, { write: true });
}

function slugId(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 7).join('-');
}

function options(rest, allowed) {
  const found = {};
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i];
    if (!key.startsWith('--') || !allowed.includes(key.slice(2))) return null;
    if (i + 1 >= rest.length) return null;
    found[key.slice(2)] = rest[++i];
  }
  return found;
}

export function main(argv, root = fileURLToPath(new URL('../', import.meta.url)), out = t => process.stdout.write(t), err = t => process.stderr.write(t)) {
  const [verb, ...rest] = argv;
  const refuse = problems => { err(`Release refused:\n${problems.map(p => `  ${p}`).join('\n')}\n`); return 1; };
  if (verb === 'note') {
    const o = options(rest, ['plugin', 'bump', 'title', 'summary', 'id']);
    if (!o || !o.plugin || !o.bump || !o.title || !o.summary) { err(USAGE); return 2; }
    const note = { format: NOTE_FORMAT, bump: o.bump, title: o.title.trim(), summary: o.summary.trim(), plugins: o.plugin.split(',').map(s => s.trim()).sort() };
    const id = o.id ?? slugId(note.title);
    const file = `${PENDING}/${id}.json`;
    const problems = noteProblems(note, plugins(root), file);
    if (!ID.test(id)) problems.push(`${file}: the id must be lower-case words joined by hyphens`);
    if (existsSync(join(root, file))) problems.push(`${file}: a note with this id is already pending; pass --id`);
    if (problems.length) return refuse(problems);
    mkdirSync(join(root, PENDING), { recursive: true });
    writeText(root, file, jsonText(note));
    out(`${file} written\n`);
    return 0;
  }
  if (verb === 'check' && rest.length === 0) {
    const problems = check(root);
    if (problems.length) return refuse(problems);
    out(`release notes: ${readPending(root).length} pending, ${files(root, CHANGESETS).length} changesets, all well formed\n`);
    return 0;
  }
  if (['plan', 'stamp', 'prune'].includes(verb)) {
    const o = options(rest, ['base']);
    if (!o?.base) { err(USAGE); return 2; }
    const problems = check(root);
    if (problems.length) return refuse(problems);
    const last = lastRelease(root, o.base);
    if (verb === 'prune') {
      const used = usedNotes(last);
      const released = readPending(root).filter(p => p.note.plugins.every(plugin => used(p.id, plugin)));
      for (const { file } of released) rmSync(join(root, file));
      out(jsonText({ removed: released.map(p => p.file) }));
      return 0;
    }
    const result = plan(root, last);
    if (verb === 'stamp' && result.action === 'release') stamp(root, last, result);
    out(jsonText({
      action: result.action, pending: result.pending, stamped: verb === 'stamp' && result.action === 'release',
      title: result.releases.map(r => `${r.plugin} ${r.version}`).join(', '),
      releases: result.releases.map(r => ({ plugin: r.plugin, tag: `${r.plugin}-v${r.version}`, previous: r.previous, version: r.version, bump: r.bump, notes: r.notes.map(n => n.id) })),
    }));
    return 0;
  }
  if (verb === 'show' && rest.length === 1) {
    const match = rest[0].match(/^([a-z0-9-]+)-v(\d+\.\d+\.\d+)$/);
    const file = match && `${CHANGESETS}/${match[1]}-${match[2]}.json`;
    if (!file || !existsSync(join(root, file))) return refuse([`no changeset for ${rest[0]}`]);
    out(releaseNotes(readJson(root, file)));
    return 0;
  }
  if (verb === 'notes' && rest.length === 1) {
    out(releaseNotes(JSON.parse(readFileSync(rest[0], 'utf8'))));
    return 0;
  }
  err(USAGE);
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) process.exitCode = main(process.argv.slice(2));
