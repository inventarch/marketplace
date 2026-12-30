// kit.mjs add --from <x>.ia.tgz: an IA distribution archive (what the account connector returns) installs into the IA
// home once the pinned CLI repacks what was read from it to the very same bytes. The real-CLI cases use
// IA_CORE_TEST_CLI, or the repository's installed @inventarch/cli.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { resolveCli } from '../scripts/lib/cli.mjs';
import { buildKit, findKit } from '../scripts/lib/kit.mjs';
import { envFor, fakeCli, makeKit, run, sandbox } from './helpers/fixtures.mjs';

const REPO_CLI = fileURLToPath(new URL('../../../node_modules/@inventarch/cli/dist/main.js', import.meta.url));
const CLI = process.env.IA_CORE_TEST_CLI ?? (existsSync(REPO_CLI) ? REPO_CLI : null);
const CARRIED = fileURLToPath(new URL('../config/kits', import.meta.url));

function setup(t, cli) {
  const dir = sandbox(t, 'ia-core-archive-');
  const kitsDir = join(dir, 'kits'), home = join(dir, 'ia-home');
  mkdirSync(home, { recursive: true });
  // The plugin under test carries one other kit: its lock pins the language base.
  const other = makeKit(kitsDir, { folder: 'alpha', id: 'inventarch/alpha-kit' });
  copyFileSync(join(CARRIED, 'ia-kb', '.ia', 'distributions.lock.json'), join(other.dir, '.ia', 'distributions.lock.json'));
  const env = { ...envFor({ cli: cli ?? fakeCli(dir), kitsDir, temp: dir }), IA_HOME: home };
  delete env.IA_CORE_NO_HOME_KITS;
  return { dir, home, env, kit: (...args) => run('kit.mjs', args, env) };
}

