# Method reports

> [!TIP]
> **In short**
>
> - Two read-only reports about tasks. They never block anything.
> - 📐 **Ceiling**: is this task built on a decision or spec that is not settled yet?
> - ✅ **Exit evidence**: does a closed task have proof that it is done?

```mermaid
flowchart LR
  T["📝 Task"]:::blue --> C{"📐 Built on settled<br/>decisions and specs?"}:::amber
  C -- yes --> W["🚧 Do the work"]:::green
  C -- "directly on an unsettled one" --> B["🧪 Branch only<br/>no merge until ratified"]:::amber
  C -- "on another task that is" --> A["✋ Stop and ask<br/>for the ratification"]:::red
  W --> E{"✅ Closed with<br/>current proof?"}:::amber
  E -- yes --> D["🎉 Evidenced"]:::green
  E -- no --> M["⚠️ Add evidence"]:::red

  classDef blue fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
```

The `ia-method` kit asks two questions about a workspace's work records. Is a task built on a foundation that is not settled yet (the ceiling)? Does a closed task carry evidence that supports closing it (exit evidence)? The plugin answers both with read-only reports. Neither report blocks anything.

| Script | What it reports | Exit codes |
| --- | --- | --- |
| `scripts/ceiling.mjs` | Each task as clear, first layer, beyond the ceiling or unknown | With `--task`: 0 clear or first layer, 1 beyond the ceiling, 2 unknown, refused or bad usage |
| `scripts/exit-evidence.mjs` | Each closed task's evidence position | 0 whenever it produced a report, findings included; 2 unknown, refused or bad usage; never 1 |
| `scripts/method-advise.mjs` | Both reports, for the tasks in records just written or still uncommitted | Always 0; it answers as a hook |
| `scripts/method-gate.mjs` | Both reports over a whole workspace | 0 whenever it ran; 2 only for bad usage, including `--strict` |

Exit 0 never means "evidenced" or "checked". Read the position printed at the start of each line, and the line that says how many rules were evaluated.

## The ceiling

A foundation is provisional while a decision the task requires has no choice, or a spec the task cites is not accepted. The ceiling says how far work may go on top of that.

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  T["task"] --> R{"could every record it<br/>depends on be read?"}
  R -- no --> U["unknown<br/>(fails closed, exit 2)"]
  R -- yes --> Dir{"rests directly on a provisional foundation?<br/>(required decision with no choice,<br/>or cited spec not accepted)"}
  Dir -- no --> Req{"a task it requires rests on one?"}
  Req -- no --> C["clear"]
  Req -- yes --> B["beyond the ceiling<br/>(exit 1: stop, ask for the ratification)"]
  Dir -- yes --> Req2{"a task it requires rests on one?"}
  Req2 -- yes --> B
  Req2 -- no --> F["first layer<br/>(design, prototype and tests on a branch;<br/>no merge or release until ratified)"]
```

<sub>📎 Source: `plugins/ia/scripts/lib/ceiling.mjs` (the four positions and the provisional rules) and `plugins/ia/scripts/ceiling.mjs` (exit codes). What each layer allows comes from `plugins/ia/skills/work/SKILL.md`, section 2.</sub>

</details>

## Exit evidence

A closed task's evidence is the `@observation` records that name it as `evidence.subject`, or that its `work.exit-evidence` names. An observation is current when its `evidence.subject-revision` equals the task's own digest. The positions are checked in this order, and the first that applies wins:

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart TD
  T["task"] --> Closed{"work.status is closed?"}
  Closed -- no --> NC["NOT CLOSED"]
  Closed -- yes --> Ref{"a current refusal?"}
  Ref -- yes --> R["REFUSED<br/>(wins over a success and an exemption)"]
  Ref -- no --> Read{"task and every candidate readable?"}
  Read -- no --> U["UNKNOWN (NOT EVALUATED)"]
  Read -- yes --> Suc{"a current success?"}
  Suc -- yes --> E["EVIDENCED"]
  Suc -- no --> Ex{"a candidate whose basis is nothing-to-run?"}
  Ex -- yes --> X["EXEMPT<br/>(the author's declaration, not verified)"]
  Ex -- no --> Inc{"a current inconclusive?"}
  Inc -- yes --> I["INCONCLUSIVE"]
  Inc -- no --> St{"a success at another revision,<br/>or with no revision?"}
  St -- yes --> S["STALE"]
  St -- no --> N["NO EVIDENCE"]
```

<sub>📎 Source: the precedence list at the top of `plugins/ia/scripts/lib/exit-evidence.mjs` and its `LABEL` table.</sub>

</details>

Because a verdict covers only the task revision it was taken at, record evidence last: finish the task's fields, read its digest with `scripts/ia.mjs inspect <task>`, then author an `@observation` whose `evidence.subject-revision` is that digest. Any later edit to the task makes the success stale.

## The advisory hook

The `ia-method` kit ships no code of its own. Its `handlers.json` and `onwrite.json` name the core's `scripts/method-advise.mjs`, which the core allows a trusted kit to run on session and tool post handlers only ([Hooks, handlers and kit trust](hooks-and-trust.md#kit-handlers)).

<details>
<summary>🔍 Show the detailed diagram</summary>

```mermaid
flowchart LR
  W["Write, Edit or MultiEdit<br/>of a .ia file<br/>(onwrite.json)"] --> MA
  B["Bash or PowerShell call<br/>(handlers.json, tool post)"] --> MA
  S["session resumed or compacted<br/>(handlers.json, session)"] --> MA
  MA["scripts/method-advise.mjs"] --> Sc["tasks in scope:<br/>named in the written file, or in<br/>uncommitted .ia records under .ia/src"]
  Sc --> Rep["ceiling + exit evidence"]
  Rep --> Out["additionalContext:<br/>findings, how many tasks were evaluated,<br/>how many were not and why"]
```

<sub>📎 Sources: `kits/ia-method/handlers.json`, `kits/ia-method/onwrite.json` and the header of `plugins/ia/scripts/method-advise.mjs`. It never downloads a CLI (a hook must not wait on one), never blocks, and prints a task it could not evaluate as not evaluated, never as clear. It is not a complete check; `method-gate.mjs` is.</sub>

</details>

## The method gate

`scripts/method-gate.mjs` runs both reports over a workspace. It first asks the CLI whether it admits the workspace (`ia validate --json`); a refused workspace leaves both rules not evaluated instead of reporting every closed task as missing evidence. Pass `--plan` once per plan when the workspace has several. This repository runs it in CI as a report only (`.github/workflows/method-gate.yml`, decision `public-method-gate-ci`); it is not a required check.
