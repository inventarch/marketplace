#!/usr/bin/env node
// Maintainer tool: projects the public kits under kits/ into the Office public
// marketplace neighbor catalog (schema ia.marketplace-catalog/1, decision
// public-office-catalog-spine), keeping kits/office-catalog.json and
// plugins/ia/config/office-catalog.json equal to the kit sources without
// mutating any published kit archive or releases/<version>.json.
//   node tools/office-catalog.mjs --check    verify both catalog files match sources
//   node tools/office-catalog.mjs --write    write both catalog files from sources
// Exit 0 on success, 1 on drift or refusal, 2 on bad usage.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CATALOG_SCHEMA_VERSION = 'ia.marketplace-catalog/1';
export const CATALOGUE_NAME = 'inventarch';
export const CATALOGUE_REPOSITORY = 'https://github.com/inventarch/marketplace';
export const SPINE_STAGES = Object.freeze([
  'lobby',
  'design',
  'planning',
  'build',
  'review',
  'operations',
]);
export const CATALOG_TARGETS = Object.freeze([
  'kits/office-catalog.json',
  'plugins/ia/config/office-catalog.json',
]);

// Declarative lifecycle spine assignment for every public kit in kits/index.json.
// Fails closed if kits/index.json adds a kit without an entry here, or if an
// entry here names a kit that kits/index.json no longer carries.
export const KIT_SPINE_METADATA = Object.freeze({
  'inventarch/ia-approval-kit': Object.freeze({
    spineStage: 'review',
    title: 'IA Approval Base Kit',
    summary: 'Cryptographic record ratification (approval-system: approver, approval-rule, docket, approval) with offline Ed25519 and RFC 8785 JCS check-seal verification.',
    capabilities: Object.freeze([
      'approval-rules-and-dockets',
      'ed25519-record-ratification',
      'check-seal',
    ]),
  }),
  'inventarch/ia-authoring-kit': Object.freeze({
    spineStage: 'build',
    title: 'IA Authoring Kit',
    summary: 'Delivery lane default: author IA records, probe language admission, lower and qualify host plugins, and validate plugin catalogues.',
    capabilities: Object.freeze([
      'record-authoring',
      'admission-probing',
      'host-plugin-authoring',
      'catalogue-validation',
    ]),
  }),
  'inventarch/ia-design-base-kit': Object.freeze({
    spineStage: 'design',
    title: 'IA Design Base Kit',
    summary: 'Atomic design and pattern-lowering vocabulary (design-base-system: design-token, level, part, slot, pattern, recipe) with offline check-design-patterns verification.',
    capabilities: Object.freeze([
      'design-tokens',
      'atomic-design-hierarchy',
      'pattern-recipe-lowering',
      'check-design-patterns',
    ]),
  }),
  'inventarch/ia-dispatch-kit': Object.freeze({
    spineStage: 'planning',
    title: 'IA Dispatch Base Kit',
    summary: 'Pure-.ia checkpoint dispatch methodology (ia-dispatch, runsCode: false): acyclic milestone planning (work.dispatch), immutable attempt envelope coordination (work.dispatch-run), and strictly read-only independent verification (work.dispatch-verify).',
    capabilities: Object.freeze([
      'checkpoint-dag-planning',
      'attempt-envelope-coordination',
      'independent-dispatch-verification',
    ]),
  }),
  'inventarch/ia-kb-kit': Object.freeze({
    spineStage: 'lobby',
    title: 'IA Knowledge Base Kit',
    summary: 'Knowledge lane default: workspace placement outside ~/.ia, document-to-record binding, retrieval, maintenance, migration, and offline knowledge checks.',
    capabilities: Object.freeze([
      'knowledge-placement',
      'document-binding',
      'knowledge-retrieval',
      'knowledge-maintenance',
      'knowledge-checks',
    ]),
  }),
  'inventarch/ia-method-kit': Object.freeze({
    spineStage: 'planning',
    title: 'IA Method Kit',
    summary: 'Work lane default: the IA operating loop, provisional-foundation ceiling, four-phase playbooks for every public IA word, and advisory method reports.',
    capabilities: Object.freeze([
      'work-operating-loop',
      'provisional-foundation-ceiling',
      'record-word-playbooks',
      'advisory-method-reports',
    ]),
  }),
  'inventarch/ia-product-base-kit': Object.freeze({
    spineStage: 'planning',
    title: 'IA Product Base Kit',
    summary: 'Product Requirement Document vocabulary (product-base-system: prd) with spec, decision, plan, docket, and approval traceability plus offline check-prds verification.',
    capabilities: Object.freeze([
      'prd-authoring',
      'requirement-traceability',
      'prd-ratification-rules',
      'check-prds',
    ]),
  }),
  'inventarch/ia-repo-kit': Object.freeze({
    spineStage: 'build',
    title: 'IA Repository Structure Base Kit',
    summary: 'Repository structure vocabulary (repo-system: repository, layer, package, area), dependency-role grammar, spec citation consent rows, and offline check-layers verification.',
    capabilities: Object.freeze([
      'repository-structure-vocabulary',
      'layer-dependency-grammar',
      'check-layers',
    ]),
  }),
  'inventarch/ia-repo-law-kit': Object.freeze({
    spineStage: 'operations',
    title: 'IA Repository Law Kit',
    summary: 'Shared-repository operating law for multi-team repositories: worktree lanes and register, safe teardown, projected AGENTS.md, pinned IA version, Git hooks, and CI enforcement.',
    capabilities: Object.freeze([
      'shared-repo-operating-law',
      'worktree-lane-hygiene',
      'git-hooks-and-ci-enforcement',
      'repo-law-check',
    ]),
  }),
  'inventarch/ia-slack-base-kit': Object.freeze({
    spineStage: 'lobby',
    title: 'IA Slack Base Kit',
    summary: 'Slack space settings vocabulary (slack-system: slack-channel), five channel governance rules, and offline check-slack-channels verification.',
    capabilities: Object.freeze([
      'slack-channel-vocabulary',
      'slack-channel-governance',
      'check-slack-channels',
    ]),
  }),
});

