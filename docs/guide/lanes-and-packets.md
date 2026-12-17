# Lanes, the door and the packet

> [!TIP]
> **In short**
>
> - There are three lanes: 🗂️ **Work**, 📚 **Knowledge** and 🚀 **Delivery**.
> - Each request becomes a **key** such as `work.task`. Your repository says which kit answers each key.
> - The answer is a **packet**: the steps to follow, the rules that apply, and the checks to run.

```mermaid
flowchart LR
  Q["🙋 'plan the next task'"]:::blue --> K["🔑 key<br/>work.task"]:::purple
  K --> B["📄 .ia/bindings.json<br/>says: use ia-method"]:::amber
  B --> P["📋 packet<br/>steps · rules · checks"]:::green

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

The `ia` plugin carries no method. It carries three lanes that turn a request into a key, and a way to fetch the method a repository binds for that key as one JSON packet. The agent then follows only the packet. This page explains that path.

## The three lanes

| Lane | Skill | For | Default kit |
| --- | --- | --- | --- |
| Work | `ia:work` | Coordinating a task: start, plan, decide, order dependencies, delegate, report progress, close | `inventarch/ia-method-kit` |
| Knowledge | `ia:knowledge` | Durable information: find, explain, place, maintain and reconcile documents and records, read the workspace packet | `inventarch/ia-kb-kit` |
| Delivery | `ia:delivery` | What a workspace delivers: understand, design, change, diagnose, review and ship code, IA records, host plugins and catalogues | `inventarch/ia-authoring-kit` |

These three are the only skills a host may call on its own. `ia:init`, `ia:doctor` and `ia:delegate` set `disable-model-invocation: true`, so only a person starts them (`tools/validate.py` `ENTRY_SKILLS`). Delivery replaced an earlier `development` lane; the code refuses `development` keys with the name to use instead (`scripts/lib/binding.mjs` `RENAMED`).

## From a request to a packet

Each lane skill tells the agent to make three calls to the IA door, the MCP server `ia` that the plugin ships:

```mermaid
sequenceDiagram
  actor Person
  participant Agent as Agent (lane skill)
  participant Door as IA door (MCP server ia)
  participant Kits as Kits (bundled and IA home)
  participant Repo as Repository (.ia/)

  Person->>Agent: "plan the next task"
  Agent->>Door: ia_session (once per session)
  Door-->>Agent: workspace, installed kits, lanes, current task pin
  Agent->>Door: ia_catalogue {lane: "work"}
  Door-->>Agent: the lane's keys, each bound or installed
  Agent->>Agent: choose the key matching the person's words (work.task)
  Agent->>Door: ia_method {key: "work.task", task, subject}
  Door->>Repo: read bindings, lock and position
  Door->>Kits: read the bound capability's records
  Door-->>Agent: the packet, with the method pinned to the task
  Agent->>Agent: follow only the packet's instructions
  Agent-->>Person: result, with its evidence state
