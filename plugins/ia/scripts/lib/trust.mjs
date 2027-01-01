// Kit execution trust (decision public-kit-trust). A kit may run code (a
// handlers.json `run` script, an onwrite.json command, a checks.json command)
// only when both hold:
//   (a) its publisher is on this plugin's list, config/trusted-publishers.json
//       ({ format: 1, publishers: ["inventarch"] }). The publisher is the kit
//       id's namespace (inventarch/<name>-kit); a .ia/release.json `publisher`
//       field, when there is one, must name the same publisher, or the kit is
//       untrusted.
//   (b) its bytes are its recorded release: the sources digest (lib/kit.mjs
//       sourcesDigest, over .ia/, the declared assets and the sidecars) equals
//       the latest release row's `sources`, and .ia/release.json names that
//       release. A kit with no recorded release is untrusted for code.
// Everything else a kit carries stays data: its records, its sidecars and a
// handler entry's `context` text, which the core delivers without running
// anything.
//
// What this is not. The list ships with the plugin and nothing extends it at
// run time: no setting, environment variable or file in the IA home adds a
// publisher, because an agent with a shell can write any of those and so
// could approve itself. The publisher is a claim the kit makes, not a
// signature: whoever can write into the IA home can install a kit that names
// itself inventarch/<name>-kit, and the digest is checked against the release
// the kit's own releases.json records. So (a) keeps other publishers' kits
// from running code, and (b) stops a recorded release whose bytes drifted or
// were edited afterwards; neither stops a deliberate impersonation, and the
// sources digest covers only a kit's entry scripts (declared assets), not every
// module they import. Signed releases close that, at the execution-binding
// release.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { declaredAssets, hostedKitPin, lockedKitRows, readDescriptor, readLock, sourcesDigest } from './kit.mjs';
import { isVersion } from './releases.mjs';

export const TRUSTED_PUBLISHERS_FILE = fileURLToPath(new URL('../../config/trusted-publishers.json', import.meta.url));
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const DIGEST = /^[a-f0-9]{64}$/;

// A restriction is never an admission. Only this distribution's publisher
// list can grant trust. A malformed policy cannot drop a restriction.
function readPolicy(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    const { publishers, checkOnly = {} } = parsed;
    if (parsed.format !== 1 || !Array.isArray(publishers) || !publishers.every(p => typeof p === 'string' && NAME.test(p))) return null;
    // Keep the identity of listed publishers for a governed pre-gate refusal.
    // Invalid restrictions never authorize execution, even for a valid list.
    const invalid = { publishers: [], blocked: publishers, checkOnly: {} };
    if (Object.keys(parsed).some(key => !['format', 'publishers', 'checkOnly'].includes(key))) return invalid;
    if (!checkOnly || typeof checkOnly !== 'object' || Array.isArray(checkOnly)) return invalid;
    const seen = new Set();
    for (const [name, pins] of Object.entries(checkOnly)) {
      if (!NAME.test(name) || !Array.isArray(pins) || !pins.length) return invalid;
      for (const pin of pins) {
        if (!isVersion(pin?.version) || !['sources', 'archive', 'manifest'].every(k => typeof pin[k] === 'string' && DIGEST.test(pin[k])) || Object.keys(pin).some(k => !['version', 'sources', 'archive', 'manifest'].includes(k))) return invalid;
        if (seen.has(pin.sources)) return invalid;
        seen.add(pin.sources);
      }
    }
    return { publishers, checkOnly };
  } catch { return null; }
}

export function trustedPublishers(path = TRUSTED_PUBLISHERS_FILE) {
  return readPolicy(path)?.publishers ?? [];
}

// A check-only publisher cannot supply handlers, on-write commands or
// qualified runners. Only check.mjs passes an ordinary check's bound root.
export function kitTrust(kit) {
  return evaluateTrust(kit, null);
}

export function checkTrust(kit, boundRoot) {
  return evaluateTrust(kit, boundRoot);
}