const USAGE = 'usage: node tools/office-catalog.mjs (--check | --write)\n';
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const CAPABILITY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MACHINE_PATH = /(?:[A-Za-z]:[\\/]|(?:^|[\s"'`])\/(?:Users|home|opt|var|tmp|etc|mnt|Volumes)\/|\\\\)/;

export class OfficeCatalogError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OfficeCatalogError';
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new OfficeCatalogError(`cannot read ${path}: ${error.message}`);
  }
}

export function catalogText(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function validateOfficeCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    throw new OfficeCatalogError('catalog must be a JSON object');
  }
  if (catalog.schemaVersion !== CATALOG_SCHEMA_VERSION) {
    throw new OfficeCatalogError(`schemaVersion must be ${CATALOG_SCHEMA_VERSION}`);
  }
  if (catalog.catalogue !== CATALOGUE_NAME) {
    throw new OfficeCatalogError(`catalogue must be ${CATALOGUE_NAME}`);
  }
  if (catalog.repository !== CATALOGUE_REPOSITORY) {
    throw new OfficeCatalogError(`repository must be ${CATALOGUE_REPOSITORY}`);
  }
  if (catalog.accountRequired !== false) {
    throw new OfficeCatalogError('top-level accountRequired must be false');
  }
  if (typeof catalog.cliVersion !== 'string' || !SEMVER.test(catalog.cliVersion)) {
    throw new OfficeCatalogError('cliVersion must be strict semver');
  }
  if (typeof catalog.publicKitsPackage !== 'string' || !/^@inventarch\/public-kits@\d+\.\d+\.\d+/.test(catalog.publicKitsPackage)) {
    throw new OfficeCatalogError('publicKitsPackage must be @inventarch/public-kits@<semver>');
  }
  if (!Array.isArray(catalog.spineStages) || catalog.spineStages.join(',') !== SPINE_STAGES.join(',')) {
    throw new OfficeCatalogError(`spineStages must be exactly ${SPINE_STAGES.join(', ')}`);
  }
  if (!Array.isArray(catalog.kits) || catalog.kits.length === 0) {
    throw new OfficeCatalogError('kits must be a non-empty array');
  }
  const seenIds = new Set();
  for (const kit of catalog.kits) {
    if (!kit || typeof kit !== 'object' || Array.isArray(kit)) {
      throw new OfficeCatalogError('each kit entry must be an object');
    }
    if (typeof kit.id !== 'string' || !/^inventarch\/ia-[a-z0-9-]+-kit$/.test(kit.id)) {
      throw new OfficeCatalogError(`invalid public kit id: ${JSON.stringify(kit.id)}`);
    }
    if (seenIds.has(kit.id)) throw new OfficeCatalogError(`duplicate kit id: ${kit.id}`);
    seenIds.add(kit.id);
    if (typeof kit.folder !== 'string' || !/^ia-[a-z0-9-]+$/.test(kit.folder)) {
      throw new OfficeCatalogError(`${kit.id}: invalid folder ${JSON.stringify(kit.folder)}`);
    }
    if (typeof kit.version !== 'string' || !SEMVER.test(kit.version)) {
      throw new OfficeCatalogError(`${kit.id}: invalid version ${JSON.stringify(kit.version)}`);
    }
    for (const field of ['title', 'summary', 'installCommand', 'pluginCommand']) {
      if (typeof kit[field] !== 'string' || !kit[field].trim()) {
        throw new OfficeCatalogError(`${kit.id}: ${field} must be a non-empty string`);
      }
      if (MACHINE_PATH.test(kit[field])) {
        throw new OfficeCatalogError(`${kit.id}: ${field} must not contain a machine path`);
      }
    }
    if (kit.license !== 'Apache-2.0') {
      throw new OfficeCatalogError(`${kit.id}: license must be Apache-2.0`);
    }
    if (!SPINE_STAGES.includes(kit.spineStage)) {
      throw new OfficeCatalogError(`${kit.id}: spineStage ${JSON.stringify(kit.spineStage)} is not one of ${SPINE_STAGES.join(', ')}`);
    }
    if (!Array.isArray(kit.capabilities) || kit.capabilities.length === 0) {
      throw new OfficeCatalogError(`${kit.id}: capabilities must be a non-empty array`);
    }
    if (new Set(kit.capabilities).size !== kit.capabilities.length) {
      throw new OfficeCatalogError(`${kit.id}: capabilities must be unique`);
    }
    for (const cap of kit.capabilities) {
      if (typeof cap !== 'string' || !CAPABILITY_SLUG.test(cap)) {
        throw new OfficeCatalogError(`${kit.id}: invalid capability slug ${JSON.stringify(cap)}`);
      }
    }
    for (const listField of ['offers', 'checks']) {
      if (!Array.isArray(kit[listField]) || !kit[listField].every(v => typeof v === 'string' && v.length > 0)) {
        throw new OfficeCatalogError(`${kit.id}: ${listField} must be a string array`);
      }
    }
    if (kit.accountRequired !== false) {
      throw new OfficeCatalogError(`${kit.id}: accountRequired must be false`);
    }
  }
  return catalog;
}

