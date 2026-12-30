# Releases

[![ia plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Finventarch%2Fmarketplace%2Fmain%2Fplugins%2Fia%2F.claude-plugin%2Fplugin.json&query=%24.version&label=ia%20plugin)](../plugins/ia/CHANGELOG.md) [![Gates](https://github.com/inventarch/marketplace/actions/workflows/gates.yml/badge.svg?branch=main)](https://github.com/inventarch/marketplace/actions/workflows/gates.yml) [![License](https://img.shields.io/badge/license-Apache--2.0-green)](../LICENSE)

> This folder holds the reviewed inputs to plugin releases: release notes, and one changeset for each released version. The release tool writes nearly all of it. A contributor usually adds only a release note.

## What is here

| Path | Holds | Written by |
| --- | --- | --- |
| `pending/<id>.json` | Release notes: a bump (`patch`, `minor`, `major` or `none`), a title, a summary and the plugins they describe | `node tools/release.mjs note`, committed with your pull request |
| `changesets/<plugin>-<version>.json` | The notes one release consumed, with the plugin, its previous version and the bump. `main` holds those up to 1.10.2; later ones are on `stable` | The Release workflow; never edited |
| `latest.json` (on `stable` only) | The newest released version of each plugin, the CLI, the door and the public kits, for update notices | The Release workflow |

A note looks like this:

```json
{
  "format": "inventarch-marketplace.release-note.v1",
  "bump": "minor",
  "title": "Ship the upkeep agent prototype",
  "summary": "What someone who installs the plugin sees change.",
  "plugins": ["ia"]
}
```

Kit releases are recorded beside each kit (`kits/<kit>/releases.json` and `releases/<version>.json`), and the `@inventarch/public-kits` package version is raised with the kit release that changes it; see [kits/README.md](../kits/README.md#release-a-kit).

## The release flow

Releases are automatic (decision `public-automatic-releases`). Merging a pull request is the only human step.

1. **Pull request.** A change to a file a plugin ships adds a release note. Changes outside the shipped files, such as tooling, workflows, tests and repository docs, need none.
2. **Gates.** The merge runs [Gates](../.github/workflows/gates.yml) on `main` on Ubuntu, Windows and macOS. Merges that land while a run is going are tested together in the next one.
3. **Release.** When Gates passes, the [Release](../.github/workflows/release.yml) workflow takes the newest `main` commit that passed and:
   - finds the notes no release has used, by their ids, and stops if none asks for a bump;
   - checks that every npm version and sign-in address the plugin names answers;
   - stamps the next version, the `CHANGELOG.md` entry, the changeset and the host bundles, and checks the result;
   - commits that to `stable`, on top of the last release, and pushes the branch and the `<plugin>-v<version>` tag in one step;
   - creates the GitHub release.

`stable` only ever moves forward, and only this workflow's deploy key moves it. To withdraw a bad release, revert the change on `main` with a note; the revert is released as a higher version. A lower version would not reach people who already updated.

`main` keeps the notes a release used, because the workflow never writes to `main`. The changesets on `stable` tell the used ones apart, so leaving them does no harm. Remove them in any pull request with `node tools/release.mjs prune --base origin/stable`.

### When a release does not happen

The workflow is red and says why, and `stable` has not moved. It tries again after the next Gates run; to retry sooner, dispatch **Release** from `main`. A run that stopped after the push and before the GitHub release is finished by the next one.

When only the `@inventarch/public-kits` version is missing from npm, the workflow starts the [publish workflow](../.github/workflows/publish-public-kits.yml), which starts the release again when it is done. While the `npm` environment has a required reviewer, that publish waits for their approval. This wait is a notice on a green run, not a failure: look for a waiting or failed **Publish public kits** run when a release is late. A run left waiting also holds back the publish a newer release needs, so approve it or cancel it.

### One-time setup

An administrator does this once, before the first automatic release:

1. Create the environment `release`, limited to the branch `main`.
2. Create a deploy key with write access, and store its private half as the environment secret `RELEASE_DEPLOY_KEY`.
3. Apply `.github/rulesets/stable.json`, which lets only deploy keys create or move `stable`, and `.github/rulesets/stable-history.json`, which lets nobody delete or rewrite it. Any deploy key with write access counts, so keep this one the only one.

The catalogues still install from `main`, whose version no longer rises. Move them to `stable` as soon as the first automatic release has created it: until then, people who installed the plugin see no update.

## Rules for an ordinary pull request

- Do not edit a plugin's version, `sources.lock.json` `pluginVersion`, `CHANGELOG.md` or `changesets/` by hand.
- Add a note when you change a shipped file: `node tools/release.mjs note --plugin <name> --bump patch|minor|major|none --title "…" --summary "…"`. Pass `--id` to name the file yourself. A `none` note satisfies the check but never starts a release; when a release happens, it is folded in with the others.
- A note already pending on `main` accounts for the change that added it, not for yours. Add your own: a release may already have used the pending one, and rewording it would reach nobody.
- Put IA words in backticks. Release notes are published where a bare `@word` mentions a GitHub account, so the tool refuses one in a title or summary.

## Checks

| Command | When | What it does |
| --- | --- | --- |
| `node tools/release.mjs check` | CI and the Git hooks, on every pull request and push | Refuses a malformed note or changeset: unknown keys, an unknown plugin, an unknown bump, an empty title or summary, or a bare `@word` |
| `python tools/consistency.py --base origin/main` | CI and the pre-push hook | Refuses a plugin whose shipped bytes changed since the base unless a note added since the base names it, a note that repeats a released one, and a version or `CHANGELOG.md` edited by hand |
| `node tools/release.mjs plan --base <last release>` | Any time; `stamp` by the Release workflow | Prints the version each plugin would get from the notes since `origin/stable` (or `ia-v1.10.2` before it exists); `stamp` also writes it |
| `node tools/release-target.mjs ready` | The Release workflow; any time by hand | Prints which npm versions or sign-in addresses the plugins name but nobody can reach |
| `node tools/release.mjs show <tag>` | On `stable` | Prints one changeset as release notes |

## What the checks do not establish

The tooling establishes that every shipped change has a note and that the versions agree, not that the notes are accurate. The reviewer of the pull request that adds a note judges its prose: nobody reviews it again before it is released.
