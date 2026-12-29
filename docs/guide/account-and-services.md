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

Everything on this page is optional. The nine public kits require no account. Even when signed out, Codex contacts `https://api.inventarch.com/mcp` when a thread starts and sends the client name and version to initialize the bundled connector. An InventArch account adds licensed kits; an operator-bound design service adds hosted UX and design work; delegation hands one step to another model's CLI.

## The InventArch account connector

When upgrading from `api.inventarch.dev`, remove any manually configured copy of the old account server before using the bundled connector. Sign in again after the address changes. Workstation registration and its organization check still use the previous service.

The plugin ships the account connector as a second MCP server, `inventarch`, pointing at `https://api.inventarch.com/mcp`, with a public OAuth client already filled in (`claude-code` in Claude Code, `gemini-cli` in Gemini CLI). The host runs the OAuth sign-in and keeps the token. The plugin ships no secret and stores no token.

- Sign in through `/mcp` in Claude Code, or `claude mcp login inventarch`.
- In Codex run `codex mcp login inventarch`. To disable the bundled server, add or update the following table in `~/.codex/config.toml`. Include the URL even when disabled. Restart Codex and confirm that `codex mcp list` shows `inventarch` as disabled. Remove this override to use the bundled settings again.

  ```toml
  [mcp_servers.inventarch]
  url = "https://api.inventarch.com/mcp"
  enabled = false
  ```

- The session start shows a one-line pointer to the sign-in, at most once per session, and never blocks ([Hooks, handlers and kit trust](hooks-and-trust.md#the-session-bootstrap)).

<sub>📎 Sources: `plugins/ia/.mcp.json`, `hosts/gemini/ia/gemini-extension.json`, `plugins/ia/scripts/lib/account.mjs`.</sub>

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