export function buildOfficeCatalog(root = fileURLToPath(new URL('../', import.meta.url))) {
  const index = readJson(join(root, 'kits', 'index.json'));
  if (index?.format !== 1 || !Array.isArray(index.kits)) {
    throw new OfficeCatalogError('kits/index.json must be format 1 with a kits array');
  }
  const lock = readJson(join(root, 'sources.lock.json'));
  const cliVersion = lock?.released?.cli;
  if (typeof cliVersion !== 'string' || !SEMVER.test(cliVersion)) {
    throw new OfficeCatalogError('sources.lock.json records no valid released.cli');
  }
  const publicPkg = readJson(join(root, 'packages', 'public-kits', 'package.json'));
  if (publicPkg?.name !== '@inventarch/public-kits' || typeof publicPkg?.version !== 'string' || !SEMVER.test(publicPkg.version)) {
    throw new OfficeCatalogError('packages/public-kits/package.json must name @inventarch/public-kits with strict semver');
  }
  const publicKitsPackage = `${publicPkg.name}@${publicPkg.version}`;
  const installCommand = `npx -y -p @inventarch/cli@${cliVersion} -- ia install --package ${publicKitsPackage} --apply --yes`;

  const indexIds = new Set(index.kits.map(row => row.id));
  const metaIds = new Set(Object.keys(KIT_SPINE_METADATA));
  const missingMeta = [...indexIds].filter(id => !metaIds.has(id)).sort();
  if (missingMeta.length) {
    throw new OfficeCatalogError(`kits missing spine metadata in tools/office-catalog.mjs: ${missingMeta.join(', ')}`);
  }
  const staleMeta = [...metaIds].filter(id => !indexIds.has(id)).sort();
  if (staleMeta.length) {
    throw new OfficeCatalogError(`stale spine metadata in tools/office-catalog.mjs for absent kits: ${staleMeta.join(', ')}`);
  }

  const kits = [...index.kits]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(row => {
      if (typeof row.folder !== 'string' || !row.folder.startsWith('kits/')) {
        throw new OfficeCatalogError(`kits/index.json row ${row.id} has unexpected folder ${JSON.stringify(row.folder)}`);
      }
      const folder = row.folder.slice('kits/'.length);
      const kitDir = join(root, row.folder);
      const descriptor = readJson(join(kitDir, '.ia', 'release.json'));
      if (descriptor.id !== row.id) {
        throw new OfficeCatalogError(`${row.folder}/.ia/release.json id ${descriptor.id} disagrees with kits/index.json ${row.id}`);
      }
      if (!row.latest?.version || descriptor.version !== row.latest.version) {
        throw new OfficeCatalogError(`${row.folder}/.ia/release.json version ${descriptor.version} disagrees with kits/index.json latest ${row.latest?.version}`);
      }
      if (descriptor.license !== 'Apache-2.0') {
        throw new OfficeCatalogError(`${row.folder}/.ia/release.json license must be Apache-2.0`);
      }
      const checksPath = join(kitDir, 'checks.json');
      const checks = existsSync(checksPath) ? Object.keys(readJson(checksPath).checks ?? {}).sort() : [];
      const offers = Array.isArray(row.offers) ? [...row.offers].sort() : [];
      const meta = KIT_SPINE_METADATA[row.id];
      const pluginCommand = offers.length > 0
        ? `node scripts/kit.mjs bind ${row.id} --install --apply`
        : `node scripts/kit.mjs add ${row.id} --apply`;
      return {
        id: row.id,
        folder,
        version: row.latest.version,
        title: meta.title,
        summary: meta.summary,
        license: descriptor.license,
        spineStage: meta.spineStage,
        capabilities: [...meta.capabilities],
        offers,
        checks,
        installCommand,
        pluginCommand,
        accountRequired: false,
      };
    });

  return validateOfficeCatalog({
    schemaVersion: CATALOG_SCHEMA_VERSION,
    catalogue: CATALOGUE_NAME,
    repository: CATALOGUE_REPOSITORY,
    accountRequired: false,
    cliVersion,
    publicKitsPackage,
    spineStages: [...SPINE_STAGES],
    kits,
  });
}

