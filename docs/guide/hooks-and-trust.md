# Hooks, handlers and kit trust

> [!TIP]
> **In short**
>
> - **Hooks** run automatically: when a session starts, around tool calls, and when a turn ends.
> - At start-up the plugin tells the agent where it is. It only reads and never blocks.
> - Kits can add their own hooks, but only **trusted** kits may run code. In a **governed** repository, a trusted kit can stop a risky edit.

```mermaid
flowchart LR
  S["▶️ Session starts"]:::blue --> C["ℹ️ Context for the agent"]:::purple
  T["🔧 Tool call"]:::blue --> Q{"Kit trusted?"}:::amber
  Q -- yes --> R["✅ Kit hook runs"]:::green
  Q -- no --> D["📄 Kit treated as data only"]:::red

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

The plugin's hooks do two jobs. A read-only bootstrap tells the session where it is. A handler runner runs whatever handlers the installed kits declare, and lets a kit run code only when the kit is trusted. In a governed repository, a trusted kit's pre-tool handler can block a tool call, and a gate that cannot run blocks every call.

This page describes Claude Code, where the hooks are defined in `plugins/ia/hooks/hooks.json`. Google Antigravity and Gemini CLI run the same bootstrap and handlers through adapters (`scripts/agy-hook.mjs`, `scripts/gemini-hook.mjs`). Codex and GitHub Copilot run no hooks ([Install and host support](install.md#what-each-host-loads)). [docs/hosts.md](../hosts.md#kit-trust-and-process-hygiene) has the full detail on trust and process hygiene.

## What runs when

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
sequenceDiagram
  participant Host as Claude Code
  participant Boot as bootstrap.mjs
  participant H as handlers.mjs
  participant Kits as Installed kits' handlers

  Note over Host: session starts (startup, resume or compact)
  Host->>Boot: SessionStart (15 s)
  Boot-->>Host: account offer, governance notice,<br/>workspace context, pin after a compaction
  Host->>H: session (60 s)
  H->>Kits: session handlers
  H-->>Host: trust notes + kit context

  Note over Host: the person sends a prompt
  Host->>H: prompt (30 s)
  H->>Kits: prompt handlers

  Note over Host: before Write, Edit, MultiEdit, NotebookEdit, Bash, PowerShell
  Host->>H: pre (30 s)
  H->>Kits: tool pre handlers
  H-->>Host: allow, or deny in a governed repository

  Note over Host: after those tools, and after AskUserQuestion
  Host->>H: post (60 s)
  H->>Kits: onwrite.json checks + tool post handlers

  Note over Host: the turn ends
  Host->>H: stop (30 s)
  H->>Kits: stop handlers
```

<sub>📎 Source: `plugins/ia/hooks/hooks.json` (events, matchers and timeouts). When no installed kit declares a handler for the event, `handlers.mjs` exits at once and prints nothing. Any error in either script exits 0 silently, so the hooks never fail a session.</sub>

</details>

## The session bootstrap