```

<sub>📎 Source: the "Resolve before acting" section of `plugins/ia/skills/work/SKILL.md`, `knowledge/SKILL.md` and `delivery/SKILL.md`. The door is the separate package `@inventarch/mcp-door`; this repository holds its launcher, not its code. The door takes structured input only, and the skills say to pass the person's words only as `subject`.</sub>

If the session loses the packet (a compaction, or a new session on the same task), the agent calls `ia_method` again with the same key and task, and the pin returns the same method.

## The plugin's own resolver

The plugin also ships `scripts/resolve.mjs`, its own resolver over the IA CLI. The `ia:init` protocol documents it, `/ia:delegate` accepts the packet it prints, and `scripts/punt.mjs` resolves through it. It shows step by step how a key becomes a packet:

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  A["resolve.mjs --entry --activity"] --> B{"Inside an IA workspace?<br/>(the nearest folder at or above it<br/>that holds .ia/src or whose .ia is a link)"}
  B -- no --> B1{"--kit and --capability given?"}
  B1 -- no --> E1["refuse IA-CORE-NO-WORKSPACE"]
  B1 -- yes --> B2{"Kit lists the capability as unbound,<br/>or lists no unbound set?"}
  B2 -- no --> E2["refuse IA-CORE-UNBOUND-UNDECLARED"]
  B2 -- yes --> K
  B -- yes --> B3{"--kit given?"}
  B3 -- yes --> E3["refuse IA-CORE-UNBOUND-IN-WORKSPACE"]
  B3 -- no --> C["Select the binding<br/>(.ia/bindings.json, see below)"]
  C --> D{"Lock installs the bound kit?<br/>(.ia/distributions.lock.json)"}
  D -- "hosted pin" --> E4["refuse IA-CORE-KIT-HOSTED"]
  D -- no --> E5["refuse IA-CORE-KIT-NOT-INSTALLED"]
  D -- yes --> P["Read the task pin, if --project and --task"]
  P --> P1{"Key already pinned to<br/>another kit or capability?"}
  P1 -- "yes, no --rebind" --> E6["refuse IA-CORE-REBIND-REQUIRED"]
  P1 -- "no, or --rebind" --> K["Find the kit and restore a read-only copy<br/>in a per-user temp folder"]
  K --> L["ia position --shape --phase<br/>(scope key from the activity)"]
  L --> M["ia inspect the capability:<br/>playbooks, checks, effects, agent-profile, mandate"]
  M --> N["Instructions: the playbook cells<br/>(every cell for a whole procedure)"]
  N --> O["References: rules, seat mandates,<br/>role mandate, as-needed records"]
  O --> Q["Assemble the packet and its digest"]
  Q --> R["Write a new pin revision when it changed"]
  R --> S["print the packet, exit 0"]
```

<sub>📎 Source: `plugins/ia/scripts/resolve.mjs` (`main`, steps 1 to 7). Every script prints one JSON value and exits 0 when done, 1 on a refusal (`{ "error": { "code", "message", "candidates"? } }`) and 2 on bad usage.</sub>

</details>

### How a key picks its binding

`.ia/bindings.json` maps keys to a kit and a capability. An exact key wins over the lane's wildcard, which wins over the lane's default:

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  K["key = lane.activity<br/>(for example delivery.review)"] --> X{"bindings has delivery.review?"}
  X -- yes --> C["candidates from the exact key"]
  X -- no --> W{"bindings has delivery.*?"}
  W -- yes --> C2["candidates from the wildcard"]
  W -- no --> D{"defaults.delivery set?"}
  D -- yes --> C3["the default"]
  D -- no --> N["refuse IA-CORE-NO-METHOD,<br/>naming carried kits that recommend the key"]
  C --> One{"one candidate?"}
  C2 --> One
  C3 --> Done["use it"]
  One -- yes --> Done
  One -- no --> Prec{"precedence ranks one kit first?"}
  Prec -- yes --> Done
  Prec -- no --> Conf["refuse IA-CORE-CONFLICT,<br/>listing the candidates"]
```

<sub>📎 Source: `plugins/ia/scripts/lib/binding.mjs` (`selectBinding`) and `resolve.mjs` (`bound`). The skills tell the agent to ask the person when there is a conflict, never to pick. `bind.mjs precedence <kit...>` records the person's answer.</sub>

</details>

A sidecar looks like this:

```json
{ "format": 1,
  "bindings": { "delivery.probe": { "kit": "inventarch/ia-authoring-kit", "capability": "authoring-probing-the-ia-toolchain" },
                "work.*": [ { "kit": "a", "capability": "x" }, { "kit": "b", "capability": "y" } ] },
  "precedence": ["inventarch/ia-authoring-kit", "inventarch/ia-method-kit"],
  "defaults": { "knowledge": { "kit": "inventarch/ia-kb-kit", "capability": "kb-knowledge" } } }
