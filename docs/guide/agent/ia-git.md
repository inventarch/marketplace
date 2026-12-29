# ia-git implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-repo-law/README.md)

Published identity `inventarch/ia-repo-law-kit` at `0.2.3`. Distribution `workspace-system/definition/distribution/ia-repo-law-distribution`.

## Responsibilities and acceptance tests

**Owns** the nine shared-repository operating laws, setup tooling and associated session behaviour inherited from ia-repo-law. The private operator selects protected branches, worktree location, hook ownership, CI requirements and observe or enforce mode.

**Process.** Inventory existing hooks, host files, local settings and branch protections. Produce a no-write setup plan with conflicts, intended file changes and manual steps. Treat setup as a distinct operation. After authorized setup, report what runs locally, what CI requires and what remains advisory. Keep the existing session handler in the migration inventory even when setup is declined.

**Acceptance.** A clean fixture produces a setup preview with no file changes. An existing hook that would be lost blocks setup without writes. Observe mode reports violations. An enforcing local hook can refuse a protected branch operation, but local bypass remains possible. Verify required CI separately. Use repo-law-check, compare file digests and test existing hook preservation. The operator resolves conflicts before a new preview.

## Execution sequence

The public name maps to [the existing Git tool](../../../kits/ia-repo-law/README.md). Keep the script name, settings, installed path and hook ownership unchanged. The session handler declares startup, resume, clear and compact. Preset inventory reads the declaration without dispatching it.

1. Inspect branches, existing hooks, the lane folder and generated instructions. Classify a lost hook as a blocker. Leave integration with an existing hook manager to its operator.
2. Setup and lane creation require separate authority. The start operation fetches and creates a worktree immediately. Use lanes for inspection. Adopt registers an existing worktree.
3. Finish shows holds on one lane. Sweep previews a set and requires the reviewed plan digest for application. Retain unmerged work and unconfirmed closures.
4. Test local enforcement separately from required CI. Protected branch hooks, tracked lane checks and pull-request metadata checks cover different events. Never report that CI enforces a rule covered only by a local hook.

## Route selection

This release contributes no recommended method binding. Selection reports its checks and effects.

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `repo-law-check` | workspace | 600 | `["${NODE}","${KIT}/scripts/repo-law.mjs","check"]` |

## Automatic entry points

- session `{"run": "scripts/session.mjs","events": ["startup","resume","clear","compact"], "timeout": 15}`
