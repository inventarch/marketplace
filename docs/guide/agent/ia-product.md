# ia-product implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-product-base/README.md)

Published identity `inventarch/ia-product-base-kit` at `0.2.0`. Distribution `workspace-system/definition/distribution/ia-product-base-distribution`.

## Responsibilities and acceptance tests

**Owns** @prd and its requirement relationships. The private product owner supplies the problem, goals, exclusions, requirement IDs, decisions, accepted scope and ratification policy.

**Process.** Read the PRD and permitted @spec, @decision and @plan references. Where selected, inspect @docket and @approval links without creating a mandatory dependency on the approval kit. Produce a requirement-to-evidence matrix showing each ID, target, revision, coverage and gaps. Report document quality separately from ratification and delivery.

**Acceptance.** A draft with a valid spec link can be assessed without seals. A deleted spec leaves the requirement uncovered. A policy requiring ratification blocks promotion until valid evidence is present. Repair the link or return the issue to the product owner. Use product-check-validate and check-prds. A PRD status never establishes implementation completion.

## Execution sequence

Use [product vocabulary](../../../kits/ia-product-base/assets/product-vocabulary.md). Read meaning.problem, scope.goals, scope.non-goals, scope.requirements and governance.status. Allowed states are draft, in-review, ratified, active, superseded and withdrawn.

1. Validate credential-free source locators. A body digest requires a source and 64 hexadecimal digits. Reject supersession cycles.
2. Ratified or active records need at least one admitted non-withdrawn spec or decision. Accept outgoing cite, ground or require and incoming cite or ground. A plan alone is insufficient.
3. If an approval rule covers prd, require an eligible seal for ratified or active records. A misnamed approval cannot satisfy the rule. PRD_UNTRACED_COVERAGE and PRD_UNSEALED require different remedies. The per-requirement matrix is additional review evidence beyond the record-level link test.

## Result contract

Use [`@template ia-product-base-prd-result`](../../../kits/ia-product-base/.ia/src/systems/product-base-system/records/result.ia) for a draft at `results/prd-{{name}}.md`. Supply the scalar fields `name, problem, goals, exclusions, requirements, trace, evidence, status`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

Read the [native procedure cells](../../../kits/ia-product-base/.ia/src/systems/product-base-system/records/procedures.ia) for the exact phase sequence.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `delivery.product-prd` | `product-prd` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `product-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `check-prds` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-prds.mjs","${IA}"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.
