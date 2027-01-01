# ia-repo implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-repo/README.md)

Published identity `inventarch/ia-repo-kit` at `0.3.0`. Distribution `workspace-system/definition/distribution/ia-repo-distribution`.

## Responsibilities and acceptance tests

**Owns** the structural map expressed by @repository, @layer, @package and @area. The private repository supplies credential-free identity, concrete paths, dependency policy and approved exceptions.

**Process.** Read a scoped repository description, ranks, package roles and declared edges. Distinguish rank constraints from role constraints. Resolve area membership and permitted spec links. Return a map and diagnostics with source and destination identities, rule and evidence. Leave branch controls and hooks to ia-git.

**Acceptance.** A permitted downward edge with compatible roles passes. An upward dependency, area cycle or forbidden role pairing produces a finding identifying the edge. An unknown role remains unclassified. Correct the declarations or implementation and rerun repo-check-validate and check-layers. No Git setup occurs.

## Execution sequence

Use [repository vocabulary](../../../kits/ia-repo/assets/repo-vocabulary.md). Layer rank and package kind are independent checks. Keep the original directed edges in diagnostics.

1. Resolve the repository identity, layer ranks, concrete paths and package memberships. Reject invalid references and area cycles.
2. Check edges against rank, then check role purity. A contract can depend only on contracts. A core package can depend on core and contract. Other runtime packages cannot depend on a tool. A host cannot be a dependency. Same-rank composition dependencies violate isolation.
3. A core-to-adapter dependency fails CORE_PURITY even if the adapter is in a lower layer. Changing rank alone cannot repair that finding. Compare source imports through the project's separate build policy.

## Result contract

Use [`@template ia-repo-structure-result`](../../../kits/ia-repo/.ia/src/systems/repo-system/records/result.ia) for a draft at `results/structure-{{name}}.md`. Supply the scalar fields `name, repository, layers, edges, violations, evidence`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

Read the [native procedure cells](../../../kits/ia-repo/.ia/src/systems/repo-system/records/procedures.ia) for the exact phase sequence.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `delivery.repo-structure` | `repo-structure` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `repo-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `check-layers` | workspace | 600 | `["${NODE}","${KIT}/scripts/layer-checker.mjs","${IA}"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.
