# Install and host support

> [!TIP]
> **In short**
>
> - Install the `ia` plugin in your coding tool (two commands).
> - Run `/ia:init` in your repository to set it up.
> - Teams can commit two small files so everyone, in any tool, gets the same setup.

```mermaid
flowchart LR
  A["1️⃣ Install the plugin"]:::blue --> B["2️⃣ /ia:init<br/>in your repository"]:::purple --> C["3️⃣ Ask for work"]:::green

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

The catalogue is named `inventarch` and holds one plugin, `ia`. This page covers installing it in each host, setting it up for a team, and what each host actually loads. [docs/hosts.md](../hosts.md) has the full host table and what has been qualified on a real host.

## Install

### Claude Code

```sh
claude plugin marketplace add inventarch/marketplace
claude plugin install ia@inventarch
```

To pick up a new version, run `claude plugin marketplace update inventarch` and then `claude plugin update ia@inventarch`.

To have Claude Code update it for you, open `/plugin`, choose **Marketplaces**, pick `inventarch` and turn on auto-update. A team turns it on for everyone with `"autoUpdate": true` in [the repository's settings](#offer-the-catalogue-in-a-team-repository).

At session start the plugin also [says when an update is waiting](hooks-and-trust.md#the-update-notice). It never updates anything itself, and Codex, which runs no plugin hooks, gets no notice.

### Codex

```sh
codex plugin marketplace add inventarch/marketplace
codex plugin add ia@inventarch
```

`codex plugin marketplace upgrade` refreshes the Git snapshot. If the plugin's version did not change, Codex keeps its cached copy: run `codex plugin remove` and then `codex plugin add`.

### Google Antigravity

Antigravity 2.0, the Antigravity IDE and `agy` load the generated bundle in `hosts/antigravity/ia`. A workspace that opens this repository discovers it through `.agents/plugins.json`. For global activation, copy `hosts/antigravity/ia` into `~/.gemini/config/plugins/ia`.

### Gemini CLI

From a local checkout of this repository:

```sh
gemini extensions install ./hosts/gemini/ia
# or link it in place, so a git pull updates it:
gemini extensions link ./hosts/gemini/ia
```

### Open the workbench before setup

Enable `ia@inventarch` and start a thread in a trusted Git repository. Ask **Open the workbench and show what is waiting.** The local `ia_open_explorer` tool serves the same in-chat UI as Apps. No account, per-project configuration, npm download or IA initialization is needed for this preview. Hosts that cannot display the card receive cited text. Opening a folder alone does not create a message or author files.

The reader uses a bounded selection of root Markdown documents and package metadata. It can link a Markdown task ending in `(requires: Review proof)` to a unique checklist task named `Review proof`. Keep sensitive data out of source titles. Work, Library, Graph and Suggestions follow the selected project. Defer and Keep local affect only the card. There is no setup button that writes on your behalf.

The Codex launcher depends on a matching installed cache entry under the Codex home and a trusted project table. If the project cannot be verified, use the host's project picker or describe the goal in chat. An incomplete IA installation or incompatible language lock requests repair. Never pass a path to the opener. Set `IA_WORKBENCH_DISABLED=1` before starting the host to disable the workbench tools.

In a trusted IA workspace, the workbench uses the same published `@inventarch/mcp-door` version for the card and native calls. The first read may need npm access. The adapter checks the server's name and version before forwarding a call.

- **Installed workspaces** need a matching language version, archive and manifest in `.ia/distributions.lock.json`. The workbench reads exact `@inventarch/cli` and `@inventarch/mcp-door` pins in the root `package.json`. All declared versions must agree and be at least 3.13.0 within major version 3. With neither pin, the door defaults to 3.13.0. Public kits retain language 3.2.0.
- **The IA language source tree** authors its own language. When the lock is absent, the workbench checks the workspace and kernel declarations, the private repository manifest and the matching release, CLI and door versions. It runs the published door from the plugin directory and never executes checkout scripts.
- **If verification fails**, check the indicated lock, pin or npm release and reopen the workbench. A changed pin invalidates earlier cards. Discovery stops at the nearest IA boundary.

Installing a kit also needs npm and the registry. See [Kits](kits.md#installing-and-binding-a-kit).

### Verify a candidate build

Run `node tools/bundle-workbench.mjs --check` to verify the installed assets and the projection of the full steward playbook. To update them, build `@ia/mcp-app` in Apps and run `node tools/bundle-workbench.mjs --write <explorer.html> <pinned-door-directory>`. The HTML is split into four text files for the catalogue size limit. The launcher verifies the complete digest.

Run `node tools/smoke-workbench.mjs --codex <executable>` for a clean local install in a disposable profile with two trusted test repos. For real browser interaction run `node tools/smoke-workbench-ui.mjs --apps <apps-checkout> --out <evidence-directory>` with the Apps test dependencies and Chromium installed. Both tests use the host's app-server without a model turn. Only the second test renders a sandboxed MCP Apps frame. Add `--adopt` to either command for a separate second phase. It uses the pinned CLI to initialize the first disposable project, validates a plan and milestone, then checks that the same thread reads the declared relationship and refuses the old preview card.

## What each host loads

The Claude Code plugin under `plugins/ia` is the source. The Antigravity and Gemini CLI bundles under `hosts/` are generated from it by `tools/build-host-plugins.mjs`, and `tests/host-bundles.test.mjs` fails when a checked-in bundle differs from what the generator writes. Codex reads the same `plugins/ia` folder through its own manifest.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TB
  Source["plugins/ia<br/>(the source)"]
  Gen["tools/build-host-plugins.mjs<br/>(run by release.mjs version --write)"]
  Source --> Gen
  Gen --> AGY["hosts/antigravity/ia"]
  Gen --> GEM["hosts/gemini/ia"]

  Source --> CC["Claude Code<br/>.claude-plugin/plugin.json"]
  Source --> CX["Codex<br/>.codex-plugin/plugin.json"]

  CC --> CCm["MCP: .mcp.json<br/>door ia + connector inventarch"]
  CC --> CCh["Hooks: hooks/hooks.json<br/>bootstrap.mjs + handlers.mjs"]

  CX --> CXm["MCP: .codex-mcp.json<br/>door ia + connector inventarch"]
  CX --> CXh["Hooks: none<br/>(manifest sets an empty hook map)"]

  AGY --> AGYm["MCP: mcp_config.json<br/>door ia + connector inventarch"]
  AGY --> AGYh["Hooks: hooks.json<br/>scripts/agy-hook.mjs"]

  GEM --> GEMm["MCP: gemini-extension.json<br/>door ia + connector inventarch"]
  GEM --> GEMh["Hooks: hooks/hooks.json<br/>scripts/gemini-hook.mjs"]
```

