#!/usr/bin/env node
// Blocking repo CI gate for kit layering, runnable offers (dec-004), and prospective runsCode: false evaluator inventory.
// Runs the pinned `@inventarch/cli` `ia kit check --json` over target kit directories and closes two 0.x loopholes in
// CLI 3.13.0's `kit-check.ts`:
//   1. Layering is enforced BLOCKING at EVERY version (0.x included) against an EXPLICIT approved public-base allowlist
//      (so Apache-2.0 optional kits outside the 11 approved bases can never masquerade as public bases).
//   2. Prospective `runsCode: false` refuses any unexempted executable script or handler sidecar in any kit and refuses
//      stale exemptions once legacy evaluators migrate out.
//   3. Public kits own distinct exact keys, supply an output template and expose runnable procedures.
//      A wildcard and a more specific activity can coexist.
//
// Usage:
//   node tools/check-kit-layering.mjs [--root <repo>] [--cli <@inventarch/cli dist/main.js>] [--strict-offers] [--marketplace-only] [<kit-dir> ...]
// Exit 0 on pass, 1 on blocking findings, 2 on usage or CLI resolution errors.
import { catalogue } from '../plugins/ia/scripts/lib/catalogue.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LANGUAGE_ID = 'inventarch/language';
const SCRIPT_EXT = /\.(?:mjs|cjs|js|ts|mts|cts|py|rb|sh|ps1|bat|cmd)$/i;
const HANDLER_SIDECARS = new Set(['handlers.json', 'onwrite.json']);
const SKIP_DIRS = new Set(['tests', 'releases', 'node_modules', '.git', '.scratch', 'build', '__pycache__', '.qualification']);
const SKIP_IA_SUBDIRS = new Set(['distributions', 'work', '.iadb']);
const IA_HEADER_RE = /^#!\s*ia(?:\s|$)/;

// Explicit approved public-base allowlist (10 current marketplace bases + planned ia-system-kit).
// Apache-2.0 optional kits authored in inventarch/kits (e.g. ia-grill-kit, ia-assistant-kit) are intentionally NOT listed.
export const APPROVED_PUBLIC_BASES = Object.freeze([
  'inventarch/ia-approval-kit',
  'inventarch/ia-authoring-kit',
  'inventarch/ia-design-base-kit',
  'inventarch/ia-dispatch-kit',
  'inventarch/ia-kb-kit',
  'inventarch/ia-method-kit',
  'inventarch/ia-product-base-kit',
  'inventarch/ia-repo-kit',
  'inventarch/ia-repo-law-kit',
  'inventarch/ia-slack-base-kit',
  'inventarch/ia-system-kit',
]);

// Explicit legacy .mjs evaluator & hook sidecar inventory pending parity migration to pinned CLI/core/apps runners.
// Any script or handler sidecar NOT listed here fails blocking (prospective runsCode: false).
// Any listed file that has been migrated and removed also fails blocking so this inventory shrinks monotonically.
export const LEGACY_EVALUATOR_EXEMPTIONS = Object.freeze({
  'inventarch/ia-approval-kit': Object.freeze(['scripts/check-seal.mjs']),
  'inventarch/ia-authoring-kit': Object.freeze([
    'scripts/eval-triggers.mjs',
    'scripts/field-lint.mjs',
    'scripts/lib/scratch.mjs',
    'scripts/probe.mjs',
  ]),
  'inventarch/ia-design-base-kit': Object.freeze(['scripts/check-design-patterns.mjs']),
  'inventarch/ia-kb-kit': Object.freeze(['scripts/check-decisions.mjs', 'scripts/check-locators.mjs']),
  'inventarch/ia-method-kit': Object.freeze(['handlers.json', 'onwrite.json']),
  'inventarch/ia-product-base-kit': Object.freeze(['scripts/check-prds.mjs']),
  'inventarch/ia-repo-kit': Object.freeze(['scripts/layer-checker.mjs']),
  'inventarch/ia-repo-law-kit': Object.freeze(['handlers.json', 'scripts/repo-law.mjs', 'scripts/session.mjs']),
  'inventarch/ia-slack-base-kit': Object.freeze(['scripts/check-slack-channels.mjs']),
});