// A minimal ustar.gz: [[path, text, type?]].
function tgz(entries) {
  const chunks = [];
  for (const [path, text, type = '0'] of entries) {
    const content = Buffer.from(text), header = Buffer.alloc(512);
    header.write(path, 0);
    header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
    header.write(content.length.toString(8).padStart(11, '0') + '\0', 124); header.write('00000000000\0', 136);
    header.write('        ', 148); header.write(type, 156); header.write('ustar\0' + '00', 257);
    header.write(header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    chunks.push(header, content, Buffer.alloc((512 - (content.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = files => JSON.stringify({
  id: 'inventarch/evil-kit', version: '1.0.0', engine: '^0.1.1', language: ['1.0'], distribution: 'workspace-system/definition/distribution/evil-distribution',
  dependencies: [{ id: 'inventarch/language', range: '^3.0.0' }], license: 'Apache-2.0', description: 'x',
  files: files.map(([path, text]) => ({ path, role: 'source', bytes: Buffer.byteLength(text), sha256: sha(text) })),
});

test('a distribution archive that escapes, links, lies about its files or its name is refused and nothing is written', t => {
  const s = setup(t);
  const good = [['.ia/src/a.ia', 'a']];
  for (const [name, entries, expected] of [
    ['escape', [['../outside', 'x'], ['distribution.json', manifest([['../outside', 'x']])]], /unsafe path/],
    ['link', [['.ia/src/a.ia', '', '2'], ['distribution.json', manifest([['.ia/src/a.ia', '']])]], /not a regular file/],
    ['tampered', [['.ia/src/a.ia', 'b'], ['distribution.json', manifest(good)]], /does not match its manifest/],
    ['extra', [...good, ['more.txt', 'm'], ['distribution.json', manifest(good)]], /does not match its manifest/],
    ['control', [...good, ['releases.json', '{}'], ['distribution.json', manifest([...good, ['releases.json', '{}']])]], /unsafe path/],
    ['f'.repeat(64), [...good, ['distribution.json', manifest(good)]], /is not the digest its name states/],
  ]) {
    const path = join(s.dir, `${name}.ia.tgz`);
    writeFileSync(path, tgz(entries));
    const refused = s.kit('add', '--from', path, '--apply');
    assert.equal(refused.status, 1, `${name}: ${refused.stdout}`);
    assert.equal(refused.json.error.code, 'IA-CORE-KIT-ARCHIVE', refused.stdout);
    assert.match(refused.json.error.message, expected, name);
  }
  assert.equal(existsSync(join(s.home, 'kits')), false);
  assert.equal(existsSync(join(s.dir, 'outside')), false);
});

test('a *.ia.tgz that cannot be read as a distribution archive is refused, never extracted by tar', t => {
  const s = setup(t);
  const kit = makeKit(join(s.dir, 'loose'), { folder: 'loose', id: 'inventarch/loose-kit' });
  const plain = join(s.dir, 'plain.tar');
  assert.equal(spawnSync('tar', ['-cf', 'plain.tar', '-C', 'loose', 'loose'], { cwd: s.dir }).status, 0);
  const tar = readFileSync(plain);
  for (const [name, bytes, expected] of [
    ['nocontrol', gzipSync(tar), /distribution\.json/],
    ['nogzip', tar, /not a readable/],
    ['garbage', gzipSync(Buffer.alloc(1024, 7)), /not a readable|distribution\.json/],
    ['bomb', gzipSync(Buffer.alloc(65 * 1024 * 1024)), /not a readable/],
    ['a'.repeat(64), gzipSync(tar), /is not the digest its name states/],
  ]) {
    const path = join(s.dir, `${name}.ia.tgz`);
    writeFileSync(path, bytes);
    const refused = s.kit('add', '--from', path, '--apply');
    assert.equal(refused.status, 1, `${name}: ${refused.stdout}`);
    assert.equal(refused.json.error.code, 'IA-CORE-KIT-ARCHIVE', refused.stdout);
    assert.match(refused.json.error.message, expected, name);
  }
  assert.equal(existsSync(join(s.home, 'kits')), false);
  assert.ok(kit.dir);
});

test('a released archive installs into the IA home and then into a repository', { skip: !CLI && 'install @inventarch/cli or set IA_CORE_TEST_CLI' }, t => {
  const s = setup(t, CLI);
  const released = findKit('inventarch/ia-kb-kit', CARRIED);
  const built = buildKit(released, resolveCli(s.dir, { env: s.env }));
  t.after(built.cleanup);
  assert.equal(built.digest, released.latest.archive);
  const archive = join(s.dir, `${built.digest}.ia.tgz`);
  copyFileSync(built.archive, archive);
  const preview = s.kit('add', '--from', archive);
  assert.equal(preview.status, 0, preview.stdout);
  assert.equal(preview.json.wouldInstall, true);
  assert.equal(existsSync(join(s.home, 'kits')), false);
  const applied = s.kit('add', '--from', archive, '--apply');
  assert.equal(applied.json.installed, true, applied.stdout);
  assert.equal(applied.json.archive, built.digest);
  assert.equal(s.kit('add', '--from', archive, '--apply').json.already, true);
  const listed = s.kit('list').json.kits.find(k => k.id === released.id);
  assert.deepEqual([listed.origin, listed.latest.archive], ['home', built.digest]);
  assert.equal(s.kit('check', released.id).json.status, 'passed');
  const repo = join(s.dir, 'repo');
  mkdirSync(repo);
  const inited = spawnSync(process.execPath, [CLI, 'init', repo, '--host', 'none', '--apply', '--yes'], { env: s.env, encoding: 'utf8' });
  assert.equal(inited.status, 0, inited.stdout + inited.stderr);
  const added = s.kit('add', released.id, repo, '--apply');
  assert.equal(added.status, 0, added.stdout);
  assert.equal(JSON.parse(readFileSync(join(repo, '.ia', 'distributions.lock.json'), 'utf8')).packages.find(p => p.id === released.id).archive, built.digest);
  // The same content in another gzip envelope is not the released archive: it does not repack, and says so.
  const other = join(s.dir, 'rewrapped.ia.tgz');
  writeFileSync(other, gzipSync(gunzipSync(readFileSync(archive)), { level: 1 }));
  const refused = s.kit('add', '--from', other, '--apply');
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.json.error.message, /is not supported/);
});
