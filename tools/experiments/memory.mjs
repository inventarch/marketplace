// SPDX-License-Identifier: Apache-2.0
// Local experiment only. Never imported by the plugin or any public kit.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const reject = reason => { throw new Error(reason); };
const ignore = '*\n';
const limit = 1024 * 1024;
function read(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) reject('unsafe-file');
  return readFileSync(path, 'utf8');
}

function validate(rows) {
  if (!Array.isArray(rows) || rows.length > 1000) reject('invalid-collection');
  const seen = new Set();
  for (const row of rows) {
    if (typeof row?.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(row.id)
      || seen.has(row.id) || typeof row.text !== 'string' || !row.text.trim() || row.text.length > 8192
      || Object.keys(row).length !== 2) reject('invalid-or-duplicate-record');
    seen.add(row.id);
  }
  return rows;
}

export function memory(directory, op, input = {}) {
  if (!directory || !isAbsolute(directory)) reject('directory-required');
  const root = resolve(directory);
  for (let at = root;; at = dirname(at)) {
    if (!lstatSync(at).isDirectory() || existsSync(join(at, '.git'))) reject('unsafe-or-versioned-directory');
    if (at === dirname(at)) break;
  }
  if (process.platform !== 'win32' && (lstatSync(root).mode & 0o077)) reject('owner-only-directory-required');
  const guard = join(root, '.writing');
  const policy = join(root, '.gitignore');
  const path = join(root, 'memory-v1.json');
  const temp = join(root, '.next-' + randomUUID());
  mkdirSync(guard, { mode: 0o700 });
  try {
    const entries = readdirSync(root).filter(name => name !== '.writing');
    if (!entries.length && ['save', 'import'].includes(op))
      writeFileSync(policy, ignore, { flag: 'wx', mode: 0o600 });
    if (entries.some(name => !['.gitignore', 'memory-v1.json'].includes(name))
      || !existsSync(policy) || read(policy) !== ignore) reject('unrecognized-store');
    const rows = entries.includes('memory-v1.json') ? validate(JSON.parse(read(path))) : [];
    const index = rows.findIndex(row => row.id === input.id);
    if (op === 'export') return { format: 1, rows };
    if (op === 'recall') return rows[index] ?? null;
    if (op === 'save') rows.push({ id: input.id, text: input.text });
    else if (op === 'import') {
      if (input.format !== 1) reject('invalid-import');
      rows.push(...validate(input.rows));
    } else if (op === 'revise' || op === 'forget') {
      if (index < 0) reject('missing-record');
      if (op === 'revise') rows[index].text = input.text;
      else rows.splice(index, 1);
    } else reject('unsupported-operation');
    const bytes = JSON.stringify(validate(rows), null, 2) + '\n';
    if (Buffer.byteLength(bytes) > limit) reject('capacity');
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
    return { operation: op, count: rows.length };
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
    rmdirSync(guard);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [directory, op] = process.argv.slice(2);
    const input = op === 'export' ? {} : JSON.parse(readFileSync(0, 'utf8'));
    console.log(JSON.stringify(memory(directory, op, input)));
  } catch {
    console.error('Memory operation refused. Check private directory, input, store integrity and competing writers.');
    process.exitCode = 1;
  }
}
