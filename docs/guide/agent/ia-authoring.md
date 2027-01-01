# ia-authoring implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-authoring/README.md)

Published identity `inventarch/ia-authoring-kit` at `0.2.0`. Distribution `workspace-system/definition/distribution/ia-authoring-distribution`.

## Responsibilities and acceptance tests

**Owns** IA record authoring, host plugin conversion, projection and catalogue qualification. It does not confer general deployment rights. The private workspace selects the target, local conventions, exact toolchain and permitted effects.

**Process.** Take a target identity, current digest, intended delta and applicable schema. Resolve the owning system, validate a candidate and return a diff with diagnostics and generated targets. Keep source changes separate from projections. On an authorized write compare the target digest again, validate the result and report changed files. Refuse unsupported words or host features.

**Acceptance.** A valid edit yields a minimal diff. A concurrent edit leaves the newer file intact and requires a new preview. A repeated projection with unchanged inputs should be stable. Use authoring-workspace-validate and authoring-field-lint for records, host-validate and host-fixed-point for projections, host-trigger-eval and catalogue-validate for their respective flows.

## Execution sequence

The delivery entry delegates to three parts. Workspace authoring uses existing words. Probe unknown toolchain behaviour in a disposable copy. Host authoring lowers a plugin into records, projects the records to the target host and measures the result. Catalogue authoring applies the selected catalogue conventions.

1. Determine which source owns each output. Capture the input revision and intended host before preview.
2. For a host conversion, compare a second projection with the first and retain the trigger evaluation configuration. A stable projection does not establish correct triggering.
3. If either comparison fails, return the target, inputs and difference to its author. Require separate approval to overwrite a conflicting target or publish a plugin.

See [trigger configuration](../../../kits/ia-authoring/assets/trigger-config.md).

## Result contract

Use [`@template ia-authoring-change-result`](../../../kits/ia-authoring/.ia/src/systems/ia-authoring/records/result.ia) for a draft at `results/change-{{name}}.md`. Supply the scalar fields `name, target, digest, diff, validation, next`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `delivery.*` | `authoring-deliver` | Workspace default |
| `delivery.author` | `authoring-workspace-authoring` | Workspace default |
| `delivery.workspace-authoring` | `authoring-workspace-authoring` | Workspace default |
| `delivery.probe` | `authoring-probing-the-ia-toolchain` | Workspace default |
| `delivery.host` | `host-lower` | Workspace default |
| `delivery.host-project` | `host-project` | Workspace default |
| `delivery.host-evaluate` | `host-evaluate` | Workspace default |
| `delivery.host-qualify` | `host-qualify` | Workspace default |
| `delivery.catalogue` | `catalogue-author` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `authoring-workspace-validate` | workspace | 600 | `["${IA}","validate","--severity","error","--json"]` |
| `authoring-field-lint` | workspace | 600 | `["${NODE}","${KIT}/scripts/field-lint.mjs","--root","${WORKSPACE}"]` |
| `host-validate` | workspace | 600 | `["${IA}","validate"]` |
| `host-fixed-point` | workspace | 600 | `["${IA}","project","claude","--product","plugin","--check"]` |
| `host-trigger-eval` | workspace | 21600 | `["${NODE}","${KIT}/scripts/eval-triggers.mjs","--config","${WORKSPACE}/.ia/work/trigger-eval.json"]` |
| `catalogue-validate` | workspace | 600 | `["python","tools/validate.py"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.
