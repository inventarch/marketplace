# ia-approval implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-approval/README.md)

Published identity `inventarch/ia-approval-kit` at `0.2.0`. Distribution `workspace-system/definition/distribution/ia-approval-distribution`.

## Responsibilities and acceptance tests

**Owns** record ratification through @approver, @approval-rule, @docket and @approval. The private owner controls approver enrollment, quorum, keys, expiry and policy. Signing secrets stay outside public material.

**Process.** Match the docket against the applicable rules. Bind verification to the subject digest, covered dependency digests and corpus revision. Report matched rules, distinct valid signers and unresolved requirements. Separate seal validity from policy satisfaction. A valid signature alone cannot authorize a tool call.

**Acceptance.** A current, fully covered docket satisfying a two-person rule passes. A repeated signer counts once. A changed covered digest, ambiguous scope or missing verifier prevents a satisfied result. Return the affected subject to the ratification owner for fresh evidence. Use approval-check-validate and check-seal, and document policy checks outside their coverage.

## Execution sequence

Use the [approval vocabulary](../../../kits/ia-approval/assets/approval-vocabulary.md) for selectors and statement fields. For target/head comparison load the roster, rules and trusted patterns from the target. A proposed change cannot approve itself by introducing a new key.

1. Match changed pieces. When dockets disagree choose the least trusting class, with none ahead of ambiguous ahead of matched. A docket cannot vouch for another docket.
2. Verify the canonical seal statement against the enrolled public key, the current record digest, covered dependencies, answered rules and corpus revision. Count distinct eligible accounts.
3. Apply root safeguards for roster changes. Preserve the last approver and signal a required human merge for protected changes. Return an unsatisfied result on stale evidence, insufficient quorum or tampering. A successful verification never merges a change.

## Result contract

Use [`@template ia-approval-result`](../../../kits/ia-approval/.ia/src/systems/approval-system/records/result.ia) for a draft at `results/approval-{{name}}.md`. Supply the scalar fields `name, subject, revision, rules, signers, quorum, missing, checks`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

Read the [native procedure cells](../../../kits/ia-approval/.ia/src/systems/approval-system/records/procedures.ia) for the exact phase sequence.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `delivery.approval-seal` | `approval-seal` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `approval-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `check-seal` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-seal.mjs","${IA}"]` |

The declared check reads one workspace. To verify proposed changes against a trusted target, use a separately authorized `node <kit>/scripts/check-seal.mjs --repo <clone> --target <target> --head <head> --cli <pinned-cli> --json` run. Without that comparison, report ratification as unevaluated.

## Automatic entry points

No handlers.json or onwrite.json entries.
