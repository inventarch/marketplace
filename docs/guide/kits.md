# Kits

> [!TIP]
> **In short**
>
> - A **kit** is a packaged, versioned method: records that describe how to do a kind of work.
> - The plugin comes with **9 public kits**. Three of them are the default methods for the three lanes.
> - You **install** a kit into your repository, then **bind** it to the keys it should answer.

```mermaid
flowchart LR
  K["📦 Kit<br/>ia-method"]:::green -- "kit.mjs bind --install" --> R["📁 Your repository<br/>lock + bindings"]:::amber
  R --> L["🛣️ Lane keys<br/>work.task, work.plan ..."]:::purple

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

A kit is a versioned, released set of IA records with a few sidecar files. The `ia` plugin carries nine public kits and can use kits installed in the IA home. A repository binds a kit's capabilities to lane keys, and the lanes deliver the bound capability as a packet ([Lanes, the door and the packet](lanes-and-packets.md)).

## The nine public kits

Their sources are under [`kits/`](../../kits/README.md). [`kits/index.json`](../../kits/index.json) lists each kit's latest release and the keys it offers.

| Kit | Role | What it gives you |
| --- | --- | --- |
| [`ia-method`](../../kits/ia-method/README.md) (`inventarch/ia-method-kit`) | Work lane default | The IA operating loop, the ceiling on work that rests on a provisional foundation, and one method capability (a four-cell orient, plan, act, learn playbook) for every public IA record word, plus one over the vocabulary. Also runs the [method reports](method-reports.md) as an advisory hook |
| [`ia-kb`](../../kits/ia-kb/README.md) (`inventarch/ia-kb-kit`) | Knowledge lane default | Where knowledge goes and where workspaces live, binding a document to its record, maintenance, checks, migration and review |
| [`ia-authoring`](../../kits/ia-authoring/README.md) (`inventarch/ia-authoring-kit`) | Delivery lane default | Authoring records of existing IA words, host plugins (lower, project, evaluate, qualify) and plugin catalogues |
| [`ia-approval`](../../kits/ia-approval/README.md) (`inventarch/ia-approval-kit`) | Public base vocabulary | `approval-system` (`@approver`, `@approval-rule`, `@docket`, `@approval`) and the offline Ed25519 + RFC 8785 JCS `check-seal` verifier |
| [`ia-repo`](../../kits/ia-repo/README.md) (`inventarch/ia-repo-kit`) | Public base vocabulary | `repo-system` (`@repository`, `@layer`, `@package`, `@area`), the offline `check-layers` verifier, and the offline `repo-structure` procedure (`delivery.repo-structure`) |
| [`ia-slack-base`](../../kits/ia-slack-base/README.md) (`inventarch/ia-slack-base-kit`) | Public base vocabulary | `slack-system` (`@slack-channel`), five channel governance rules and the offline `check-slack-channels` verifier |
| [`ia-design-base`](../../kits/ia-design-base/README.md) (`inventarch/ia-design-base-kit`) | Public base vocabulary | `design-base-system` (`@design-token`, `@level`, `@part`, `@slot`, `@pattern`, `@recipe`) and the offline `check-design-patterns` verifier |
| [`ia-product-base`](../../kits/ia-product-base/README.md) (`inventarch/ia-product-base-kit`) | Public base vocabulary | `product-base-system` (`@prd`) with its relationships and ratification rules, and the offline `check-prds` verifier |
| [`ia-repo-law`](../../kits/ia-repo-law/README.md) (`inventarch/ia-repo-law-kit`) | Operating law | Nine laws for repositories several agent teams share, and the tool that sets them up: worktree lanes and teardown, Git hooks, the projected `AGENTS.md`, version checks and the CI workflow |

The three lane defaults and `ia-repo` (`delivery.repo-structure`) offer binding keys. The other four base vocabulary kits offer none yet; they carry vocabulary and checks. `ia-repo-law` offers none and mints no words. All nine are also published together as the npm package [`@inventarch/public-kits`](../public-kits-package.md), for a door or workspace without the plugin.

## Anatomy of a kit

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart LR
  subgraph Kit["kits/ia-name/"]
    Release[".ia/release.json<br/>id, version, dependencies, assets"]
    Src[".ia/src/<br/>the IA records"]
    Lock[".ia/distributions.lock.json<br/>the language base"]
    Hist["releases.json + releases/version.json<br/>recorded releases (immutable once published)"]
    subgraph Sidecars["Sidecars (optional)"]
      Checks["checks.json<br/>argv for each @check"]
      Bind["bindings.json<br/>keys it recommends, unbound list"]
      Deliv["delivery.json<br/>whole capabilities"]
      OnW["onwrite.json<br/>checks after a file write"]
      Hand["handlers.json<br/>session, prompt, tool, stop handlers"]
    end
    Assets["scripts/, assets/<br/>declared assets"]
  end
  Checks --> CheckRunner["scripts/check.mjs"]
  Bind --> BindVerb["kit.mjs bind, resolve refusals"]
  Deliv --> Resolver["packet: every cell in order"]
  OnW --> HookPost["handlers.mjs post"]
  Hand --> HookAll["handlers.mjs session, prompt, pre, post, stop"]
```