// Explicit legacy host-run check commands in checks.json (not starting with ${IA} or invoking an exempted kit script).
// Each entry pins the exact argv array so mutating the command or appending extra tokens fails blocking.
// Any other checks.json entry must invoke either ${IA} or ${NODE} with an explicitly exempted ${KIT}/... script.
export const LEGACY_CHECK_COMMAND_EXEMPTIONS = Object.freeze({
  'inventarch/ia-authoring-kit': Object.freeze({
    'catalogue-validate': Object.freeze(['python', 'tools/validate.py']),
  }),
});

// Retain the exported name for existing callers. All nine kits now provide procedures.
export const LEGACY_EMPTY_OFFERS_EXEMPT = Object.freeze([]);

const posix = path => path.split('\\').join('/');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

function findCliPackage(entry) {
  for (let dir = dirname(entry); ; dir = dirname(dir)) {
    const pkgFile = join(dir, 'package.json');
    if (existsSync(pkgFile)) return readJson(pkgFile);
    if (dirname(dir) === dir) return null;
  }
}

export function resolvePinnedCli(root, cliOption) {
  const lockFile = join(root, 'sources.lock.json');
  const pinned = existsSync(lockFile) ? readJson(lockFile).released?.cli : null;
  const entry = resolve(
    cliOption || process.env.IA_CLI_PATH || join(root, 'node_modules', '@inventarch', 'cli', 'dist', 'main.js'),
  );
  if (!existsSync(entry)) {
    throw Object.assign(
      new Error(`no @inventarch/cli at ${entry}; run npm ci at the repository root, or pass --cli <dist/main.js>`),
      { code: 'IA-LAYERING-CLI' },
    );
  }
  const pkg = findCliPackage(entry);
  if (!pkg || pkg.name !== '@inventarch/cli') {
    throw Object.assign(new Error(`${entry} is not @inventarch/cli`), { code: 'IA-LAYERING-CLI' });
  }
  if (pinned && pkg.version !== pinned) {
    throw Object.assign(new Error(`${entry} is @inventarch/cli ${pkg.version}; sources.lock.json pins ${pinned}`), {
      code: 'IA-LAYERING-CLI',
    });
  }
  return { entry, version: pkg.version };
}

function isKitFolder(dir) {
  return existsSync(join(dir, 'releases.json')) || existsSync(join(dir, '.ia', 'release.json'));
}

export function discoverKitDirs(paths) {
  const seen = new Set();
  const dirs = [];
  for (const raw of paths) {
    const target = resolve(raw);
    if (!existsSync(target) || !lstatSync(target).isDirectory()) {
      throw Object.assign(new Error(`target path is not a directory: ${raw}`), { code: 'IA-LAYERING-USAGE' });
    }
    const candidates = isKitFolder(target)
      ? [target]
      : readdirSync(target, { withFileTypes: true })
          .filter(entry => entry.isDirectory())
          .map(entry => join(target, entry.name))
          .filter(isKitFolder)
          .sort();
    for (const dir of candidates) {
      const real = realpathSync.native(dir);
      if (seen.has(real)) continue;
      seen.add(real);
      dirs.push(real);
    }
  }
  return dirs;
}

function hasCodeShebang(filePath, relPath) {
  let buf;
  try {
    buf = readFileSync(filePath);
  } catch {
    return false;
  }
  if (buf.length < 2) return false;
  let offset = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) offset = 3;
  if (offset + 2 > buf.length || buf[offset] !== 0x23 || buf[offset + 1] !== 0x21) return false;
  const firstLine = buf.subarray(offset, Math.min(buf.length, offset + 128)).toString('utf8').split(/\r?\n/, 1)[0];
  if (relPath.toLowerCase().endsWith('.ia') && IA_HEADER_RE.test(firstLine)) return false;
  return true;
}

function isCodeFile(filePath, relPath) {
  const name = basename(relPath);
  if (HANDLER_SIDECARS.has(name)) return true;
  if (SCRIPT_EXT.test(name)) return true;
  return hasCodeShebang(filePath, relPath);
}

function normalizeDeclaredAssetPath(assetEntry) {
  const raw = typeof assetEntry === 'string' ? assetEntry : assetEntry?.path;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const cleaned = posix(raw.trim()).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').includes('..')) return null;
  return cleaned;
}

function readEffectiveDescriptor(kitDir, descriptor) {
  if (descriptor) return descriptor;
  const descriptorPath = join(kitDir, '.ia', 'release.json');
  if (!existsSync(descriptorPath)) return null;
  try {
    return readJson(descriptorPath);
  } catch {
    return null;
  }
}