export function officeCatalogMain(
  argv,
  root = fileURLToPath(new URL('../', import.meta.url)),
  out = t => process.stdout.write(t),
  err = t => process.stderr.write(t),
) {
  if (argv.length !== 1 || !['--check', '--write'].includes(argv[0])) {
    err(USAGE);
    return 2;
  }
  let text;
  let catalog;
  try {
    catalog = buildOfficeCatalog(root);
    text = catalogText(catalog);
  } catch (error) {
    if (!(error instanceof OfficeCatalogError)) throw error;
    err(`office-catalog refused: ${error.message}\n`);
    return 1;
  }
  if (argv[0] === '--write') {
    for (const rel of CATALOG_TARGETS) {
      const full = join(root, rel);
      const current = existsSync(full) ? readFileSync(full, 'utf8') : null;
      if (current !== text) {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text, 'utf8');
        out(`${rel} written\n`);
      } else {
        out(`${rel} unchanged\n`);
      }
    }
    return 0;
  }
  const drifted = [];
  for (const rel of CATALOG_TARGETS) {
    const full = join(root, rel);
    const current = existsSync(full) ? readFileSync(full, 'utf8') : null;
    if (current !== text) drifted.push(rel);
  }
  if (drifted.length) {
    err(`${drifted.join(', ')} differ from the kit sources; run node tools/office-catalog.mjs --write\n`);
    return 1;
  }
  out(`office catalog (${CATALOG_SCHEMA_VERSION}, ${catalog.kits.length} kits) matches sources\n`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = officeCatalogMain(process.argv.slice(2));
}