```

### How the bindings file is read and written

The plugin's scripts read `.ia/bindings.json` only as a file of the workspace, by the IA runtime's rules: a regular file with one name, reached through no link or junction (`.ia` included), of at most 4 MiB and exact UTF-8. Anything else is refused with `IA-CORE-BINDINGS-UNSAFE` (or `IA-CORE-BINDINGS-MALFORMED` for bytes or JSON of another shape) and binds nothing. An open that finds nothing there means no file, as it does to the runtime, unless a link or anything but a regular file with one name is at the name by then; the reader also looks at `.ia` again first, and refuses one that is no longer the folder it looked at. The reader opens the file before it trusts its bytes, looks at `.ia` again right after the open, before it reads a byte, and at the file, `.ia` and the root again after the read, so a file put in its place, or opened through a `.ia` that led elsewhere, is refused. Node has no `openat`, so the reader's checks go by name: someone who can replace `.ia` while a command runs could still swap it away and back between two of them. Every check, the reader's, the writer's and the workspace copy's, compares files by device and inode, and refuses with `IA-CORE-BINDINGS-UNSAFE` a volume that reports inode 0 or all ones, which gives files no identity to compare. That refusal is a restriction of the plugin's own: the IA runtime's reader compares the values the volume reports, so a file whose stats all report the same 0 or all ones passes there.

Every command that writes the file reads it first, so a file the reader refuses (a link there included) is refused by the command too: replace it with a regular file by hand. A command writes the file in place, as an ordinary save does, through a descriptor checked to be the file it read: never through a link, keeping the file's owner, access and permissions, refusing one the process may not write, and never writing more than 4 MiB (a result over that is refused with what to remove). It refuses `IA-CORE-BINDINGS-CHANGED` when the file changed, appeared or went away since the command read it, looking once more through the opened file before it truncates it, so an edit saved before then is not lost: run the command again. The write takes no lock, so an edit saved between that last look and the write can still be lost. It opens or creates the file by its name inside the `.ia` it checked, which becomes its working folder once it is checked by identity to be the `.ia` looked at, still at its name, with the workspace root as its parent. On Linux and macOS the process holds its working folder by identity, so the file is created in the folder it entered, wherever that folder is by then: a link put at `.ia` after the checks cannot redirect it. On Windows, Node opens that name through the working folder's path, so a change of where that path leads after the checks is a limit that remains there: the file can be created where the path then leads before the next check refuses the write. Like the reader, it looks at `.ia` again right after its open, before it writes a byte. A file it creates is created empty, and when it then refuses, nothing is written and the empty file is left where it was created, since removing it by name could remove another file. As before, a write that fails part way can leave the file partly written, and one refused by the checks made once its bytes are out may already hold the new bindings, as the refusal says.

The plugin's own workspace copy for a check reads the file with the same reader before it copies anything, and writes the bytes it admitted, with the file's mode bits, in its place. It refuses the copy when, as it copies `.ia`, it finds the file changed, added or removed since it was read, or another file whose name differs from it only in case; a change made once it has passed the file leaves the bytes it read in the copy. It also refuses an adopted source root inside `.ia` under any case of its name, as the runtime refuses one. The `ia-authoring` kit's probe and field-lint and the `ia-approval` kit's `check-seal.mjs` copy the workspace with those kits' own code, which follows with each kit's next release. The IA door the plugin runs reads the file with the IA runtime's own reader, which applies the runtime's rules from the IA release that carries them; moving its pin does not bring it the plugin's own restrictions, the refusal of inode 0 or all ones and the look at `.ia` after an open that finds nothing.

The scripts that find their workspace with `findWorkspace` (`bind.mjs`, `bootstrap.mjs`, `check.mjs`, `handlers.mjs`, `kit.mjs`, `method-advise.mjs`, `method-gate.mjs`, `resolve.mjs` and `workspace-setup.mjs`) take the nearest folder that holds `.ia/src` or whose `.ia` is a link, even one with nothing behind it, looking at the working folder and the folders above it, 64 at most. A folder like that is never passed by for an enclosing workspace: a command that reads the bindings refuses its link instead of writing the enclosing workspace's file.

<sub>📎 Source: `plugins/ia/scripts/lib/binding.mjs` (`readBindings`, `writeBindings`), `scratch.mjs` (`copyWorkspace`) and `workspace.mjs` (`findWorkspace`).</sub>

### How an activity picks its scope

The activity sets which shape and phase the position is read at. `--shape` and `--phase` override it. An activity not in the table takes the lane's default.

| Lane | Activities and their scope key | Default |
| --- | --- | --- |
| Work | `task`, `decision`: governance / plan · `dependencies`: sequence / plan · `delegation`: execution / act · `progress`: context / orient · `completion`: learning / learn | governance / plan |
| Delivery | `understand`, `diagnose`: context / orient · `design`: governance / plan · `change`: execution / act · `review`, `deliver`: learning / learn | execution / act |
| Knowledge | `find`, `explain`, `packet`: context / orient · `place`: governance / plan · `maintain`: execution / act · `reconcile`: learning / learn | context / orient |

<sub>📎 Source: `plugins/ia/scripts/lib/workspace.mjs` (`SCOPE_KEYS`). A kit can declare a capability "whole" in its `delivery.json`. Each lane's entry capability is one (`method-operate`, `kb-knowledge`, `authoring-deliver`), and its packet then carries every cell in the order orient, plan, act, learn (`PHASES`).</sub>

## Task pins

A pin keeps a task on the same method across runs and sessions. It is written only when the resolve names a task (`--project` and `--task`, or `IA_CORE_RUN_ROOT`), under `<IA home>/work-v1/<project>/<task>/binding.json`. Each change writes a new revision and keeps the old one as `binding.<n>.json`. The door takes only a task and names the project itself; its packet's `binding.pin.path` names the pin it used, and [Task binding](../../plugins/ia/README.md) says when passing that `<project>` to the resolver shares the door's pin.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
stateDiagram-v2
  [*] --> NoPin: task has no binding.json
  NoPin --> Rev1: first resolve of a key<br/>(pins kit version and capability)
  Rev1 --> Rev1: same key again<br/>(same method, no write)
  Rev1 --> Rev2: a new key of the same task<br/>(joins at the kit version already pinned)
  Rev2 --> Refused: repository now binds the key<br/>to another kit or capability
  Refused --> Rev3: resolve again with --rebind<br/>(moves that key and its kit version)
  Rev2 --> Rev2: newer kit available<br/>(packet says kitUpdateAvailable, pin stays)
  Refused: IA-CORE-REBIND-REQUIRED
```