function matchesRestriction(pins, kit, descriptor, root) {
  if (!root || descriptor.id !== kit.id) return false;
  const release = kit.latest;
  const pin = pins.find(p => p.sources === release.sources);
  if (!pin || pin.version !== release.version || pin.archive !== release.archive || pin.manifest !== release.manifest) return false;
  const lock = readLock(root);
  if (hostedKitPin(lock, kit.id)) return false;
  const rows = lockedKitRows(lock).filter(({ row }) => row.id === kit.id);
  if (rows.length !== 1) return false;
  const { row } = rows[0];
  return row.version === pin.version && row.archive === pin.archive && row.manifest === pin.manifest;
}

// { publisher, problem }: the kit id's namespace, checked against the
// descriptor's own id and publisher field.
export function publisherOf(kit) {
  const match = /^([a-z0-9][a-z0-9-]*)\/[a-z0-9][a-z0-9.-]*$/.exec(String(kit?.id ?? ''));
  if (!match) return { publisher: null, problem: `its id ${JSON.stringify(kit?.id ?? null)} names no publisher` };
  let descriptor = {};
  try { descriptor = readDescriptor(kit.dir); } catch { return { publisher: match[1], problem: 'it carries no .ia/release.json' }; }
  if (descriptor.id !== undefined && descriptor.id !== kit.id) return { publisher: match[1], problem: `its .ia/release.json id ${descriptor.id} is not its release index's ${kit.id}` };
  if (descriptor.publisher !== undefined && descriptor.publisher !== match[1]) return { publisher: match[1], problem: `its .ia/release.json names publisher ${JSON.stringify(descriptor.publisher)}, not its id's ${match[1]}` };
  return { publisher: match[1], problem: null, descriptor };
}

// Whether one kit may run code: { trusted, publisher, publisherTrusted,
// reason }. reason says why not, in a phrase that follows "because".
// publisherTrusted says whether the publisher can supply hooks, whatever
// else fails: a kit that claims a trusted publisher but whose bytes, descriptor
// or release record do not hold up is an altered kit, not another publisher's,
// and a governed workspace refuses tool calls while its gate cannot run
// (lib/handlers.mjs alteredGates).
function evaluateTrust(kit, boundRoot) {
  const { publisher, problem, descriptor } = publisherOf(kit);
  const policy = readPolicy(TRUSTED_PUBLISHERS_FILE);
  const listed = publisher !== null && policy?.publishers.includes(publisher) === true;
  const pins = listed && Object.hasOwn(policy.checkOnly, publisher) ? policy.checkOnly[publisher] : null;
  // Only a publisher admitted to hooks can claim a blocking pre-handler.
  const publisherTrusted = (listed && !pins) || policy?.blocked?.includes(publisher) === true;
  const no = reason => ({ trusted: false, publisher, publisherTrusted, reason });
  if (!publisher) return no(problem);
  if (policy?.blocked) return no('the publisher restrictions in config/trusted-publishers.json are invalid');
  if (!listed) return no(`its publisher ${publisher} is not on this plugin's trusted list (config/trusted-publishers.json)`);
  if (problem) return no(problem);
  const latest = kit.latest;
  if (!latest || !DIGEST.test(latest.sources ?? '')) return no('it records no release with a sources digest');
  if (descriptor.version !== latest.version) return no(`its .ia/release.json is version ${descriptor.version}, not its latest release ${latest.version}`);
  let digest;
  try { digest = sourcesDigest(kit.dir); } catch (error) { return no(`its sources cannot be digested: ${error.message}`); }
  if (digest !== latest.sources) return no(`its bytes are not its recorded release ${latest.version} (the sources digest differs)`);
  if (pins && !matchesRestriction(pins, kit, descriptor, boundRoot)) return no('its publisher is restricted to bound checks of specific installed releases');
  return { trusted: true, publisher, publisherTrusted, reason: null };
}

// Is a kit-relative script one of the kit's declared assets, so its recorded
// sources digest covers it? A handler's `run` script must be.
export function coversScript(kit, rel) {
  try { return declaredAssets(kit.dir).some(a => a.rel === rel); } catch { return false; }
}

// The one short note for an untrusted kit whose code was skipped.
export function trustNote(kit, trust, what = 'its code') {
  return `${kit.id}: ${what} did not run, because ${trust.reason}. Only kits from a trusted publisher whose bytes are their recorded release run code; this kit's data-only handler context still applies (decision public-kit-trust).`;
}