function safeLstat(filePath, lstatFn) {
  try {
    return lstatFn(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

export function scanSymlinkAssets(kitDir, descriptor = null, fsOps = {}) {
  const lstatFn = fsOps.lstatSync ?? lstatSync;
  const readdirFn = fsOps.readdirSync ?? readdirSync;
  const realKitDir = realpathSync.native(kitDir);
  const found = new Set();

  const visitTree = (dir, relPrefix, { respectSkipDirs }) => {
    for (const entry of readdirFn(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        if (respectSkipDirs && relPrefix === '' && SKIP_DIRS.has(entry.name)) continue;
        if (relPrefix === '.ia' && SKIP_IA_SUBDIRS.has(entry.name)) continue;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        found.add(rel);
      } else if (entry.isDirectory()) {
        if (respectSkipDirs && relPrefix === '' && SKIP_DIRS.has(entry.name)) continue;
        if (relPrefix === '.ia' && SKIP_IA_SUBDIRS.has(entry.name)) continue;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        visitTree(full, rel, { respectSkipDirs });
      }
    }
  };

  visitTree(realKitDir, '', { respectSkipDirs: true });

  // Inspect every segment of every asset declared in .ia/release.json, catching both in-kit and out-of-kit symlinks.
  const effectiveDescriptor = readEffectiveDescriptor(realKitDir, descriptor);
  const declaredAssets = Array.isArray(effectiveDescriptor?.assets) ? effectiveDescriptor.assets : [];
  for (const entry of declaredAssets) {
    const rel = normalizeDeclaredAssetPath(entry);
    if (!rel) continue;
    const segments = rel.split('/');
    let current = realKitDir;
    let symlinkHit = false;
    let leafStat = null;
    for (let i = 0; i < segments.length; i++) {
      current = join(current, segments[i]);
      const stat = safeLstat(current, lstatFn);
      if (!stat) {
        leafStat = null;
        break;
      }
      if (stat.isSymbolicLink()) {
        found.add(rel);
        symlinkHit = true;
        break;
      }
      leafStat = stat;
    }
    if (!symlinkHit && leafStat?.isDirectory()) {
      visitTree(current, rel, { respectSkipDirs: false });
    }
  }

  return [...found].sort();
}

export function scanCodeAssets(kitDir, descriptor = null) {
  const found = new Set();
  const realKitDir = realpathSync.native(kitDir);
  const recordIfCode = (full, rel) => {
    if (isCodeFile(full, rel)) found.add(rel);
  };

  const visitTree = (dir, relPrefix, { respectSkipDirs }) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (respectSkipDirs && relPrefix === '' && SKIP_DIRS.has(entry.name)) continue;
        if (relPrefix === '.ia' && SKIP_IA_SUBDIRS.has(entry.name)) continue;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        visitTree(full, rel, { respectSkipDirs });
      } else if (entry.isFile()) {
        recordIfCode(full, rel);
      }
    }
  };

  visitTree(realKitDir, '', { respectSkipDirs: true });

  // Inspect every non-symlink asset declared in .ia/release.json, wherever it sits (including tests/ or build/).
  const effectiveDescriptor = readEffectiveDescriptor(realKitDir, descriptor);
  const declaredAssets = Array.isArray(effectiveDescriptor?.assets) ? effectiveDescriptor.assets : [];
  for (const entry of declaredAssets) {
    const rel = normalizeDeclaredAssetPath(entry);
    if (!rel) continue;
    const full = resolve(realKitDir, rel);
    const stat = safeLstat(full, lstatSync);
    if (!stat || stat.isSymbolicLink()) continue;
    const realFull = realpathSync.native(full);
    if (realFull !== realKitDir && !posix(realFull).startsWith(`${posix(realKitDir)}/`)) continue;
    if (stat.isFile()) {
      recordIfCode(full, rel);
    } else if (stat.isDirectory()) {
      visitTree(full, rel, { respectSkipDirs: false });
    }
  }

  return [...found].sort();
}

function argvEquals(actual, expected) {
  return Array.isArray(expected) && actual.length === expected.length && actual.every((token, index) => token === expected[index]);
}

