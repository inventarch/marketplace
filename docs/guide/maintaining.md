# Maintaining this repository

> [!TIP]
> **In short**
>
> - Edit kits only under `kits/`. Tools copy them everywhere else.
> - Every pull request runs the same checks you can run locally.
> - Nobody bumps versions by hand: add a release note, and an operator cuts the release.

```mermaid
flowchart LR
  E["✏️ Edit"]:::blue --> C["🧪 Checks<br/>local + CI"]:::purple --> R["👀 Review<br/>code owner"]:::amber --> M["🔀 Merge"]:::green --> V["🏷️ Release<br/>operator"]:::green

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

This page is for contributors and maintainers. Read [CONTRIBUTING.md](../../CONTRIBUTING.md) and [AGENTS.md](../../AGENTS.md) first; they hold the rules. This page shows how the pieces fit.

## Repository layout

| Path | What it holds |
| --- | --- |
| [`plugins/ia/`](../../plugins/ia/README.md) | The core plugin: lanes and user skills, agents, the door launcher, hooks, the kit verbs, and the bundled kits under `config/kits/` |
| [`kits/`](../../kits/README.md) | The public kit sources (the source of truth), their release history, the bundle map (`bundle.json`) and the kit index (`index.json`) |
| `hosts/` | Generated Google Antigravity and Gemini CLI bundles of the plugin ([docs/hosts.md](../hosts.md)) |
| [`packages/public-kits/`](../../packages/public-kits/README.md) | The `@inventarch/public-kits` npm package, generated from the bundled kits |
| [`releases/`](../../releases/README.md) | Pending release notes and the changesets of released plugin versions |
| [`.ia/src/`](../../.ia/src/workspace.ia) | This repository's own IA workspace: its specs and decisions |
| `docs/` | These pages, [host support](../hosts.md), [adding a plugin](../adding-plugins.md), the [decision index](../decisions.md) and the kit contract specs |
| `tools/`, `tests/`, `schemas/` | The validator, the consistency check, the kit, release, selection and host-bundle tools, and their tests |
| `.claude-plugin/`, `.agents/plugins/` | The Claude Code and Codex catalogue manifests |
| `sources.lock.json` | The pinned IA CLI and language base, and each plugin's released version |
| `export-selection.json` | The hash of every file a plugin ships |

Every Markdown file must be a record's `source` or sit under a spec's `covers` path in `.ia/src/workspace.ia`, and every decision needs a `@decision` record and a row in `docs/decisions.md`. `tools/validate.py` refuses a document without its record.

## From kit sources to what ships

`kits/<kit>` is the only place a kit is edited. Tools copy and pack it into everything else, and the gates fail when a copy drifts.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart LR
  Src["kits/ia-name/<br/>(edit here)"]
  Src -- "tools/kit.mjs pack<br/>(pinned CLI, temp copy)" --> Rel["kits/ia-name/releases.json<br/>+ releases/version.json"]
  Src -- "tools/kit.mjs bundle --write" --> Bun["plugins/ia/config/kits/ia-name/<br/>(byte-for-byte copy)"]
  Rel -- "tools/kit.mjs index --write" --> Idx["kits/index.json"]
  Bun -- "tools/kit.mjs package --write" --> PkgJson["packages/public-kits/package.json<br/>+ plugins/ia/config/public-kits.json"]
  PkgJson -- "package --build<br/>(publish workflow only)" --> Npm["@inventarch/public-kits on npm"]
  Plug["plugins/ia/"] -- "tools/build-host-plugins.mjs" --> Hosts["hosts/antigravity/ia,<br/>hosts/gemini/ia"]
  Bun --> Plug
```

<sub>📎 Sources: the headers of `tools/kit.mjs`, `tools/pack-kit.mjs`, `tools/bundle-kits.mjs`, `tools/public-kits.mjs` and `tools/build-host-plugins.mjs`, and `kits/bundle.json`.</sub>

</details>

