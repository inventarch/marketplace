# ia-kb implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-kb/README.md)

Published identity `inventarch/ia-kb-kit` at `0.11.0`. Distribution `workspace-system/definition/distribution/ia-kb-distribution`.

## Responsibilities and acceptance tests

**Owns** finding, placing, explaining and maintaining durable knowledge. The private owner selects source roots, visibility, canonical bodies and retention.

**Process.** Take a question or record locator, permitted scope and revision. Resolve the anchor to a single body, follow allowed references and surface conflicting revisions. Return a sourced answer or placement proposal with exact paths and sections. Hand a proposed content change to the authoring provider under separate write authority.

**Acceptance.** A unique bound spec produces a revision and citation. Two plausible bodies produce an ambiguity with permitted candidate locators and no assertion of canonical truth. With access denied, report the boundary without leaking content. After an owner repairs the binding, refresh scope and retry. Use kb-check-validate, kb-check-locators, kb-check-task-locators and kb-check-decisions as applicable.

## Execution sequence

Use a single substantive native identity per body. The work.source value is a locator. The document reader must separately authorize access within its scope, revision, digest and read budget. When the body resides elsewhere, keep its origin and revision in the citation. An alias never creates another authoritative copy.

1. Resolve the workspace and access scope before fetching the body. If either is unavailable, leave that source unavailable.
2. Resolve the locator, read the permitted range and tie the result to the exact revision. Treat a missing file and a digest mismatch as distinct problems.
3. For maintenance, enumerate broken task locators and decisions without bodies before proposing repairs. Rerun the applicable checks after authorized repairs. Do not copy private documents into the public kit.

See [document binding](../../../kits/ia-kb/assets/kb-document-binding.md), [placement](../../../kits/ia-kb/assets/kb-placement.md) and [lifecycle](../../../kits/ia-kb/assets/kb-lifecycle.md).

## Result contract

Use [`@template ia-kb-source-result`](../../../kits/ia-kb/.ia/src/systems/ia-kb/records/result.ia) for a draft at `results/source-{{name}}.md`. Supply the scalar fields `name, question, locator, revision, evidence, unavailable`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

This kit owns knowledge.place. With explicit owner confirmation, keep one canonical PRD in the product workspace and one KB discovery link. Otherwise retain the KB body. Stop on ambiguous ownership.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `knowledge.*` | `kb-knowledge` | Workspace default |
| `knowledge.structure` | `kb-workspace-steward` | Workspace default |
| `knowledge.find` | `kb-retrieve` | Workspace default |
| `knowledge.explain` | `kb-retrieve` | Workspace default |
| `knowledge.maintain` | `kb-maintain-document` | Workspace default |
| `knowledge.place` | `kb-place-content` | Workspace default |
| `knowledge.bind` | `kb-bind-document` | Workspace default |
| `knowledge.check` | `kb-check` | Workspace default |
| `knowledge.migrate` | `kb-migrate` | Workspace default |
| `knowledge.review` | `kb-review` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `kb-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `kb-check-locators` | kit | 600 | `["${NODE}","${KIT}/scripts/check-locators.mjs","${KIT}/assets/examples/split-body/locators.json"]` |
| `kb-check-task-locators` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-locators.mjs","${ARG:manifest}"]` |
| `kb-check-decisions` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-decisions.mjs","${IA}"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.