</details>

| Host | Door | Account connector | Hooks |
| --- | --- | --- | --- |
| Claude Code | Yes, `plugins/ia/.mcp.json` (tools are named `mcp__plugin_ia_ia__<tool>`) | Yes, same file, public OAuth client `claude-code` | SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop |
| Codex | Yes, `plugins/ia/.codex-mcp.json` | Yes, same file, Streamable HTTP OAuth | None. `CODEX.md` tells the agent to run `scripts/bootstrap.mjs` itself |
| Google Antigravity | Yes, `mcp_config.json` | Yes, `mcp_config.json` | `scripts/agy-hook.mjs`, an adapter around the same bootstrap and handlers |
| Gemini CLI | Yes, `gemini-extension.json` | Yes, OAuth client `gemini-cli` | `scripts/gemini-hook.mjs`, an adapter around the same bootstrap and handlers |
| GitHub Copilot | Only through a door entry the repository commits | No | None |

<sub>📎 Sources: `plugins/ia/.mcp.json`, `plugins/ia/.codex-mcp.json`, `plugins/ia/.codex-plugin/plugin.json` (`"hooks": {"hooks": {}}`), `hosts/antigravity/ia/mcp_config.json`, `hosts/gemini/ia/gemini-extension.json`, and the imports at the top of `scripts/agy-hook.mjs` and `scripts/gemini-hook.mjs`.</sub>

### How the door launcher starts