A kit release is two commits: a sources commit, then a stamp commit that records it. The release row pins the sources commit, so a pull request that records a kit release must merge with a merge commit; `tools/consistency.py` refuses a `source.commit` that is not an ancestor of `HEAD`. A recorded release is immutable once published. The steps are in [kits/README.md](../../kits/README.md#release-a-kit).

## The gates

`npm ci` at the root installs Biome, lefthook and the pinned `@inventarch/cli` 3.13.0, and lefthook installs the Git hooks. The same checks run in three places:

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  subgraph Local["On your machine (lefthook.yml)"]
    PC["pre-commit: validate, selection, bundle,<br/>index, package, consistency,<br/>release notes, lint, language, layering"]
    PP["pre-push: the same checks,<br/>consistency against the base"]
  end
  subgraph PR["Pull request into main (gates.yml, Ubuntu)"]
    G["Gates (ubuntu-latest):<br/>the checks + the three test suites"]
    N["Native shards, then<br/>Native verified (ubuntu-latest)"]
    MG["Method gate (report only)"]
  end
  subgraph Push["Push to main"]
    GM["Gates on Ubuntu, Windows and macOS"]
  end
  Local --> PR
  PR -- "both required checks pass,<br/>threads resolved, code-owner review" --> Merge["merge commit into main"]
  Merge --> Push
```

<sub>📎 Sources: `lefthook.yml`, `.github/workflows/gates.yml`, `.github/workflows/method-gate.yml` and `.github/rulesets/main.json` (required checks `Gates (ubuntu-latest)` and `Native verified (ubuntu-latest)`) with `.github/rulesets/main-review.json` (code-owner review, merge commits only).</sub>

</details>

| Command | What it checks |
| --- | --- |
| `python tools/validate.py` | What ships: plugin layout and components, manifests, skills and agents, hooks and the door, and that every decision and document has its record |
| `python tools/selection.py --check` | `export-selection.json` holds the hash of every shipped file |
| `node tools/bundle-kits.mjs --check` | The bundled kits are byte for byte the sources under `kits/` |
| `node tools/kit.mjs index --check` and `package --check` | The kit index and the `@inventarch/public-kits` claim match the kits |
| `python tools/consistency.py --base origin/main` | Encoding, links and anchors, IA pins, versions, release notes for shipped changes, and published kit releases left untouched |
| `node tools/release.mjs check` | Pending release notes and changesets are well formed |
| `npm run lint` | Biome lint over the JavaScript |
| `node tools/check-language.mjs` | Every bundled kit and `.ia/src` restored and validated by the pinned CLI |
| `node tools/check-kit-layering.mjs` | Blocking 0.x allowlist layering, runnable offers and prospective `runsCode: false` evaluator inventory |
| `npm test` | The repository, tool and plugin test suites |

Two host checks stay local because they need the hosts installed: `claude plugin validate --strict plugins/ia && claude plugin validate --strict .`, and `node tools/smoke-codex.mjs` after a manifest, skill or `CODEX.md` change. Validation and tests never push, publish, install, invite or change access.

## Releasing a plugin version

Nobody bumps a plugin version by hand. A pull request that changes a shipped file adds a release note, and an operator-started workflow folds the notes into the next version.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
sequenceDiagram
  actor Contributor
  actor Operator
  participant Main as main
  participant RPR as Release pull request workflow
  participant Next as release/next PR
  participant Rel as Release workflow

  Contributor->>Main: PR with a change + releases/pending/id.json<br/>(node tools/release.mjs note)
  Operator->>RPR: dispatch from main
  RPR->>RPR: release.mjs version --write<br/>(manifests, sources.lock.json, CHANGELOG,<br/>changeset, host bundles, notes removed)
  RPR->>Next: open or update the PR, dispatch Gates
  Operator->>Main: merge release/next with a merge commit
  Main->>Rel: push that adds releases/changesets/**
  Rel->>Rel: wait for Gates on that commit
  Rel->>Rel: tag plugin-vversion, create the GitHub release
```

<sub>📎 Sources: [releases/README.md](../../releases/README.md), `.github/workflows/release-pr.yml`, `.github/workflows/release.yml` (triggered by `releases/changesets/**` on `main`) and `tools/release.mjs` (which calls `buildHostPlugins`). Claude Code and Codex install the catalogue from `main`, so users get a merged release the next time they update the plugin. Publishing `@inventarch/public-kits` is a separate workflow only an operator dispatches ([docs/public-kits-package.md](../public-kits-package.md)).</sub>

</details>

A change that touches only repository docs, tooling, workflows or tests ships nothing and needs no release note.