export function scanCheckCommands(kitDir, exemptCodeSet, exemptCheckMap = {}) {
  const exemptKeys = Object.keys(exemptCheckMap).sort();
  const checksPath = join(kitDir, 'checks.json');
  if (!existsSync(checksPath)) {
    return {
      nonIaChecks: [],
      unexemptedChecks: [],
      staleCheckExemptions: exemptKeys,
      parseError: null,
    };
  }
  let parsed;
  try {
    parsed = readJson(checksPath);
  } catch (error) {
    return {
      nonIaChecks: [],
      unexemptedChecks: [],
      staleCheckExemptions: [],
      parseError: error.message,
    };
  }
  const checks = parsed?.checks && typeof parsed.checks === 'object' && !Array.isArray(parsed.checks) ? parsed.checks : {};
  const nonIaChecks = [];
  const unexemptedChecks = [];
  const seenExemptChecks = new Set();

  for (const [name, spec] of Object.entries(checks).sort(([a], [b]) => a.localeCompare(b))) {
    const argv = spec?.argv;
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every(item => typeof item === 'string')) {
      nonIaChecks.push(name);
      unexemptedChecks.push({ name, reason: 'checks.json entry must declare a non-empty string argv array' });
      continue;
    }
    const [cmd, scriptArg] = argv;
    if (cmd === '${IA}') {
      continue;
    }
    nonIaChecks.push(name);
    if (Object.hasOwn(exemptCheckMap, name)) {
      seenExemptChecks.add(name);
      const expectedArgv = exemptCheckMap[name];
      if (argvEquals(argv, expectedArgv)) {
        continue;
      }
      unexemptedChecks.push({
        name,
        reason: `checks.json entry "${name}" runs ${JSON.stringify(argv)}, which does not match pinned legacy argv ${JSON.stringify(expectedArgv)}`,
      });
      continue;
    }
    if (cmd === '${NODE}' && typeof scriptArg === 'string' && scriptArg.startsWith('${KIT}/')) {
      const rel = posix(scriptArg.slice('${KIT}/'.length)).replace(/^\.\//, '');
      if (rel && !rel.split('/').includes('..') && exemptCodeSet.has(rel)) {
        continue;
      }
      unexemptedChecks.push({
        name,
        reason: `checks.json entry "${name}" invokes unexempted kit script ${JSON.stringify(scriptArg)}`,
      });
      continue;
    }
    unexemptedChecks.push({
      name,
      reason: `checks.json entry "${name}" runs ${JSON.stringify(argv.slice(0, 2))} instead of \${IA} or an exempted \${KIT}/... script`,
    });
  }

  const staleCheckExemptions = exemptKeys.filter(name => !seenExemptChecks.has(name));
  return { nonIaChecks, unexemptedChecks, staleCheckExemptions, parseError: null };
}

function readDeclaredCapabilitiesAndPlaybooks(kitDir) {
  const srcRoot = join(kitDir, '.ia', 'src');
  const capabilities = new Map();
  const playbooks = new Set();
  const results = new Set();
  if (!existsSync(srcRoot)) return { capabilities, playbooks, results };
  const visit = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && entry.name.endsWith('.ia')) {
        const text = readFileSync(full, 'utf8');
        for (const block of text.split(/^(?=@)/m).filter(part => part.startsWith('@'))) {
          const head = /^@([a-z][a-z-]*)\s+([a-z0-9][a-z0-9-]*)/m.exec(block);
          if (!head) continue;
          const [, word, name] = head;
          if (word === 'playbook') playbooks.add(name);
          if (word === 'template' && name.endsWith('-result')) {
            const match = /^    lines (\[.*\])[ \t]*$/m.exec(block);
            if (match) {
              try {
                const lines = JSON.parse(match[1]);
                if (lines.every(line => typeof line === 'string') && lines.some(line => line.trim())) results.add(name);
              } catch { /* Malformed output cannot satisfy the result contract. */ }
            }
          }
          if (word === 'capability') {
            const refs = [...block.matchAll(/@playbook\s+([a-z0-9][a-z0-9-]*)/g)].map(m => m[1]);
            capabilities.set(name, refs);
          }
        }
      }
    }
  };
  visit(srcRoot);
  return { capabilities, playbooks, results };
}