<sub>📎 Sources: `plugins/ia/scripts/lib/kit.mjs` (`SIDECARS`, `kitChecks`, `kitBindings`, `kitDelivery`, `kitOnWrite`) and `scripts/lib/handlers.mjs` (`kitHandlers`).</sub>

</details>

Which public kits carry which sidecars today:

| Kit | `checks.json` | `bindings.json` | `delivery.json` | `onwrite.json` | `handlers.json` |
| --- | --- | --- | --- | --- | --- |
| ia-method | | yes | yes | yes | yes |
| ia-kb | yes | yes | yes | | |
| ia-authoring | yes | yes | yes | | |
| ia-repo | yes | yes | yes | | |
| ia-approval, ia-slack-base, ia-design-base, ia-product-base | yes | | | | |
| ia-repo-law | yes | | | | yes |

Every public kit depends only on the language base, `inventarch/language ^3.0.0`.

## Where the core finds a kit

The plugin's own folder wins. A kit from the IA home is used only when the plugin does not carry a kit with the same id, and then only its newest installed version.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  Q["findKit(id or folder)"] --> P{"In the plugin's config/kits?<br/>(IA_CORE_KITS_DIR overrides, for tests)"}
  P -- yes --> Use1["use the carried kit"]
  P -- no --> H{"In IA home kits/folder/version/?<br/>(newest version whose descriptor<br/>names that version)"}
  H -- yes --> Use2["use the home kit"]
  H -- no --> R["refuse IA-CORE-KIT-UNKNOWN"]