The diagram shows the standalone launcher with the catalogue default. Codex and Claude workbench sessions [select the workspace version](#open-the-workbench-before-setup) before starting a native read. The door is a separate npm package. `scripts/door.mjs` never starts it through a shell, so it works the same on Windows, where `npx` is a `.cmd` shim.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  Start["host runs: node scripts/door.mjs"] --> Env["IA_KITS_DIR = value the host set,<br/>else plugin config/kits"]
  Env --> Override{"IA_CORE_NPX_CLI set?"}
  Override -- yes --> RunOverride["node IA_CORE_NPX_CLI -y @inventarch/mcp-door@3.13.0"]
  Override -- no --> Find{"npm's npx-cli.js<br/>next to this node?"}
  Find -- yes --> RunScript["node npx-cli.js -y @inventarch/mcp-door@3.13.0"]
  Find -- no --> Win{"Windows?"}
  Win -- yes --> Fail["exit 1: refuse, never run npx.cmd"]
  Win -- no --> RunPath["npx -y @inventarch/mcp-door@3.13.0 from PATH"]
  RunOverride --> Pipe["stdin, stdout, stderr passed through;<br/>SIGINT and SIGTERM forwarded;<br/>exit with the door's code"]
  RunScript --> Pipe
  RunPath --> Pipe
```

<sub>📎 Source: `plugins/ia/scripts/door.mjs` (`doorCommand`). The pinned version is `PINNED` in `scripts/lib/cli.mjs`, which `tools/consistency.py` holds equal to `sources.lock.json`.</sub>

</details>

## Set up a repository

Run `/ia:init` in the repository. It runs `ia init` (after you confirm its plan) and then offers to bind the three default kits. By hand:

```sh
node "<plugin root>/scripts/ia.mjs" init "<repository root>"            # preview
node "<plugin root>/scripts/ia.mjs" init "<repository root>" --apply --yes
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-method-kit --install --apply
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-kb-kit --install --apply
node "<plugin root>/scripts/kit.mjs" bind inventarch/ia-authoring-kit --install --apply
```

Always run IA through the plugin's `scripts/ia.mjs`, never an `ia` on your PATH. [Kits](kits.md#installing-and-binding-a-kit) explains what `bind --install` does.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
sequenceDiagram
  actor Person
  participant Init as ia:init skill
  participant IA as scripts/ia.mjs (IA CLI)
  participant Kit as scripts/kit.mjs
  Init->>IA: doctor --json --host claude
  alt already a workspace
    Init-->>Person: say so, go to kit setup
  else not a workspace
    Init->>Person: initialize now, not today, or never?
    alt now
      Init->>IA: init "<root>" --host claude (plan)
      Person->>Init: confirm
      Init->>IA: init "<root>" --apply --yes --host claude
    else not today or never
      Init->>IA: init "<root>" --decline today|forever
    end
  end
  Init->>Kit: bind <default kit> --install (preview)
  Person->>Init: agree
  Init->>Kit: bind <default kit> --install --apply
```

<sub>📎 Source: `plugins/ia/skills/init/SKILL.md`, section 0.</sub>

</details>

## Set it up for a team

### Offer the catalogue in a team repository

Commit this to the repository's `.claude/settings.json` to have Claude Code offer the catalogue to everyone who opens it:

```json
{
  "extraKnownMarketplaces": {
    "inventarch": {
      "source": { "source": "github", "repo": "inventarch/marketplace" }
    }
  },
  "enabledPlugins": {
    "ia@inventarch": true
  }
}
```

Add `"autoUpdate": true` beside `"source"` in the `inventarch` entry to have Claude Code update the plugin for everyone who accepts it.

Claude Code asks each person to trust the folder before it applies these settings. Nothing in this catalogue edits a person's own settings.

### Bootstrap a repository for every host

A repository can carry its own way in, so that a clone works the same in every host, with or without this plugin. Commit two pieces; neither holds a local path or a credential.

1. **The instruction block**, in `CLAUDE.md` and `AGENTS.md` (and `.github/copilot-instructions.md` for Copilot):

   ```markdown
   ## InventArch

   Start with `ia_session`. For any task, use `ia:work`, `ia:knowledge` or `ia:delivery`: call `ia_catalogue` with that lane, choose a key, then `ia_method` with the key, and follow only the packet it returns. If context was lost, call `ia_method` again with the same key and task.
   ```

2. **The door entry**, which starts the IA door with `npx` at the pinned version:

   | Host | File | Entry |
   | --- | --- | --- |
   | Claude Code | `.mcp.json` | `{ "mcpServers": { "ia": { "command": "npx", "args": ["-y", "@inventarch/mcp-door@3.13.0"] } } }` |
   | Codex | `.codex/config.toml` | `[mcp_servers.ia]` with `command = "npx"` and `args = ["-y", "@inventarch/mcp-door@3.13.0"]` |
   | Copilot in VS Code | `.vscode/mcp.json` | `{ "servers": { "ia": { "type": "stdio", "command": "npx", "args": ["-y", "@inventarch/mcp-door@3.13.0"] } } }` |
   | Copilot coding agent | The repository's Copilot MCP configuration on GitHub | The same server |

   On native Windows, Claude Code and Codex cannot start `npx` directly: use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "@inventarch/mcp-door@3.13.0"]`. With this plugin installed you need neither form, because the plugin's own door entry runs `node` on its launcher.

With the plugin installed, a committed `.mcp.json` entry adds a second copy of the door under `mcp__ia__<tool>`. That is harmless, and it is what a teammate without the plugin, or another host, uses. A committed entry must pin `@inventarch/mcp-door@3.5.0` or later, because older doors do not serve `ia_session`, `ia_catalogue` and `ia_method` ([docs/hosts.md](../hosts.md#the-ia-door)).

### Coexisting with the CLI-rendered plugin

If `ia host claude --user` (IA CLI 3.4.x) already registered its own rendered `ia@inventarch`, remove that registration before adding this catalogue. The steps are in the [root README](../../README.md#coexisting-with-the-cli-rendered-plugin), which `/ia:doctor` points to (`plugins/ia/skills/doctor/SKILL.md`, step 5).

## Where workspaces live

Workspaces default to `~/Documents/ia/<domain>`, for example `~/Documents/ia/studio`, and you can point elsewhere. `~/.ia` is the IA home only: configuration, state, the location registry, installed kits and task pins. The IA CLI refuses a workspace inside it.