export function runIaKitCheck(cliEntry, targets) {
  const ran = spawnSync(process.execPath, [cliEntry, 'kit', 'check', '--json', ...targets], {
    encoding: 'utf8',
    env: { ...process.env, IA_NO_HANDOFF: '1' },
    maxBuffer: 64 * 1024 * 1024,
    timeout: 180_000,
    windowsHide: true,
  });
  if (ran.error) {
    throw Object.assign(new Error(`ia kit check failed to start: ${ran.error.message}`), { code: 'IA-LAYERING-CLI' });
  }
  let parsed;
  try {
    parsed = JSON.parse(ran.stdout);
  } catch {
    throw Object.assign(
      new Error(`ia kit check produced non-JSON output (exit ${ran.status}): ${(ran.stdout || ran.stderr).slice(0, 500)}`),
      { code: 'IA-LAYERING-CLI' },
    );
  }
  const kits = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.kits) ? parsed.kits : null;
  if (!kits) {
    throw Object.assign(new Error(`unexpected ia kit check JSON shape: ${JSON.stringify(parsed).slice(0, 300)}`), {
      code: 'IA-LAYERING-CLI',
    });
  }
  return { exitCode: ran.status ?? 0, kits };
}

export function checkKitLayering({
  targets,
  cliEntry,
  cliVersion = null,
  marketplaceKitsDir = null,
  allowlist = APPROVED_PUBLIC_BASES,
  evaluatorExemptions = LEGACY_EVALUATOR_EXEMPTIONS,
  checkCommandExemptions = LEGACY_CHECK_COMMAND_EXEMPTIONS,
  emptyOffersExempt = LEGACY_EMPTY_OFFERS_EXEMPT,
  strictOffers = false,
  fsOps = {},
} = {}) {
  const approvedSet = new Set(allowlist);
  const emptyExemptSet = new Set(strictOffers ? [] : emptyOffersExempt);
  const realMarketplaceDir =
    marketplaceKitsDir && existsSync(marketplaceKitsDir) ? realpathSync.native(resolve(marketplaceKitsDir)) : null;

  const kitDirs = discoverKitDirs(targets);
  if (kitDirs.length === 0) {
    throw Object.assign(new Error('no kit folders found in targets'), { code: 'IA-LAYERING-USAGE' });
  }

  const iaCheck = runIaKitCheck(cliEntry, targets.map(t => resolve(t)));
  const iaByDir = new Map();
  for (const report of iaCheck.kits) {
    if (report?.dir && existsSync(report.dir)) {
      iaByDir.set(realpathSync.native(report.dir), report);
    }
  }

  const findings = [];
  const summary = [];
  const owners = new Map();

  for (const dir of kitDirs) {
    const iaReport = iaByDir.get(dir) ?? null;
    const descriptorPath = join(dir, '.ia', 'release.json');
    let descriptor = null;
    try {
      descriptor = existsSync(descriptorPath) ? readJson(descriptorPath) : null;
    } catch (error) {
      findings.push({
        kit: basename(dir),
        dir: posix(dir),
        code: 'DESCRIPTOR_UNREADABLE',
        message: `.ia/release.json could not be parsed: ${error.message}`,
      });
    }

    const id = descriptor?.id ?? iaReport?.id ?? basename(dir);
    const version = descriptor?.version ?? iaReport?.version ?? null;
    const license = descriptor?.license ?? null;
    const isApprovedBase = approvedSet.has(id);
    const inMarketplace = realMarketplaceDir !== null && posix(dir).startsWith(`${posix(realMarketplaceDir)}/`);

    // 1. Propagate blocking ia kit check integrity findings.
    if (!iaReport) {
      findings.push({ kit: id, dir: posix(dir), code: 'IA_KIT_CHECK_MISSING', message: 'kit was not reported by ia kit check' });
    } else if (!iaReport.ok) {
      for (const f of (iaReport.findings ?? []).filter(item => item.fails)) {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: `IA_KIT_CHECK_${String(f.rule ?? 'ERROR').toUpperCase()}`,
          message: f.message,
        });
      }
    }

    // 2. Marketplace custody check: every kit inside marketplace/kits must be an approved Apache-2.0 public base.
    if (inMarketplace) {
      if (!isApprovedBase) {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: 'MARKETPLACE_UNAPPROVED_BASE',
          message: `${id} sits under marketplace/kits but is not on APPROVED_PUBLIC_BASES`,
        });
      }
      if (license !== 'Apache-2.0') {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: 'MARKETPLACE_NON_APACHE',
          message: `${id} sits under marketplace/kits with license ${JSON.stringify(license)}; public bases must be Apache-2.0`,
        });
      }
    }

    // 3. BLOCKING 0.x layering enforcement against APPROVED_PUBLIC_BASES (closing kit-check.ts 0.x & license-only loopholes).
    const deps = Array.isArray(descriptor?.dependencies) ? descriptor.dependencies : [];
    for (const dep of deps) {
      const depId = typeof dep?.id === 'string' ? dep.id : null;
      if (!depId || depId === LANGUAGE_ID) continue;
      if (isApprovedBase) {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: 'LAYERING_BASE_DEPENDENCY',
          message: `public base ${id}@${version ?? 'unknown'} depends on ${depId}; approved public bases may depend ONLY on ${LANGUAGE_ID} (blocking on 0.x)`,
        });
      } else if (!approvedSet.has(depId)) {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: 'LAYERING_FORBIDDEN_DEPENDENCY',
          message: `${id}@${version ?? 'unknown'} depends on ${depId}, which is NOT in APPROVED_PUBLIC_BASES (blocking on 0.x; Apache-2.0 optional kits are not approved public bases)`,
        });
      }
    }

    // 4. Runnable offers check (strict dec-004).
    const bindingsPath = join(dir, 'bindings.json');
    let offers = [];
    const declared = readDeclaredCapabilitiesAndPlaybooks(dir);
    if (catalogue.some(row => row.id === id) && !declared.results.size) {
      findings.push({ kit: id, dir: posix(dir), code: 'RESULT_TEMPLATE_MISSING',
        message: id + ' requires a native *-result template with output lines' });
    }
    if (existsSync(bindingsPath)) {
      try {
        const bindings = readJson(bindingsPath);
        const recommend = bindings?.recommend && typeof bindings.recommend === 'object' ? bindings.recommend : {};
        offers = Object.keys(recommend).sort();
        const { capabilities, playbooks } = declared;
        for (const [key, binding] of Object.entries(recommend)) {
          if (isApprovedBase) {
            const owner = owners.get(key);
            if (owner && owner !== id) findings.push({ kit: id, dir: posix(dir), code: 'DUPLICATE_PUBLIC_KEY',
              message: key + ' offered by both ' + owner + ' and ' + id });
            else owners.set(key, id);
          }
          const cap = typeof binding === 'string' ? binding : binding?.capability;
          if (!cap || !capabilities.has(cap)) {
            findings.push({
              kit: id,
              dir: posix(dir),
              code: 'OFFER_CAPABILITY_MISSING',
              message: `bindings.json recommends ${key} -> ${JSON.stringify(cap)}, which is not a declared @capability`,
            });
            continue;
          }
          const linked = capabilities.get(cap) ?? [];
          if (linked.length === 0 || !linked.every(pb => playbooks.has(pb))) {
            findings.push({
              kit: id,
              dir: posix(dir),
              code: 'OFFER_PLAYBOOK_MISSING',
              message: `offered capability ${cap} (for ${key}) does not compose a declared @playbook`,
            });
          }
        }
      } catch (error) {
        findings.push({
          kit: id,
          dir: posix(dir),
          code: 'BINDINGS_UNREADABLE',
          message: `bindings.json could not be parsed: ${error.message}`,
        });
      }
    }
    if (offers.length === 0 && !emptyExemptSet.has(id)) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'OFFERS_REQUIRED',
        message: `${id}@${version ?? 'unknown'} offers zero binding keys (strict kit-layering dec-004 requires at least one runnable plain procedure + activity key)`,
      });
    }

    // 5. Prospective runsCode: false evaluator inventory (assets, symlinks, shebang scripts, and checks.json commands).
    const symlinkAssets = scanSymlinkAssets(dir, descriptor, fsOps);
    for (const asset of symlinkAssets) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'DECLARED_ASSET_SYMLINK',
        message: `${id}@${version ?? 'unknown'} contains symlinked asset path ${asset} (symlinks are refused so shipped code cannot bypass inventory)`,
      });
    }

    const codeAssets = scanCodeAssets(dir, descriptor);
    const exemptList = Object.hasOwn(evaluatorExemptions, id) ? evaluatorExemptions[id] : [];
    const exemptSet = new Set(exemptList);
    const unexempted = codeAssets.filter(asset => !exemptSet.has(asset));
    const stale = exemptList.filter(asset => !codeAssets.includes(asset));

    for (const asset of unexempted) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'RUNS_CODE_UNEXEMPTED',
        message: `${id}@${version ?? 'unknown'} ships unexempted executable/handler asset ${asset} (prospective runsCode: false forbids new kit code)`,
      });
    }
    for (const asset of stale) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'RUNS_CODE_STALE_EXEMPTION',
        message: `${id} no longer ships exempted legacy asset ${asset}; remove it from LEGACY_EVALUATOR_EXEMPTIONS`,
      });
    }

    const exemptCheckMap = Object.hasOwn(checkCommandExemptions, id) ? checkCommandExemptions[id] : {};
    const checkScan = scanCheckCommands(dir, exemptSet, exemptCheckMap);
    if (checkScan.parseError) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'CHECKS_UNREADABLE',
        message: `checks.json could not be parsed: ${checkScan.parseError}`,
      });
    }
    for (const bad of checkScan.unexemptedChecks) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'RUNS_CODE_UNEXEMPTED_CHECK',
        message: `${id}@${version ?? 'unknown'}: ${bad.reason} (prospective runsCode: false allows only \${IA} or exempted legacy scripts)`,
      });
    }
    for (const staleCheck of checkScan.staleCheckExemptions) {
      findings.push({
        kit: id,
        dir: posix(dir),
        code: 'RUNS_CODE_STALE_CHECK_EXEMPTION',
        message: `${id} no longer declares exempted legacy check "${staleCheck}"; remove it from LEGACY_CHECK_COMMAND_EXEMPTIONS`,
      });
    }

    summary.push({
      id,
      version,
      license,
      approvedPublicBase: isApprovedBase,
      offers,
      runsCode: codeAssets.length > 0 || checkScan.nonIaChecks.length > 0,
      codeAssets,
      legacyExemptedAssets: codeAssets.filter(asset => exemptSet.has(asset)),
    });
  }

  return {
    status: findings.length === 0 ? 'passed' : 'refused',
    cli: cliVersion,
    allowlist: [...APPROVED_PUBLIC_BASES],
    kits: summary,
    findings,
  };
}