```

<sub>📎 Source: `plugins/ia/scripts/lib/kit.mjs` (`listKits`, `homeKits`, `findKit`). The door finds kits through `IA_KITS_DIR`, which the plugin sets to its `config/kits`, and in `<IA home>/kits` ([docs/hosts.md](../hosts.md#the-ia-door)).</sub>

</details>

Finding a kit is not enough to run it. A key bound in a repository runs only when the repository's own lock, `.ia/distributions.lock.json`, installs that kit (`requireKitInstalled`). A carried copy or a home copy never stands in for a missing lock row.

### Dependencies

A kit may depend on other kits through its `.ia/release.json`. The core looks for each dependency, in order, among the plugin's kits, then every version in the IA home, then the dependency's folder next to the depending kit. The first whose latest release satisfies the range wins (`findDependency`). A cycle, a missing dependency, or two ranges no single release satisfies refuse with `IA-CORE-KIT-DEPENDENCY`.

## The `kit.mjs` verbs

Every verb that writes previews unless you pass `--apply`. The exception is `adopt`, kept for older instructions, which applies unless you pass `--dry-run`.

| Verb | What it does |
| --- | --- |
| `list` | Every kit the core can resolve: origin, latest release, versions, checks, whole capabilities, offered keys, and its `unbound` list |
| `check [<kit>]` | Each kit's latest release agrees with its sources, records and sidecars; shows `runsCode` or why not |
| `status <kit> [<repo>]` | Installed in this workspace or not, and which release |
| `root <kit>` | A folder to pass as `--root` when reading a kit's records directly |
| `add <kit> [<repo>]` | Installs the kit's latest release into the workspace (`vendor/ia/` and the lock) |
| `add --from <folder or archive>` | Validates a kit and installs it into `<IA home>/kits/<kit>/<version>/`; never overwrites an installed version. The archive is one of a kit folder, or an IA distribution archive (`*.ia.tgz`), which is accepted only when the pinned CLI packs its content back to the same bytes |
| `bind <kit> [--install]` | Writes the keys the kit recommends that the repository does not bind yet; `--key`, `--capability` and `--profile` bind one key |
| `upgrade [<kit>]` | Installed kits behind their latest release; `--apply` [upgrades them](#upgrading), forward only |
| `repin --project <p> --task <t>` | Moves a task pin's keys to the kits now available |
| `rebind <from-kit> <to-kit> [--keys a,b]` | Moves bound keys to another kit with the same capabilities, for a renamed or split kit |

<sub>📎 Source: the header of `plugins/ia/scripts/kit.mjs`. Binding by hand is `scripts/bind.mjs` (`show`, `set`, `default`, `precedence`, `recommend`).</sub>

## Installing and binding a kit

`bind` refuses a kit the repository's lock does not install, on a preview too (`IA-CORE-KIT-NOT-INSTALLED`). `--install` installs it first. There are two routes:

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  A["kit.mjs bind kit --install --apply"] --> I{"Lock already installs the kit?"}
  I -- yes --> Bind["write the recommended keys<br/>that are not bound yet"]
  I -- no --> P{"Does @inventarch/public-kits carry it?<br/>(config/public-kits.json + plugin's kits)"}
  P -- no --> Adopt["adopt: same as kit.mjs add<br/>(ia install kit --catalog vendor/ia/catalog.json)"]
  Adopt --> Bind
  P -- yes --> S{"Lock has a direct packages row<br/>for a kit the package carries?"}
  S -- yes --> C["refuse IA-CORE-INSTALL-CONFLICT:<br/>use kit.mjs add kit --apply instead"]
  S -- no --> L{"Workspace has a lock?"}
  L -- no --> Seed["seed a language-only lock,<br/>ia restore --apply --yes"]
  L -- yes --> Pkg
  Seed --> Pkg["ia install --package @inventarch/public-kits@version --apply --yes<br/>(installs every kit the package carries)"]
  Pkg --> R{"Result"}
  R -- "exit 0 and the kit is installed<br/>through the package entry" --> Bind
  R -- "refused and nothing moved" --> RB["restore the lock and generation,<br/>refuse with the CLI's code"]
  R -- "timed out, or the lock moved" --> U["refuse IA-CORE-INSTALL-UNCERTAIN:<br/>nothing removed, inspect before retrying"]
```

<sub>📎 Source: `plugins/ia/scripts/lib/kit.mjs` (`installForBind`, `installRoute`, `shadowingRows`). The package route needs npm on PATH and a reachable registry. The package name and version live in `plugins/ia/config/public-kits.json`.</sub>

</details>

The public defaults:

```sh
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-method-kit --install --apply
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-kb-kit --install --apply
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-authoring-kit --install --apply
```

## Upgrading

```sh
node "<plugin root>/scripts/kit.mjs" upgrade            # preview: which kits move, from and to which versions
node "<plugin root>/scripts/kit.mjs" upgrade --apply
```

A kit installed through `@inventarch/public-kits` moves with the package (`ia install --package`), so every kit in it moves together. A kit installed on its own is adopted at the version the plugin carries. Upgrade only goes forward: a newer kit or package in the lock is listed under `skipped` and stays. On a fresh clone, with a committed lock and no active installation, `--apply` runs `ia restore` first.

The resolver runs the copy of a kit that the plugin carries (or the one a task pin keeps), not the one in the lock. When the two versions differ, the packet's `missing` list (`kit-lock`), `kit.mjs status` and the session start say both.

## How the resolver reads a kit

