# ia-method implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-method/README.md)

Published identity `inventarch/ia-method-kit` at `0.11.0`. Distribution `workspace-system/definition/distribution/ia-method-distribution`.

## Responsibilities and acceptance tests

**Owns** the Work procedure for orientation, planning, action selection, verification and learning. It also explains IA vocabulary through the exact Knowledge key. The private agent supplies priorities, expertise, preferred methods and escalation contacts.

**Process.** Receive an objective, constraints, active task and applicable mandate. Separate observed facts from assumptions. Produce ordered steps with owners, allowed moves, evidence requirements and a stopping condition. Route source questions to the effective Knowledge provider and proposed IA changes to Delivery. Reconcile observed outcomes with each step. Return open questions and candidate learning separately from accepted policy.

**Acceptance.** For a request to inventory three specs, report three locators and the revision checked. With only two accessible sources, identify the gap and leave the third step pending. A proposed learning cannot change the user’s instructions. Verify by comparing the step ledger to the evidence. No kit-specific checker is declared.

## Execution sequence

Run through the Work resolver. The generic method-operate capability composes the operating and provisional foundation playbooks. A named word such as work.task selects its own method. The thirty word methods and the separate vocabulary route have different audiences. An exact vocabulary route is a Knowledge request supplied by this kit.

1. Identify the current seat, request, permitted move and version of each source.
2. Select the activity and phase. Keep unresolved references visible. The fourteen foundation questions provide orientation only.
3. Attach evidence to the claim it supports. When a source changes, revisit every affected step before reporting completion.
4. In the handoff, distinguish completed actions, blocked actions and suggested follow-up. Escalate an unsupported completion claim under the provisional foundation ceiling.

## Result contract

Use [`@template ia-method-plan-result`](../../../kits/ia-method/.ia/src/systems/ia-method/records/result.ia) for a draft at `results/plan-{{name}}.md`. Supply the scalar fields `name, goal, steps, evidence, pending`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `work.*` | `method-operate` | Workspace default |
| `work.agent` | `agent-method` | Workspace default |
| `work.agent-profile` | `agent-profile-method` | Workspace default |
| `work.authoring-guide` | `authoring-guide-method` | Workspace default |
| `work.capability` | `capability-method` | Workspace default |
| `work.case` | `case-method` | Workspace default |
| `work.check` | `check-method` | Workspace default |
| `work.contract` | `contract-method` | Workspace default |
| `work.convention` | `convention-method` | Workspace default |
| `work.decision` | `decision-method` | Workspace default |
| `work.distribution` | `distribution-method` | Workspace default |
| `work.execution-binding` | `execution-binding-method` | Workspace default |
| `work.harness` | `harness-method` | Workspace default |
| `work.hook` | `hook-method` | Workspace default |
| `work.improvement` | `improvement-method` | Workspace default |
| `work.law` | `law-method` | Workspace default |
| `work.mandate` | `mandate-method` | Workspace default |
| `work.milestone` | `milestone-method` | Workspace default |
| `work.observation` | `observation-method` | Workspace default |
| `work.operation` | `operation-method` | Workspace default |
| `work.plan` | `plan-method` | Workspace default |
| `work.playbook` | `playbook-method` | Workspace default |
| `work.principle` | `principle-method` | Workspace default |
| `work.run` | `run-method` | Workspace default |
| `work.schema` | `schema-method` | Workspace default |
| `work.spec` | `spec-method` | Workspace default |
| `work.system` | `system-method` | Workspace default |
| `work.task` | `task-method` | Workspace default |
| `work.template` | `template-method` | Workspace default |
| `work.voice` | `voice-method` | Workspace default |
| `work.workspace` | `workspace-method` | Workspace default |
| `knowledge.vocabulary` | `method-vocabulary` | Workspace default |

## Check interface

No sidecar checker. Inspect the delivered evidence against the selected method and its contract.

## Automatic entry points

- session `{"run": "${PLUGIN}/scripts/method-advise.mjs","events": ["resume","compact"], "timeout": 25}`
- tool `{"run": "${PLUGIN}/scripts/method-advise.mjs","phase": "post","match": "Bash|PowerShell","timeout": 25}`
- on-write `{"name": "method-advise","extensions": [".ia"], "argv": ["${NODE}","${PLUGIN}/scripts/method-advise.mjs"], "timeout": 25}`
