# IA Dispatch Base Guide (`ia-dispatch` `0.5.0`)

`inventarch/ia-dispatch-kit` is a pure-IA (`runsCode: false`, `Apache-2.0`) public base kit specifying portable milestone planning, bounded checkpoint dispatch, fan-out versus sequential pipeline selection, structured output gates, explicit budget ceilings, ephemeral workspace landing and independent read-only verification. It mints zero new IA words, bundles zero host adapters or executable scripts, and grants no host authority.

## Core Concepts (Mapped to the 44 Public IA Words)

- **Plan (`@plan`)**: revisioned objective, constraints, milestones, checkpoint DAG, acceptance policy, resource ceilings and scope.
- **Milestone (`@milestone`)**: a named group of checkpoints, complete only when its required checkpoints pass. Milestones never dispatch directly.
- **Checkpoint (`@task`)**: one bounded unit of dispatched work with prerequisites, skip admissibility (default `false`), measurable exit criteria, distinct worker and reviewer roles, bounded context slice, structured output contract, allowed paths and effect classes, budget ceiling and durable landing target.
- **Attempt & Run (`@run`)**: one concrete attempt pinning immutable plan revision, checkpoint id, attempt id, input digests, idempotency key, selected executor handle and lifecycle status.
- **Evidence & Verdict (`@observation`)**: attributed check outputs, structured output conformance result, artifact digests and independent reviewer verdict.

## Five Blocking Dispatch Laws

1. **Acyclic DAG & distinct roles (`@law dispatch-acyclic-and-distinct-roles`):** Refuse cyclic checkpoint prerequisites and refuse self-review or aliased self-review; `skipped` never satisfies a prerequisite unless that edge explicitly allows skip.
2. **Structured output & evidence gate (`@law dispatch-structured-output-and-evidence-gate`):** Every step declares a structured output contract or schema and concrete criteria; worker assertion alone never passes a gate.
3. **Explicit budgets & scope (`@law dispatch-explicit-budgets-and-scope`):** Bind maximum attempts, token or call limits, concurrency cap, wall-clock timeout, allowed paths and effect classes, and resolve a real qualified executor before dispatching.
4. **Reconcile before retry & stale rejection (`@law dispatch-reconcile-before-retry-and-stale-rejection`):** Pin revision, checkpoint id, attempt id, input digests and idempotency key; reconcile uncertain effects before retrying; never treat cancel as rollback; archive stale-revision completions without advancing state.
5. **Land before ephemeral exit (`@law dispatch-land-before-ephemeral-exit`):** Workers in temporary branches, worktrees or sandboxes must commit, merge or capture verified outputs into the designated target before teardown. Keep work products in the target workspace and coordination journals strictly in the designated coordination store without inventing substitute local state directories.

## Fan-Out vs. Sequential Pipeline Selection

- **Fail-fast parallel fan-out:** Use when sibling checkpoints touch disjoint file scopes, produce independent artifacts and verify without build or lock contention; cancel remaining sibling launches when a shared upstream invariant breaks.
- **Sequential staged pipeline:** Use when checkpoints share mutable source files, package lockfiles, generated indexes, build outputs or ordered state transitions.

## Lifecycle & Failure Taxonomy

`pending` -> `ready` -> `dispatched` -> `working` -> `awaiting-review` -> `reviewing` -> `passed`.

Non-passing and recovery states stay distinct: `retry-pending`, `needs-input`, `failed`, `cancelled`, `cancellation-unknown`, `skipped`, `stale-revision`, `budget-exhausted`, `executor-unavailable`.

## Templates

- [`assets/plan-template.json`](plan-template.json) — blank portable checkpoint DAG plan structure.
- [`assets/envelope-template.json`](envelope-template.json) — blank immutable checkpoint attempt dispatch envelope.

## External Executor Boundary

Any runtime scheduler or executor adapter stays outside this public base kit and is configured and qualified separately by the host or workspace owner. Structural admission proves graph, role and budget declarations only — never background execution or host isolation.
