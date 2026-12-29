# ia-agent implementation Â· catalogue v3

The preset adds public methods to an existing IA workspace. Run it locally through the plugin. The workspace owner keeps private identities, tools, grants and data. The preset is a distribution choice with no kit dependencies of its own. It creates no new IA word or agent identity.

## Select the capabilities

| Name and implementation spec | Selected by default | Responsibility | Published folder |
|---|---|---|---|
| [ia-method](ia-method.md) | Yes | Work and vocabulary | ia-method |
| [ia-kb](ia-kb.md) | Yes | Knowledge and evidence | ia-kb |
| [ia-authoring](ia-authoring.md) | Yes | IA changes and projections | ia-authoring |
| [ia-approval](ia-approval.md) | No | Record ratification | ia-approval |
| [ia-repo](ia-repo.md) | No | Repository structure | ia-repo |
| [ia-git](ia-git.md) | No | Shared Git operations | ia-repo-law |
| [ia-product](ia-product.md) | No | Requirements and traceability | ia-product-base |
| [ia-design](ia-design.md) | No | Components and recipes | ia-design-base |
| [ia-slack](ia-slack.md) | No | Offline channel governance | ia-slack-base |

Each linked spec describes the release, accepted inputs, decision sequence, private responsibilities, failure examples, declared checker vectors and automatic entry points. The vectors document the check runner interface. Do not execute them as shell text. Use the workspace's authorized checker runner. Acceptance examples include review duties outside the executable checks.

## Invoke the preset

From the Marketplace root, substitute an existing workspace path for WORKSPACE. The workspace must already install matching releases. See [kit installation](../kits.md). Run the preview from a trusted local context. Keep reports private because they identify workspace paths and local providers.

```sh
node plugins/ia/scripts/kit.mjs list
node plugins/ia/scripts/kit.mjs agent WORKSPACE
node plugins/ia/scripts/kit.mjs agent WORKSPACE --with ia-repo,ia-git --require check-layers
node plugins/ia/scripts/kit.mjs agent WORKSPACE --with ia-repo,ia-git --require check-layers --apply --digest PREVIEW_SHA256
```

Use the same options on preview and apply. For a coordinated task supply --project and --task together. The host's IA_CORE_RUN_ROOT takes precedence. Without either source the operation is stateless with respect to tasks. It never searches other users' pins. The caller must supply the active context. An authorized operator reviews the effective route changes and grants the write separately. A digest only ties the request to the preview.

## Inputs and validation

1. The CLI in [kit.mjs](../../../plugins/ia/scripts/kit.mjs) dispatches agent to [agentOp](../../../plugins/ia/scripts/lib/agent.mjs). Resolve the nearest workspace with the existing workspace reader. Parse --with and --require as comma-separated names. Use a set for each. The public name list comes from [catalogue.mjs](../../../plugins/ia/scripts/lib/catalogue.mjs).
2. Read the task pin when provided, workspace bindings and distributions lock. Refuse a malformed or foreign pin. Do not repin. Discover installed rows in packages and package carrier entries. Require one compatible language base. Compare selected releases by ID, version, archive and manifest. A hosted shadow, missing local release or duplicate local row prevents selection. No install or upgrade occurs.
3. Inspect all nine bundled source directories using the release checker. Verify recorded sources, declared capabilities and sidecars. Record handler kinds and on-write names even for unselected kits. No handler, network request or check runs during composition. Existing host dispatch remains a separate system.
4. Require every --require name to be declared by a selected matching kit. This is provider availability only. The caller must run mandatory checks separately and withhold dependent actions on failure, missing evidence or unavailable tooling. Never interpret a preview as a check result.
5. Resolve the union of proposed, existing and pinned keys with [selectBinding](../../../plugins/ia/scripts/lib/binding.mjs). Exact entries win over wildcards and lane defaults. Multiple candidates need a unique precedence winner. The preset cannot replace a private route through a more specific key.

## Decision table

| Existing state | Request | Outcome |
|---|---|---|
| Empty bindings | Core | Add 32 method, 10 knowledge and 9 authoring recommendations. The method count includes knowledge.vocabulary. |
| Public knowledge.* | knowledge.vocabulary | Choose the method vocabulary capability on an eligible public route. |
| Private knowledge.* or lane default | knowledge.vocabulary | Keep the private provider. Skip the suggested exact key. |
| Two unranked candidates | Either provider | Raise IA-CORE-CONFLICT. Resolve explicitly before retrying. |
| Standard public delivery.* | Add ia-repo later | Add delivery.repo-structure without changing the general provider. |
| Existing task pin | Matching suggestion | Report the task capability separately. Do not write or supersede the pin. |
| Required check-layers absent | General Delivery available | Refuse. The wildcard cannot verify repository structure. |
| ia-git selected | Setup requested | Report the session handler. Setup needs a separate authorized operation. |
| Any selected release differs | Preview | Return blockers. Keep the workspace unchanged. |

## Output and write boundary

The JSON report identifies preset and version, root, nine kits, required checks, routes, blockers, digest, status and applied. Each route identifies the key, before and after workspace selection, suggested binding when available and the task selection when pinned. Reasons are add, preserve, existing and task-pin. The workspace route and task route are distinct.

The digest uses SHA-256 over the JSON serialization of the report inputs, exact sidecar byte digest, lock, task location and pin, binding data and proposed binding serialization. It is local to this implementation and workspace. The CLI returns preview, refused, unchanged or applied. Thrown errors use the normal error envelope. Exit status 0 indicates success, 1 a refusal and 2 invalid usage.

A binding containing unsupported extension fields is refused before normalization can discard private metadata. Only apply with a matching digest can add routes. Acquire the workspace preset lock, recompute the plan and compare again. Write the existing format-1 bindings sidecar with the guarded binding writer and verify normalized readback. Release the preset lock on exit. A duplicate apply from a new preview reports unchanged. The operation never deletes a route or changes an installed release. Optional selections without routes are per-invocation checks and inventory. They do not create a persistent activation flag.

The writer protects against changes observed since reading. It updates the file in place. It cannot exclude a non-cooperating editor racing the final write or guarantee power-loss recovery. Keep a private backup before applying. On a late failure inspect the sidecar and compare with that snapshot before a separately authorized restore. Reopen the workspace and preview again.

## Release identity and compatibility

The short names are lookup names over the original immutable releases. The published identity is inventarch/ plus the published folder plus -kit. Existing full IDs and old folders continue working. An ambiguous short name requires the explicit ID. The preset cannot accept a replacement identity alongside the original. The language-only dependency rule and system IDs stay unchanged.

A future rename of archive identities requires a separate release migration. Inventory ID, folder, workspace, distribution, indexes, source references, vendor bytes, locks, bindings, pins, handler and checker identities. Build a signed-off translation by source and target digest. Check availability and compare behaviour on clean, pinned and private installations. Preserve published history. Do not run two identities for one system. Stage the entire selection, validate and switch atomically, or retain the old selection when atomic replacement is unavailable. On interruption recover and verify the last known snapshot. This command does not perform that migration.

## Verification

Run `node --test plugins/ia/tests/agent-preset.test.mjs` for the composition fixtures. Run `node --test tests/agent-specs.test.mjs` to compare the public documentation with the kit manifests. Separately exercise release, host-generation and native validation gates before shipping. Successful fixtures grant no access to a consumer workspace.
