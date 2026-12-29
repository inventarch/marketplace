# ia-design implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-design-base/README.md)

Published identity `inventarch/ia-design-base-kit` at `0.1.6`. Distribution `workspace-system/definition/distribution/ia-design-base-distribution`.

## Responsibilities and acceptance tests

**Owns** @design-token, @level, @part, @slot, @pattern and @recipe. The private design owner supplies brand values, library references, code targets, accessibility criteria and final approval.

**Process.** Resolve tokens and levels, follow component composition and verify slot ownership and accepted children. Match the pattern to a part or level and identify the applicable recipe and mode. Return a component tree, unresolved references and a proposed implementation mapping. Keep design records distinct from the language's template concept.

**Acceptance.** A card with a valid heading in its required title slot yields a resolved mapping. Removing that heading blocks the proposed composition. A missing token or incompatible child produces a specific reference error. Rerun design-check-validate and check-design-patterns after correction. Structural success leaves visual and accessibility review outstanding.

## Execution sequence

Use the [design vocabulary](../../../kits/ia-design-base/assets/design-vocabulary.md). Resolve levels from atom through molecule, organism, page-template and page. Tokens carry tier, category and mode. Parts reference levels, composed children and named slots.

1. Check ownership, stage order, duplicate names and cycles. A slot pointing at another owner is a SLOT_OWNER_MISMATCH.
2. Match the pattern to a known yield and resolve its named slots, evidence and recipe. Validate required content against the proposed instance separately from record validation.
3. Resolve use, adapt, compose or define against the target. Check props, variants, overrides and output safety. A recipe cannot define over an existing export. Check applicable seals before treating active patterns or recipes as accepted. Emit no code during preset selection.

## Route selection

This release contributes no recommended method binding. Selection reports its checks and effects.

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `design-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `check-design-patterns` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-design-patterns.mjs","${IA}"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.