<sub>📎 Source: `plugins/ia/scripts/lib/pin.mjs` (format 3) and step 3 of `resolve.mjs`. One task holds one version per kit. A pin belongs to one workspace directory: reading or replacing it from another one is refused (`IA-CORE-RUN-MISMATCH`), even when the two paths differ only by case.</sub>

</details>

## What a packet holds

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
classDiagram
  class Packet {
    contract: 1, or 3 on request, needed when a rule is conditional
    resolver
    binding: key, via, kit, capability, revision, pin
    closure: kit, version, archive, sources, records
    scope: entry, activity, subject, key, seat, workspace
    instructions: playbook cells, in order
    references: rules, mandates, as-needed records
    role: profile, brief
    requestedOperations
    effectiveOperations: host-determined, runner
    missing: entries with a kind
    evidence: required checks, states
    kitUpdateAvailable
    envelope: host, CLI version, kit root, latency
    digest
  }
```

<sub>📎 Source: `plugins/ia/scripts/lib/packet.mjs` (`assemblePacket`).</sub>

</details>

How the agent reads it, from the `ia:init` protocol:

- **`instructions`** are the method. The agent carries them out in order and does nothing a cell does not say.
- **`references`** with `when: always` are rules that hold throughout; `seat` and `role` are mandates; `as-needed` records are read with `scripts/ia.mjs read <identity>` when a step needs them.
- **`role.brief`** is the role to take. It grants no authority.
- **`requestedOperations`** are the effects the capability asks for. `effectiveOperations` is `host-determined`: the host's tools and the person decide what actually happens.
- **`missing`** lists what the packet lacks or the host cannot enforce. A `kind: "enforcement"` entry means checks must run only through `scripts/check.mjs`, because no host can restrict a shell to one command through a tools allowlist.
- **`digest`** is what the agent cites for the packet.

### Evidence states

A result moves through fixed states. The agent may move it up to `verified` only with the output of a check or command it ran. Only the person accepts.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
stateDiagram-v2
  direction LR
  [*] --> proposed
  proposed --> attempted
  attempted --> executed
  executed --> verified: a check ran through<br/>scripts/check.mjs and exited 0
  verified --> accepted: the person says so
```

