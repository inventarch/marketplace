#!/usr/bin/env node
// The session handler: tells an agent, as it starts, where it stands and which lanes are open. It reads local state
// only, asks no remote, changes nothing, and says nothing in a repository that has not adopted the law.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.IA_WORKSPACE_ROOT || process.cwd();
const tool = '.ia/repo-law/repo-law.mjs';
if (existsSync(join(root, tool))) {
  // The kit's own copy runs, never the repository's: the core trusts this kit's recorded bytes and no others.
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('repo-law.mjs', import.meta.url)), 'lanes', '--json'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 12_000 });
  try {
    const { lanes, vanished } = JSON.parse(run.stdout);
    const row = lane => `- ${lane.path}: ${lane.lane?.task ?? 'no task recorded'} (${lane.lane?.agent ?? 'unknown host'}${lane.housing === 'stray' ? ', outside the lane folder' : ''})`;
    const text = [
      `This repository keeps one worktree per task. Start yours with: node ${tool} start "<task>". Never edit the main checkout or another team's lane.`,
      lanes.length ? `Open now (${lanes.length}):\n${lanes.slice(0, 12).map(row).join('\n')}${lanes.length > 12 ? `\n- and ${lanes.length - 12} more` : ''}` : 'No lane is open.',
      ...vanished.filter(lane => !lane.onRemote).map(lane => `A worktree is gone and its last commit is not on the remote: ${lane.path} at ${lane.head}. Tell the person.`),
    ].join('\n');
    process.stdout.write(JSON.stringify({ additionalContext: text }) + '\n');
  } catch { /* a session never fails because this could not answer */ }
}
