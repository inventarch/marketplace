# How the IA marketplace works

[Compose a private agent with ia-agent](agent/ia-agent.md) · Preset commands, route precedence and implementation specifications for all nine kits.


> [!TIP]
> **In short**
>
> - You ask the agent for work in plain words.
> - A **lane** decides what kind of work it is, and a **kit** supplies the method for it.
> - The agent gets the method as a **packet** of step-by-step instructions and follows only that.

```mermaid
flowchart LR
  You["🙋 You"]:::blue --> Lane["🛣️ Lane<br/>Work · Knowledge · Delivery"]:::purple
  Lane --> Door["🚪 IA door<br/>looks up the method"]:::purple
  Door --> Kit["📦 Kit<br/>the method itself"]:::green
  Kit --> Packet["📋 Packet<br/>steps to follow"]:::purple
  Packet --> Agent["🤖 Agent<br/>does the work"]:::blue

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

These pages explain the parts of this repository one at a time, with diagrams drawn from the code. Each page names the files it describes, so you can check a claim against the source. When a page and the code disagree, the code is right and the page is a bug.

| Page | Read it when you want to know |
| --- | --- |
| [Install and host support](install.md) | How to install the `ia` plugin in Claude Code, Codex, Google Antigravity or Gemini CLI, how to set up a team repository, and what each host loads |
| [Lanes, the door and the packet](lanes-and-packets.md) | How a request becomes a method packet: the three lanes, the IA door, bindings, task pins and what a packet holds |
| [Kits](kits.md) | What a kit is, the ten public kits, where the core finds kits, how `kit.mjs` installs and binds them, and how systems, kits and hosted methods divide |
| [Hooks, handlers and kit trust](hooks-and-trust.md) | What runs at session start and around tool calls, which kits may run code, and how a governed repository fails closed |
| [Account, design service and delegation](account-and-services.md) | The InventArch account connector, installing licensed kits after sign-in, the hosted design stage and `/ia:delegate` |
| [Method reports](method-reports.md) | The ceiling and exit-evidence reports, the advisory hook that runs them, and the method gate |
| [Maintaining this repository](maintaining.md) | The repository layout, how kit sources become the bundled kits and the npm package, the gates, and how a plugin version is released |

Older pages that go deeper on one subject: [docs/hosts.md](../hosts.md) (host details, kit trust and process hygiene), [docs/adding-plugins.md](../adding-plugins.md) (plugin layout rules), [kits/README.md](../../kits/README.md) (kit sources and kit releases), [releases/README.md](../../releases/README.md) (release notes and the release flow), [docs/public-kits-package.md](../public-kits-package.md) (the npm package) and [docs/decisions.md](../decisions.md) (every decision record).

## The whole system on one page

The `ia` plugin carries no method of its own. A host loads the plugin, the plugin's lanes ask the IA door for a method, and the door answers from a kit the repository binds. Hooks add context around the session and run the handlers that trusted kits declare.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart LR
  subgraph Host["Host: Claude Code, Codex, Antigravity or Gemini CLI"]
    Skills["Lane skills<br/>ia:work, ia:knowledge, ia:delivery"]
    UserSkills["User skills<br/>ia:init, ia:doctor, ia:delegate"]
    Agents["Agents<br/>reader, worker, checker, upkeep"]
    Hooks["Hook commands<br/>hooks/hooks.json"]
  end

  subgraph Plugin["plugins/ia"]
    Door["scripts/door.mjs<br/>starts @inventarch/mcp-door"]
    Boot["scripts/bootstrap.mjs"]
    Handlers["scripts/handlers.mjs"]
    Tools["scripts/kit.mjs, bind.mjs,<br/>resolve.mjs, check.mjs"]
    Bundled["config/kits/<br/>nine bundled kits"]
  end

  subgraph Repo["Your repository"]
    Src[".ia/src records"]
    Bindings[".ia/bindings.json"]
    Lock[".ia/distributions.lock.json"]
    Gov[".ia/governance.json (optional)"]
  end

  HomeKits["IA home kits<br/>~/.ia/kits/kit/version/"]
  CLI["IA CLI @inventarch/cli 3.13.0<br/>(scripts/lib/cli.mjs)"]
  Account["InventArch account connector<br/>api.staging.inventarch.com/mcp"]

  Skills -- "ia_session, ia_catalogue, ia_method" --> Door
  Door -- "IA_KITS_DIR" --> Bundled
  Door --> HomeKits
  Door --> Repo
  UserSkills --> Tools
  Agents --> Tools
  Tools --> CLI
  CLI --> Repo
  Tools --> Bundled
  Tools --> HomeKits
  Hooks --> Boot
  Hooks --> Handlers
  Handlers -- "trusted kits only" --> Bundled
  Handlers --> HomeKits
  UserSkills -. "after sign-in" .-> Account
```

<sub>📎 Sources: `plugins/ia/.mcp.json`, `plugins/ia/hooks/hooks.json`, `plugins/ia/scripts/door.mjs`, `plugins/ia/scripts/lib/kit.mjs` (`listKits`), `plugins/ia/scripts/lib/cli.mjs`. The door itself is the separate package `@inventarch/mcp-door`; its internals are not in this repository.</sub>

</details>

## Words used on these pages

| Word | Meaning here |
| --- | --- |
| Host | The coding agent that loads the plugin: Claude Code, Codex, Google Antigravity, Gemini CLI, or GitHub Copilot through a committed door entry |
| Lane | One of three entry skills: `ia:work`, `ia:knowledge`, `ia:delivery`. A lane picks a key and asks the door for its method |
| Key | `<lane>.<activity>`, such as `work.task` or `delivery.review`. `<lane>.*` answers any activity of that lane without its own key |
| Kit | A versioned, released set of IA records plus sidecar files (`checks.json`, `bindings.json`, `delivery.json`, `onwrite.json`, `handlers.json`) |
| Binding | The repository's choice of kit and capability for a key, in `.ia/bindings.json` |
| Packet | The JSON the door or `resolve.mjs` returns: the method's instructions, the rules that apply, the role, and what the host must enforce |
| Pin | The record of which kit version and capability a task resolved, so later runs of the same task get the same method |
| IA home | `IA_HOME` when it is set (it must be an absolute path, or the scripts refuse it), else `~/.ia`. It holds configuration, installed kits and task pins; the IA CLI refuses a workspace inside it |
