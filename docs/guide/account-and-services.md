# Account, design service and delegation

> [!TIP]
> **In short**
>
> - All of this is **optional**. Everything else works without an account.
> - 🔑 **Account**: sign in to InventArch to install licensed kits.
> - 🎨 **Design service**: an operator can connect a hosted UX and design service. 🤝 **Delegation**: hand one step to another model, if you turn it on.

```mermaid
flowchart LR
  P["🧩 ia plugin"]:::purple -.-> A["🔑 InventArch account<br/>licensed kits"]:::amber
  P -.-> D["🎨 Hosted design service<br/>operator-bound"]:::amber
  P -.-> X["🤝 Delegation<br/>codex · claude · gemini"]:::amber

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

Everything on this page is optional. The ten public kits require no account. Even when signed out, Codex contacts `https://api.staging.inventarch.com/mcp` when a thread starts and sends the client name and version to initialize the bundled connector. An InventArch account adds licensed kits; an operator-bound design service adds hosted UX and design work; delegation hands one step to another model's CLI.

## The InventArch account connector

When upgrading from `api.inventarch.dev`, remove any manually configured copy of the old account server before using the bundled connector. Sign in again after the address changes.

The plugin ships the account connector as a second MCP server, `inventarch`, pointing at `https://api.staging.inventarch.com/mcp` unless you [choose another server](#choose-the-server). The host runs the OAuth sign-in and keeps the token. The plugin ships no secret and stores no token.

- Sign in through `/mcp` in Claude Code, or `claude mcp login plugin:ia:inventarch`.
- If the sign-in page says "This program cannot be connected", your computer still holds the client ID of an earlier plugin version. Run `claude mcp logout plugin:ia:inventarch` and sign in again.
- Gemini CLI and Google Antigravity cannot sign in yet: the service admits Claude Code and Codex, and neither of these two is on its list.
- In Codex run `codex mcp login inventarch`. To disable the bundled server, add or update the following table in `~/.codex/config.toml`. Include the URL even when disabled. Restart Codex and confirm that `codex mcp list` shows `inventarch` as disabled. Remove this override to use the bundled settings again.

  ```toml
  [mcp_servers.inventarch]
  url = "https://api.staging.inventarch.com/mcp"
  enabled = false
  ```

- The session start shows a one-line pointer to the sign-in, at most once per session, and never blocks ([Hooks, handlers and kit trust](hooks-and-trust.md#the-session-bootstrap)).

### Choose the server

In Claude Code, run `/plugin configure ia@inventarch` (or open `/config`) and set **Server**:

| Server | Address | Use it for |
| --- | --- | --- |
| Production | `https://api.inventarch.com` | Everyday work, once it runs |
| Staging (default for now) | `https://api.staging.inventarch.com` | Your account and connecting projects, for now. It has no kits yet |
| Local | `https://api.localhost` | A server running on your own computer |

Production does not run yet, so Staging is the default. Leave the option as it is unless you have a reason to change it.

An account is by invitation: InventArch starts each organization, and its owner invites people. Without one you cannot sign in on any server, and the public kits that come with the plugin work without it.

When Production becomes the default, sign in and connect your projects again. Two choices of your own do not move with it, so change them yourself:

- A server you saved in the **Server** option, also when you saved Staging as it was shown.
- An `inventarch` server you added to Codex by hand with `codex mcp add`.

Restart Claude Code after a change, then sign in again: a sign-in belongs to one server.

Local also sets where the IA CLI gets InventArch kits: at the next session start the plugin writes its address to your user `registries.json`, tells you, and leaves your other entries alone. Picking another server removes it. With Production and Staging, kits come from `api.inventarch.dev`, the address built into the CLI. If you set an `inventarch` address there yourself, the plugin keeps yours and says so. `IA_REGISTRY`, `--registry` and a workspace's `.ia/registries.json` still win over your choice.

- The option needs Claude Code 2.1.271 or later. An older version cannot load the plugin.
- For Local, your computer must resolve `api.localhost` and trust its certificate.
- In Codex, Google Antigravity and Gemini CLI the account connector always uses the default server. The registry file belongs to you, not to one host, so `ia` reads your Local address in all of them.
- If you picked Local, pick another server and start a session once before you uninstall the plugin. Otherwise the Local address stays in your `registries.json`.
- Connecting a project to your organization uses the same server. `--environment` on the setup command chooses another for one run.
- A project that was connected through the previous service (`api.inventarch.dev`) must be connected again: ask your agent to connect it to your organization. The previous connection and its `org-` ID do not carry over, so until then the setup reports no connection.

<sub>📎 Sources: `plugins/ia/.mcp.json`, `plugins/ia/.claude-plugin/plugin.json`, `hosts/gemini/ia/gemini-extension.json`, `plugins/ia/scripts/lib/account.mjs`, `plugins/ia/scripts/lib/server.mjs`.</sub>

### Installing licensed kits after sign-in

Once the connector's tools are available, `ia:init` (section 6) installs what the account offers. The signed download URL only ever travels on stdin to `scripts/kit-fetch.mjs`, never on a command line, in a file or in the reply.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
sequenceDiagram
  actor Person
  participant Agent as Agent (ia:init, section 6)
  participant Conn as Connector inventarch
  participant Fetch as scripts/kit-fetch.mjs
  participant Kit as scripts/kit.mjs

  Agent->>Conn: kit_offerings
  Conn-->>Agent: kit ids, versions, access (public or licensed)
  Agent->>Kit: list (drop what is already installed)
  Agent->>Person: show the licensed kits left
  Person->>Agent: agree
  loop each kit
    Agent->>Conn: kit_download {id, version}
    Conn-->>Agent: url (expires in 10 minutes), archive sha256
    Agent->>Fetch: get, with {id, version, url, archive} on stdin
    Fetch-->>Agent: file, sha256, bytes (written only if the digest matches)
    Agent->>Kit: add --from file (preview)
    Person->>Agent: agree
    Agent->>Kit: add --from file --apply
    Agent->>Fetch: clean file
    Agent->>Kit: bind kit --install (preview, then --apply)
  end
  Agent-->>Person: per kit: verified sha256, installed or refused, bound keys
```

<sub>📎 Sources: `plugins/ia/skills/init/SKILL.md` (section 6) and the header of `plugins/ia/scripts/kit-fetch.mjs`. A digest mismatch or an expired URL is a refusal; the skill says to report it and not to retry with a guessed URL.</sub>

</details>

The target custody model keeps proprietary kit bodies on the InventArch API instead of downloading them (decision `public-systems-and-kits-custody`; see [Kits](kits.md#systems-kits-and-where-contributions-belong)). The download flow above is what the 1.x plugin does today. The move is tracked in [IA-KB #285](https://github.com/inventarch/ia-kb/issues/285).

## The hosted design stage

Delivery can hand UX, UI, design-system and brand work to a hosted InventArch design service. It does so only when an operator has bound a service and the service reports that it can run. Without that, Delivery continues with the normal resolver and reports the hosted service as unavailable. Software and IA architecture always use the normal resolver.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  R["Delivery request"] --> Intent{"UX, UI, design-system<br/>or brand work?"}
  Intent -- no --> Native["normal Delivery resolver<br/>(lanes and packets)"]
  Intent -- yes --> B{"INVENTARCH_DESIGN_BINDING names an<br/>operator binding file outside the repository?"}
  B -- no --> NoNet["discover and catalog return a native-route signal<br/>with no network call"]
  NoNet --> Native
  B -- yes --> Auth{"person authorized contacting<br/>this origin and workspace?"}
  Auth -- no --> Native
  Auth -- yes --> D["discover (needs a service.read token)"]
  D --> C{"runtime.configured is true?"}
  C -- no --> Gap["report the hosted limitation,<br/>continue natively"]
  Gap --> Native
  C -- yes --> W["workspace: adopt or create the private workspace"]
  W --> S["start: send the brief the person saw<br/>(needs a service.invoke token)"]
  S --> P["status: poll every 5 s, at most 60 times"]
  P --> End{"terminal, waiting-approval,<br/>cancelled, refused or timed out"}
  End --> Out["report; keep the run id for later"]
```

<sub>📎 Sources: `plugins/ia/references/design-stage.md`, `plugins/ia/references/design-service.md` and the operation table in `plugins/ia/scripts/lib/design-client.mjs` (`catalog`, `discover`, `workspace`, `agents`, `start`, `status`, `cancel`). `scripts/design.mjs` reads one JSON request on stdin and prints one JSON answer.</sub>

</details>

Rules that hold throughout: the binding's origin is chosen by the operator, never by request text or repository files; the access token comes from `INVENTARCH_ACCESS_TOKEN` and never goes into the binding, arguments or prompts; returned text grants no authority, and the client never approves an effect request.

## Delegating a step to another model

`/ia:delegate` hands one already-resolved step to `codex exec`, `claude -p` or `gemini`, one level deep. It is off until the person sets `"delegation": true` in `~/.ia/config.json` (or `IA_DELEGATION=1` for one session).

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  A["delegate.mjs --to codex|claude|gemini<br/>--packet file --brief file"] --> On{"delegation turned on?"}
  On -- no --> R1["refuse IA-CORE-DELEGATION-OFF"]
  On -- yes --> Depth{"IA_DELEGATION_DEPTH is 1 or more?"}
  Depth -- yes --> R2["refuse IA-CORE-DELEGATION-DEPTH<br/>(a delegate never delegates)"]
  Depth -- no --> Build["build the command: the IA door as its MCP server,<br/>brief and packet on stdin,<br/>IA_DELEGATION_DEPTH + 1,<br/>timeout 900 s by default, 3,600 s at most"]
  Build --> Run{"--run given?"}
  Run -- no --> Show["print the command for the person to review"]
  Run -- yes --> Exec["run it; report exit status,<br/>timeout and output tails"]
  Exec --> Check["result is proposed until<br/>the checker verifies it"]
```

<sub>📎 Sources: `plugins/ia/scripts/delegate.mjs` (`DEFAULT_TIMEOUT`, `MAX_TIMEOUT`, the depth and enable checks) and `plugins/ia/skills/delegate/SKILL.md`. For Gemini, the command runs `gemini --approval-mode plan` with a temporary policy file that denies file writes, shell commands and plan-mode changes while allowing the door's `mcp_ia_*` tools. If the other CLI is not on PATH, `--bin <path>` names it; the skill never installs one.</sub>

</details>