`scripts/bootstrap.mjs` never blocks, changes nothing in the repository and reads no credentials. Its one network request is [the update notice](#the-update-notice). Every IA CLI call it makes is bounded so the whole hook ends within 10 seconds.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  In["SessionStart: cwd, source"] --> WS{"IA workspace at or above cwd?"}
  In --> Offer{"source is startup,<br/>offer not turned off,<br/>no account found?"}
  Offer -- yes --> O["one-line account offer"]
  In --> Gov{"source is startup and<br/>.ia/governance.json exists?"}
  Gov -- yes --> G{"governance gate state"}
  G -- "a trusted gate is altered" --> G1["notice: every edit and shell<br/>command is refused until mended"]
  G -- "declared but untrusted" --> G2["notice: nothing enforces the rules,<br/>reinstall the release"]
  G -- "no kit declares one" --> G3["notice: add the ia-governance kit"]
  G -- "a trusted gate is installed" --> G4["no notice"]
  WS -- no --> Quiet["only the notices, if any"]
  WS -- yes --> Ctx["context, at most 2,500 characters:<br/>workspace identity and revision,<br/>installed kits, bound keys by kit,<br/>bound kits the lock does not install,<br/>how to resolve"]
  Ctx --> C{"source is compact?"}
  C -- yes --> Pin["add the current task pin's summary"]
```

<sub>📎 Sources: `plugins/ia/scripts/bootstrap.mjs` (`payload`, `context`, `LIMIT`) and `scripts/lib/account.mjs` (`accountOffer`, `governanceNotice`).</sub>

</details>

The account offer is turned off by `"accountOffer": false` in `~/.ia/config.json`, by `IA_NO_ACCOUNT_OFFER=1`, or whenever `CI` is set. It also stays quiet when it finds an account already configured: `INVENTARCH_DESIGN_BINDING` in the environment, or an `inventarch` server the person added by hand in Claude Code's or Codex's own configuration or the repository's `.mcp.json`. The plugin's own bundled connector does not count, because a sign-in to it lives with the host's credentials, which this code never opens. So after signing in through the bundled connector, the offer still shows once per session; ignore it or turn it off.

## The update notice

At session start (`startup` only), the bootstrap tells you, in one line each, when:

- a newer `ia` plugin is published than the one the session runs, with your host's own update command;
- the repository's lock installs older kits than the plugin carries: preview with `kit.mjs upgrade`, then add `--apply`.

To know the published version it reads `https://raw.githubusercontent.com/inventarch/marketplace/stable/releases/latest.json`, at most once in 24 hours, with no headers or parameters of its own, no redirect, a 1.5 second limit and a 16 KiB cap, in a child process that is stopped after 2 seconds. The answer is cached in the IA home (`update-check.json`). Only a version number is taken from it, the line goes to you and not to the agent, and every failure is silent. Nothing is updated automatically (decision `public-update-notice`).

Turn it off with `{ "updates": "off" }` in `~/.ia/config.json`, or `IA_NO_UPDATE_CHECK=1`; it is off whenever `CI` is set. It runs in Claude Code, Google Antigravity and Gemini CLI. Codex runs no plugin hooks, so it gets no notice.

## Kit handlers

A kit declares handlers in `handlers.json` beside its records. Each entry has a `run` script, a `context` text, or both.

```json
{ "format": 1,
  "session": [ { "context": "Read docs/style.md before editing prose." } ],
  "tool": [ { "run": "scripts/handlers/pre-tool.mjs", "phase": "pre", "match": "Write|Edit|Bash" } ] }
```

| Kind | Fires on | Default timeout | Extra keys |
| --- | --- | --- | --- |
| `session` | SessionStart | 20 s | `events`: any of `startup`, `resume`, `compact`, `clear` |
| `prompt` | UserPromptSubmit | 10 s | |
| `tool` | PreToolUse or PostToolUse | 20 s | `phase`: `pre` or `post`; `match`: a tool-name pattern |
| `stop` | Stop | 20 s | |

Rules the core enforces (`scripts/lib/handlers.mjs` `kitHandlers`):

- `context` is data. The core delivers it as `additionalContext` and starts no process. At most 2,000 characters of context per kit.
- `run` is code. It must be a `.mjs` file inside the kit, and one of the kit's declared assets so the release digest covers it. It runs only for a trusted kit.
- A timeout is 1 to 25 seconds.
- `${PLUGIN}/scripts/method-advise.mjs` is the one script of the core a kit may name as `run`, and only on `session` and tool `post` handlers. It runs only inside an IA workspace. The `ia-method` kit uses it ([Method reports](method-reports.md)).
- A kit's `onwrite.json` runs as tool post handlers: an entry matches a written file by extension (and an optional marker file nearby), runs its argv with no shell, and returns at most 8,000 characters in all (`scripts/on-write.mjs`).

### What one handler call does

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  E["handlers.mjs event"] --> Any{"any installed kit declares<br/>a handler for this event?"}
  Any -- no --> Silent["exit 0, print nothing"]
  Any -- yes --> Pre{"event is pre and the repository<br/>is governed?"}
  Pre -- yes --> Alt{"a trusted publisher's kit has a<br/>pre handler that may not run?"}
  Alt -- yes --> DenyAll["deny the call: altered gate,<br/>name the kit and the fix"]
  Alt -- no --> Run
  Pre -- no --> Run["for each selected handler"]
  Run --> Ctx["context text: add it"]
  Run --> Code{"run script: kit trusted<br/>and script declared?"}
  Code -- no --> Skip["skip it (named once at session start)"]
  Code -- yes --> Child["node script, hook JSON on stdin,<br/>allowlisted environment, deadline,<br/>output capped"]
  Child --> Ans{"pre handler answered block?"}
  Ans -- "yes, governed" --> Deny["deny the call"]
  Ans -- "yes, not governed" --> Note["report the request, do not apply it"]
  Ans -- no --> Merge["merge additionalContext"]
  Child -- "crashed, timed out or<br/>over the cap, in a governed pre" --> Deny
```

<sub>📎 Sources: `plugins/ia/scripts/handlers.mjs` (`answer`) and `scripts/lib/handlers.mjs` (`runHandlers`, `alteredGateBlock`). Handlers after a block do not run.</sub>

</details>

## Kit trust

The same rule decides whether a kit may run a handler script, an on-write command or a check (decision `public-kit-trust`):

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  K["kit"] --> Id{"id has a publisher namespace?<br/>(publisher/name-kit)"}
  Id -- no --> U["untrusted"]
  Id -- yes --> L{"publisher on<br/>config/trusted-publishers.json?<br/>(ships as inventarch only)"}
  L -- no --> U
  L -- yes --> Desc{".ia/release.json id and publisher<br/>agree with the kit id?"}
  Desc -- no --> A["untrusted, but claims a trusted publisher<br/>(an altered kit)"]
  Desc -- yes --> Rel{"latest release recorded<br/>with a sources digest, and<br/>.ia/release.json names that version?"}
  Rel -- no --> A
  Rel -- yes --> Dig{"sources digest of .ia/, declared assets<br/>and sidecars equals the recorded one?"}
  Dig -- no --> A
  Dig -- yes --> T["trusted: may run code"]
```

<sub>📎 Source: `plugins/ia/scripts/lib/trust.mjs` (`kitTrust`, `publisherOf`). `node scripts/kit.mjs check` shows `runsCode` for every kit, or why not.</sub>

</details>

What an untrusted kit still gets: its records and sidecars are read, and its handlers' `context` text is delivered. Its scripts and commands are skipped, its checks are refused with `IA-CORE-KIT-UNTRUSTED`, and the session start names it once with the reason.

Nothing extends the trusted list at run time. No setting, environment variable or file in the IA home adds a publisher, because an agent with a shell could write any of those and approve itself. A publisher joins the list only in a plugin release.

What trust does not do: the publisher is a claim the kit makes, not a signature. Anyone who can write into `<IA home>/kits` can install a kit that names itself `inventarch/...`. Trust keeps other publishers' kits from running code and catches a recorded release whose files changed afterwards; it does not stop a deliberate impersonation. The sources digest also covers a kit's declared entry scripts, not every module they import. Signed releases are the planned fix.

## Governed repositories

A repository with `.ia/governance.json` has opted in to blocking. Only there does a pre handler's block apply, and only there does a failing gate refuse calls.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
stateDiagram-v2
  [*] --> Ungoverned: no .ia/governance.json
  Ungoverned: blocks are reported, never applied
  [*] --> Governed: .ia/governance.json present
  state Governed {
    [*] --> NoGate: no installed kit declares a pre handler
    NoGate: session start says so, nothing enforces the rules
    [*] --> Gate: a trusted kit's pre handler runs
    Gate: allow or deny each call
    Gate --> FailClosed: handler crashes, times out,<br/>or answers past the cap
    [*] --> Altered: a trusted publisher's gate may not run
    Altered: every pre-tool call is denied
    FailClosed: that call is denied
  }
```

<sub>📎 Sources: `scripts/lib/handlers.mjs` (`runHandlers`, `alteredGates`) and `scripts/lib/account.mjs` (`governanceNotice`). Governance handlers come from a kit, the `ia-governance` kit, available with an InventArch account (`ia kit add`). A kit from a publisher that is not on the trusted list never blocks, so installing one never stops anyone's work.</sub>

</details>

## Process hygiene

Every child process the three runners start gets an allowlisted environment instead of the whole one. Names that look like credentials (`TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `API_KEY`, `PRIVATE_KEY`) never pass, and neither do `NODE_OPTIONS` and `NODE_PATH`. Its process tree is killed on its deadline. A handler or on-write command keeps at most 256 KiB of stdout and 256 KiB of stderr; a check keeps more, as evidence. This is hygiene, not a sandbox: a trusted kit's code runs as you. Source: `plugins/ia/scripts/lib/hygiene.mjs`; the full allowlist is in [docs/hosts.md](../hosts.md#kit-trust-and-process-hygiene).