export function main(argv, defaultRoot = fileURLToPath(new URL('../', import.meta.url)), out = t => process.stdout.write(t), err = t => process.stderr.write(t)) {
  let root = resolve(defaultRoot);
  let cliOption;
  let strictOffers = false;
  let marketplaceOnly = false;
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') {
      if (i + 1 >= argv.length) { err('missing value for --root\n'); return 2; }
      root = resolve(argv[++i]);
    } else if (arg === '--cli') {
      if (i + 1 >= argv.length) { err('missing value for --cli\n'); return 2; }
      cliOption = argv[++i];
    } else if (arg === '--strict-offers') {
      strictOffers = true;
    } else if (arg === '--marketplace-only') {
      marketplaceOnly = true;
    } else if (arg.startsWith('-')) {
      err(`unknown option: ${arg}\n`);
      return 2;
    } else {
      positional.push(arg);
    }
  }

  try {
    const cli = resolvePinnedCli(root, cliOption);
    const defaultKitsDir = join(root, 'kits');
    const targets = positional.length > 0 ? positional : [defaultKitsDir];
    const report = checkKitLayering({
      targets,
      cliEntry: cli.entry,
      cliVersion: cli.version,
      marketplaceKitsDir: marketplaceOnly || positional.length === 0 ? defaultKitsDir : null,
      strictOffers,
    });
    const printable = {
      ...report,
      kits: report.kits.map(k => ({ id: k.id, version: k.version, approvedPublicBase: k.approvedPublicBase, offers: k.offers.length, runsCode: k.runsCode, legacyExemptedAssets: k.legacyExemptedAssets })),
      findings: report.findings.map(f => ({ kit: f.kit, code: f.code, message: f.message, dir: posix(relative(root, f.dir) || f.dir) })),
    };
    out(JSON.stringify(printable, null, 2) + '\n');
    if (report.findings.length > 0) {
      for (const f of report.findings) err(`${f.kit}: [${f.code}] ${f.message}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    err(`Kit layering check refused: ${error.message}\n`);
    return error.code === 'IA-LAYERING-USAGE' || error.code === 'IA-LAYERING-CLI' ? 2 : 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
