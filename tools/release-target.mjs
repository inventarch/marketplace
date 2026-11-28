import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fullSha = /^[0-9a-f]{40}$/;
const tagPattern = /^([a-z0-9-]+)-v(\d+\.\d+\.\d+)$/;

export function planTags(root, head, target, requestedTag) {
  if (!fullSha.test(head) || !fullSha.test(target)) throw new Error('Supply full commit SHAs');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim();
  const history = git('rev-list', '--first-parent', head).split('\n');
  const targetIndex = history.indexOf(target);
  if (targetIndex < 0) throw new Error('The target must be in the main first-parent history');

  const records = git('ls-tree', '-r', '--name-only', target, '--', 'releases/changesets').split('\n').map(path => path.replace(/^releases\/changesets\//, ''));
  const releaseTags = records.filter(file => file.endsWith('.json')).map(file => file.replace(/-(\d+\.\d+\.\d+)\.json$/, '-v$1'));
  if (requestedTag && (!tagPattern.test(requestedTag) || !releaseTags.includes(requestedTag))) {
    throw new Error('The requested release record is absent from the target');
  }
  const planned = [];
  for (const tag of requestedTag ? [requestedTag] : releaseTags) {
    const match = tag.match(tagPattern);
    if (!match) throw new Error('Invalid release record ' + tag);
    const [, plugin, version] = match;
    if (git('tag', '--list', tag) === tag) {
      if (!requestedTag) continue;
      if (git('rev-parse', 'refs/tags/' + tag + '^{commit}') !== target) {
        throw new Error('Existing tag points to another commit: ' + tag);
      }
    }
    const record = 'releases/changesets/' + plugin + '-' + version + '.json';
    const origin = git('log', '--first-parent', '--diff-filter=A', '--format=%H', target, '--', record).split('\n');
    if (origin.length !== 1 || !fullSha.test(origin[0])) throw new Error('Cannot identify the recorded release for ' + tag);
    if (!requestedTag && origin[0] !== target) continue;
    if (git('diff', '--name-only', target, head, '--', record)) throw new Error('The recorded changeset has changed');
    const changeset = JSON.parse(git('show', target + ':' + record));
    if (changeset.plugin !== plugin || changeset.version !== version) throw new Error('Release identity differs for ' + tag);
    // Compare tracked content and modes as well as the claim. This catches a stale selection file,
    // additions and deletions. Plugin tests are excluded by the catalogue's shipping selection.
    const differing = git('diff', '--name-only', '--no-renames', origin[0], target, '--', record,
      'export-selection.json', 'sources.lock.json', '.agents/plugins', '.claude-plugin', 'plugins', 'hosts',
      ':(exclude,glob)plugins/*/tests/**');
    if (differing) throw new Error('Shipped files or the release record differ from ' + origin[0] + ': ' + differing);
    planned.push(tag);
  }
  return planned;
}

export function qualifiedJobs(jobs) {
  const platforms = ['ubuntu-latest', 'windows-latest', 'macos-latest'];
  return platforms.every(os => ['Gates', 'Native verified'].every(check => {
    const matches = jobs.filter(job => job.name === check + ' (' + os + ')');
    return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
  }));
}

export async function gateState(target, api) {
  if (!fullSha.test(target)) throw new Error('Invalid qualification SHA');
  const query = 'actions/workflows/gates.yml/runs?head_sha=' + target + '&branch=main&event=push&per_page=100';
  const { workflow_runs: runs } = await api(query);
  const exact = runs.filter(run => run.head_sha === target && run.head_branch === 'main' && run.event === 'push');
  for (const run of exact.filter(run => run.status === 'completed' && run.conclusion === 'success')) {
    const { jobs, total_count: count } = await api('actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
    if (jobs.length === count && qualifiedJobs(jobs)) return 'success';
  }
  if (exact.some(run => run.status !== 'completed')) return 'running';
  return exact.length ? 'failed' : 'absent';
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'plan' && args.length === 3) {
    for (const tag of planTags(process.cwd(), ...args)) console.log(tag);
    return;
  }
  if (mode === 'gates' && args.length === 1) {
    const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/' + path], { encoding: 'utf8' }));
    console.log(await gateState(args[0], api));
    return;
  }
  throw new Error('usage: release-target.mjs plan <main-sha> <target-sha> <optional-tag> | gates <target-sha>');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