<sub>📎 Source: `EVIDENCE_STATES` in `plugins/ia/scripts/lib/packet.mjs`. The rules for moving between states are in `plugins/ia/skills/init/SKILL.md`, section 3.</sub>

</details>

## Running a kit's checks

Checks run only through `scripts/check.mjs <check-name>`. It runs a `@check` that the bound or pinned kit declares, with the fixed argv from the kit's `checks.json`, and refuses anything else.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  A["check.mjs check-name"] --> B{"Which kit?"}
  B -->|"--kit given"| K["that kit"]
  B -->|"task pin known"| K2["the pinned kit"]
  B -->|"else"| K3["every kit .ia/bindings.json names,<br/>else installed kits this plugin carries"]
  K --> D
  K2 --> D
  K3 --> D{"First kit that declares the check"}
  D -- none --> R1["refuse IA-CORE-CHECK-UNKNOWN"]
  D --> T{"Kit trusted?"}
  T -- no --> R2["refuse IA-CORE-KIT-UNTRUSTED"]
  T -- yes --> Run["run the fixed argv, no shell,<br/>allowlisted environment, deadline"]
  Run --> X{"exit code"}
  X -- 0 --> V["exit 0: verified evidence"]
  X -- other --> F["exit 3: a finding, never a pass"]
```

<sub>📎 Source: the header of `plugins/ia/scripts/check.mjs`. Trust is explained in [Hooks, handlers and kit trust](hooks-and-trust.md#kit-trust).</sub>

</details>

## The agents

| Agent | Use | Tools besides Read, Grep and Glob |
| --- | --- | --- |
| `reader` | Read-only evidence from the repository, its records and the kit | Door tools only (`ia_session`, `ia_catalogue`, `ia_method`, `ia_position`, `ia_read`, `ia_vocabulary`) |
| `worker` | A bounded change within the packet's scope | Edit, Write, Bash and the same door tools |
| `checker` | Runs the kit's checks and reports them verbatim | Bash, which its brief limits to `scripts/check.mjs`, and three door tools |
| `upkeep` | Brings derived outputs a kit declares back in step with their sources, as a proposed patch in a scratch worktree | Edit, Write, Bash and four door tools; started only when `scripts/upkeep.mjs stale` reports something |

Each takes its role from the packet's `role.brief`. Sources: `plugins/ia/agents/*.md` (each file's `tools` allowlist is authoritative).

## Refusals you will see

| Code | Meaning | What to do |
| --- | --- | --- |
| `IA-CORE-NO-WORKSPACE` | No folder at or above it holds `.ia/src` or has a `.ia` that is a link | `ia init` is the person's choice; unbound capabilities still resolve with `--kit` and `--capability` |
| `IA-CORE-NO-METHOD` | No binding answers the key | `kit.mjs bind <kit> --install` (preview, then `--apply`) |
| `IA-CORE-KIT-NOT-INSTALLED` | The key is bound to a kit the lock does not install | Run the install command the refusal names |
| `IA-CORE-CONFLICT` | Several candidates, no precedence | Ask the person, then `bind.mjs precedence <kit...>` |
| `IA-CORE-REBIND-REQUIRED` | The task pinned this key to another method | Ask before resolving with `--rebind` |
| `IA-CORE-CLI-MISSING`, `IA-CORE-CLI-UNSUPPORTED` | No usable IA CLI, or one without the kit's language base | Pin `@inventarch/cli` 3.11.1 or set `IA_CLI_PATH` |

The full table is in `plugins/ia/skills/init/SKILL.md`, section 3.
