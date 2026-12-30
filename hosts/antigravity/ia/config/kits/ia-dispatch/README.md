# IA Dispatch Base Kit (`inventarch/ia-dispatch-kit`)

Public `Apache-2.0` pure-IA (`runsCode: false`) base kit for evidence-gated milestone planning, bounded checkpoint dispatch, fail-fast parallel fan-out versus sequential pipeline selection, structured step outputs, explicit budget ceilings, bounded context slicing, ephemeral workspace landing and independent read-only verification.

It declares `ia-dispatch` (`0.5.0`), its uniform steward (`@agent ia-dispatch-steward`) and stewardship mandate (`@mandate ia-dispatch-stewardship`), five blocking dispatch laws, advisory principles and conventions, three bounded role profiles (`dispatch-planner-profile`, `dispatch-coordinator-profile`, and strictly read-only `dispatch-verifier-profile`), three whole four-phase offline procedures, and contract coverage (`@contract ia-dispatch` with `@check ia-dispatch-coverage`). It mints zero new IA words and ships zero executable scripts or host adapters.

## Plain Offline Procedures (`bindings.json`, `delivery.json`)

All three capabilities are declared `whole` in `delivery.json` and listed in `bindings.json` `unbound` so they resolve both in bound IA workspaces and outside a workspace:

- `work.dispatch` -> `dispatch-plan` (`dispatch-planner-profile`, `effects [read, local-write]`): decompose an objective into milestones and an acyclic checkpoint DAG with distinct worker/reviewer roles, fan-out versus pipeline topology, structured output contracts, bounded context slices and explicit resource/wall-clock ceilings.
- `work.dispatch-run` -> `dispatch-execute` (`dispatch-coordinator-profile`, `effects [read, local-write]`): prepare immutable attempt envelopes, enforce ephemeral workspace land-before-exit discipline, reject stale-revision completions and reconcile uncertain effects before retrying.
- `work.dispatch-verify` -> `dispatch-verify` (`dispatch-verifier-profile`, `role reader`, `effects [read]`): strictly read-only independent verification of DAG acyclicity, role separation, structured output conformance, budget/scope compliance, ephemeral landing proof and attributed evidence.

## Blocking Laws

- `@law dispatch-acyclic-and-distinct-roles` — acyclic checkpoint DAG, distinct worker/reviewer identities (no self-review or aliased self-review), and `skipped != passed` by default.
- `@law dispatch-structured-output-and-evidence-gate` — every step requires a structured output contract and attributed independent verification evidence before advancing downstream work.
- `@law dispatch-explicit-budgets-and-scope` — explicit attempt, token/call, concurrency, wall-clock, path and effect ceilings plus real qualified executor resolution before dispatch.
- `@law dispatch-reconcile-before-retry-and-stale-rejection` — immutable revision/attempt/idempotency identity, reconcile-before-retry on uncertain effects, cancel != rollback, and archival of stale-revision returns.
- `@law dispatch-land-before-ephemeral-exit` — commit/merge/capture verified durable outputs before ephemeral workspace teardown, and keep target work products strictly separated from the coordination store.

## Declared Assets

- [`assets/dispatch-guide.md`](assets/dispatch-guide.md) — clean-room dispatch reference, topology guide and failure taxonomy.
- [`assets/plan-template.json`](assets/plan-template.json) — blank portable checkpoint DAG plan template.
- [`assets/envelope-template.json`](assets/envelope-template.json) — blank immutable checkpoint attempt envelope template.
- `bindings.json` and `delivery.json` — recommended lane bindings, unbound capabilities and whole-procedure declarations.

## Compatibility Rule

`inventarch/ia-dispatch-kit` depends only on `inventarch/language` (`^3.0.0`, locked at `3.2.0`), restores and validates 100% offline under `@inventarch/cli@3.13.0` on both `3.2.0` and `3.4.0` consumers, mints zero words, and bundles zero executable code (`runsCode: false`).

## License

Apache-2.0.
