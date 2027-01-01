# IA Repository Law Kit (`inventarch/ia-repo-law-kit`)

One operating law for every agent team that works in a repository, whatever its host. The kit holds the nine laws as records and one tool, `scripts/repo-law.mjs`, that sets a repository up and keeps it in step. The tool needs Node.js 22 and Git 2.38 or later, has no dependencies and runs no shell.

## Set a repository up

From the repository, with `KIT` as this folder:

```sh
node KIT/scripts/repo-law.mjs setup                          # shows every file it would write
node KIT/scripts/repo-law.mjs setup --apply                  # observe mode: report, refuse nothing
node .ia/repo-law/repo-law.mjs setup --apply --mode enforce  # refuse, once the strays are gone
```

Set-up checks before it writes. It lists what it cannot settle for you, in the preview and with `--apply`, and exits 1:

- **Stops set-up:** the rules cannot be written into `AGENTS.md` or a host's file, or a Git hook would be lost. Nothing is written and no hook is installed until you settle it.
- **Yours to settle:** advice. `--keep-agents-ignored` keeps the rules on this machine, or Lefthook, Husky or `core.hooksPath` needs a line only you should add. Set-up writes the rest.

Commit what it writes: `.ia/repo-law/` (settings and a copy of the tool), the lane folder in `.gitignore`, a marked block in `AGENTS.md`, one-line pointers from other hosts' files, and `.github/workflows/ia-repo-law.yml`. Each clone then runs `hooks install` once.

## The commands

Run them as `node .ia/repo-law/repo-law.mjs <command>`. Anything that changes files previews first, except `start`.

| Command | What it does |
|---|---|
| `start "<task>"` | Makes `.worktrees/<task>` (or `<your folder>/<repository>/<task>`, below) on `work/<task>` from the freshly fetched default branch, registers it and copies the files `.worktreeinclude` names |
| `lanes` | Lists every worktree: whose it is, what holds it, and any that vanished with work not on the remote |
| `adopt` | Keeps a worktree a host made elsewhere, on record |
| `finish <lane>` | Says what holds the lane; `--apply` closes it, `--done "<who>"` records who confirmed it, `--archive` copies its ignored files out first |
| `sweep` | The same test over every worktree; `--apply --plan <digest>` closes exactly the list that was shown |
| `project` | Writes the repository's blocking laws into `AGENTS.md` |
| `versions` | Compares the pin with the lockfiles, the installed copy, the door entries and the `ia` on PATH; `--sync` moves door entries, `--all` covers every workspace the CLI tracks |
| `ci` | Writes the workflow |
| `check` | Everything above that can be tested, and exit 1 on an error |

## What enforces what

| Rule | Git hook | CI |
|---|---|---|
| No commit or push to a protected branch, no commit on a detached HEAD | refuses | no |
| Forbidden text, message shape | refuses | refuses |
| Large files, conflict markers, committed lanes | refuses | committed lanes only |
| Worktrees outside the lane folder | registers and says so | no |
| Teardown | no; `finish` and `sweep` refuse | no |
| Projection, workflow and IA version in step | no | refuses |
| Pull request title and description | no | refuses |

In `observe` mode both only report, and a fault in the tool itself is reported too, never held against the commit. In `enforce` mode `--no-verify` still skips a hook, and CI refuses only where the branch rules make its jobs required. No host can be forced to use the lane folder or to read `AGENTS.md` to the end.

## Settings

`.ia/repo-law/config.json`. The keys and their defaults are `DEFAULTS` in the tool; an unknown key is refused.

- `worktrees.root`: the lane folder inside the repository. `worktrees.disposable`: ignored paths a teardown may drop, such as `node_modules/`.
- `commits.forbid`: patterns no commit message, author address, branch name, pull request title or description may match.
- `pullRequests.sections`: headings a description must fill in.
- `rules`: which words and severities reach `AGENTS.md`, and how many bytes of them in full.
- `ci`: Node version, runner, `ia: "off"` to leave the records job out, and `catalog` for vendored distributions.

### Your own lane folder

A person who keeps every repository's worktrees in one place names it in the IA home's `config.json`:

```json
{ "repoLaw": { "worktrees": "<absolute folder outside every repository>" } }
```

`start` then makes `<folder>/<repository folder name>/<task>`. Lanes already in the repository's own folder stay lanes. The path is never written into the repository, and other people keep the default.

When `git worktree add` fails, `start` stops and prints Git's error, even if Git had already made the folder. That includes a post-checkout hook that refuses the place. It removes nothing: it names the folder and the branch Git left.

## What stays outside

- The register is a shared list, not a lock. A person who has a fenced coordination engine can name it in the IA home's `config.json` as `{ "repoLaw": { "coordination": "<path>" } }`, and `start` registers each lane there too.
- The tool never deletes a remote branch, merges, or changes a repository's settings.

## License

Apache-2.0.

## Review result

Use `delivery.git-review` for the whole offline procedure. Inspect the shared Git operating rules and prepare a read-only readiness report. The native `@template ia-repo-law-git-result` supplies a draft scaffold. Use a safe local name and review the rendered result before any separate write or delivery.