The resolver never reads a kit's records in place. It copies the kit's `.ia/` and declared assets into a per-user cache folder under the system temp folder (`inventarch-core-<user>`), restores it offline with the IA CLI, and checks the copy against the source digests every time it reuses it. A copy that changed is refused with `IA-CORE-CLOSURE-INTEGRITY`.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart LR
  K["kit folder"] --> D["digest .ia/ and declared assets"]
  D --> T{"cache has kit-folder-digest/<br/>with an active generation?"}
  T -- yes --> V{"copy still matches<br/>the source digests?"}
  V -- yes --> Read["read records at that root"]
  V -- no --> X["refuse IA-CORE-CLOSURE-INTEGRITY"]
  T -- no --> W["copy into a temp folder,<br/>vendor dependencies,<br/>ia restore --apply --yes"]
  W --> M["rename into place<br/>(first writer wins)"]
  M --> Read
```

<sub>📎 Source: `plugins/ia/scripts/lib/kit.mjs` (`readRoot`, `userCache`). The cache folder is refused when another user owns it; under a sandbox that forbids the temp folder, set `TMPDIR` (or `TEMP` on Windows).</sub>

</details>

The CLI is resolved the same way everywhere (`scripts/lib/cli.mjs`): `--cli`, then `IA_CLI_PATH`, then the repository's own pinned `@inventarch/cli` (searching up to the nearest `.git`), then exactly 3.13.0 through npm's npx. Never an `ia` on PATH and never a shell. A CLI from an older major than the one a kit was packed with is refused (`IA-CORE-CLI-UNSUPPORTED`).

## Systems, kits and where contributions belong

InventArch separates vocabulary, routing and methodology (decision `public-systems-and-kits-custody`):

1. **Systems** (`@system` and `@schema`s) define vocabulary: what each word means, its fields, its relationships and how it lowers into validation or code in the open engine ([`inventarch/ia`](https://github.com/inventarch/ia)). Local systems need no pin. Adopted systems are pinned by exact version and digests, so validation can run offline.
2. **Kit routing specifications** are the target lightweight local contract: "use this kit when", with its inputs and outputs, so a local agent can decide when to call a hosted service without seeing its playbooks.
3. **Kit bodies** come in two kinds. Public starter and base kits live in this repository and run offline. Proprietary advanced kits run only on the InventArch API and are never vendored into a repository.

That custody model is the target. A lock row of `kind: "hosted"` is recognized today: a binding to such a kit refuses with `IA-CORE-KIT-HOSTED` and points to the authenticated service (`requireKitInstalled`).

| You want to contribute or build | Where it belongs |
| --- | --- |
| How declared words lower into validation, mandates, projections, door tools or engine execution | [`inventarch/ia`](https://github.com/inventarch/ia) |
| A shared public system and a starter kit built on the open engine, or an improvement to the `ia` plugin | This repository |
| Code that wires IA words to your own backend, MCP server or authentication, or a proprietary domain kit | Your own repository or private catalogue |

## Kit names

Every kit follows one pattern, public or not (decision `public-kit-naming`). The five base vocabulary kits are the exception for system names: their main systems are `approval-system`, `repo-system`, `slack-system`, `design-base-system` and `product-base-system`, each with a `<system>-steward`.

| Part | Name |
| --- | --- |
| Folder | `ia-<name>` |
| Kit id | `inventarch/ia-<name>-kit` |
| Main system | `ia-<name>` by default |
| Extra systems | `ia-<name>-<part>`, for example `ia-authoring-host` |
| Workspace | `ia-<name>-kit` |
| Distribution | `ia-<name>-distribution` |
| Steward | `ia-<name>-steward` by default |

A bound capability shows to people as `ia-<lane>:<activity>`, the key re-spelled whichever kit supplies it: `work.milestone` reads `ia-work:milestone`, and `work.*` reads `ia-work`. Whether a kit is public is shown by the repository that holds it, never by its name.

To change a kit or release one, see [kits/README.md](../../kits/README.md) and [Maintaining this repository](maintaining.md#from-kit-sources-to-what-ships).
