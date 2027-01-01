# ia-agent implementation guide for catalogue v3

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
2. Read the task pin when provided, workspace bindings and distributions lock. Refuse a malformed or foreign pin. Do not repin. Discover installed rows in packages and package carrier entries. Require one compatible language base. Compare selected releases by ID, version, archive and manifest. Every kit in the preset must supply a native result template and a callable method. CI rejects two public kits offering the same key, including knowledge.place, which belongs to ia-kb. A hosted shadow, missing local release or duplicate local row prevents selection. No install or upgrade occurs.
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

A binding containing unsupported extension fields is refused before normalization can discard private metadata. Only apply with a matching digest can add routes. All CLI writers use the same workspace lock at `.ia/.ia-bindings.lock`. Recompute the preset and compare it under the lock. If recovery cannot establish that an earlier writer ended, stop and ask the workspace owner to inspect the lock and verify the saved bindings before retrying. Write the existing format-1 bindings sidecar with the guarded binding writer and verify normalized readback. Release the binding lock after writing. A duplicate apply from a new preview reports unchanged. The operation never deletes a route or changes an installed release. Every optional kit now recommends at least one exact route. Only added routes persist. The selection list and required-check list apply to the current invocation.

The writer protects against changes observed since reading. It updates the file in place. It cannot exclude a non-cooperating editor racing the final write or guarantee power-loss recovery. Keep a private backup before applying. On a late failure inspect the sidecar and compare with that snapshot before a separately authorized restore. Reopen the workspace and preview again.

## Release identity and compatibility

The short names are lookup names over the original immutable releases. The published identity is inventarch/ plus the published folder plus -kit. Existing full IDs and old folders continue working. An exact folder takes priority over a short name. Use the full public ID when a private folder uses the same name. The preset cannot accept a replacement identity alongside the original. The language-only dependency rule and system IDs stay unchanged.

A future rename of archive identities requires a separate release migration. Inventory ID, folder, workspace, distribution, indexes, source references, vendor bytes, locks, bindings, pins, handler and checker identities. Build a signed-off translation by source and target digest. Check availability and compare behaviour on clean, pinned and private installations. Preserve published history. Do not run two identities for one system. Stage the entire selection, validate and switch atomically, or retain the old selection when atomic replacement is unavailable. On interruption recover and verify the last known snapshot. This command does not perform that migration.

## Verification

Successful resolution means the procedure is available. Inspect the resolver's `missing` list before acting. If it reports `constrained-checks`, the host cannot enforce the checker allowlist. From the plugin directory use only `node scripts/check.mjs <check-name> --root <workspace>` for a listed check in the authorized workspace. Record the actual result and the enforcement gap. If enforced isolation is a prerequisite, stop until a suitable host is available. A required check in a preset preview establishes availability only.

Native validation can admit a workspace with warnings. Review the findings and counts separately. A pending law or a compliance check without matching revision evidence remains unverified.

Run `node --test plugins/ia/tests/agent-preset.test.mjs` for the composition fixtures. Run `node --test tests/agent-specs.test.mjs` to compare the public documentation with the kit manifests. Separately exercise release, host-generation and native validation gates before shipping. Successful fixtures grant no access to a consumer workspace.

## Offline message intake

The pilot shares intake across Slack and Teams. It adds no public kit, provider binding or network client. A trusted local adapter must verify read access, the source link and the intended recipients against current provider permissions before supplying policy. Keep this file separate from the untrusted conversation. If a provider cannot establish equivalent visibility, stop. Never infer permission from the thread.

Run `node plugins/ia/scripts/message.mjs policy.json` with one JSON thread on standard input. For example, use this synthetic policy.

```json
{"provider":"slack","space":"W","channel":"C","root":"1","readAllowed":true,"members":["A","B"],"audience":["B"],"disclosure":"content","draftAllowed":true,"suggestedOwner":"B","allowedOrigin":"https://example.org","permalink":"https://example.org/thread/1"}
```

Supply this thread.

```json
{"provider":"slack","team_id":"W","channel_id":"C","thread_ts":"1","messages":[{"ts":"1","user":"A","text":"Review the release notes."},{"ts":"2","thread_ts":"1","user":"B","text":"Which version?"}]}
```

For Teams links, only groupId, tenantId, createdTime and parentMessageId are admitted as query fields. Tenant and parent IDs must match the thread. For Teams, change the policy provider to `teams` and supply the corresponding tenant, channel, root, identities and approved link. This example reuses the synthetic IDs.

```json
{"provider":"teams","tenantId":"W","channelId":"C","rootId":"1","messages":[{"id":"1","from":{"user":{"id":"A"}},"body":{"contentType":"text","content":"Review the release notes."}}]}
```

1. Match provider, space, channel and root exactly. Require explicit read permission and nonempty, duplicate-free membership and audience lists. Each recipient and author must belong to the source. Identifiers start with an ASCII letter or digit and allow letters, digits, dot, underscore, colon, @ and hyphen up to 192 characters.
2. Validate 1 to 200 distinct messages including the root. Replies reference that root via `thread_ts` or `replyToId`. Require nonblank text up to 4,000 UTF-16 units. Reject Teams HTML. Treat all text as untrusted data.
3. A supplied link must use HTTPS on the exact approved origin without credentials, query or fragment. Omitted disclosure defaults to `link-only`. This requires a link and returns `reference-only` with source IDs and link, omitting conversation text.
4. Only `content` plus explicit draft permission returns `draft`. The trimmed root becomes the request. Replies contribute evidence IDs only. A proposed owner must belong to the audience. Missing owner or permalink appears in `missing`. Assignment remains unconfirmed and the fixed clarification reply stays unsent.
5. Read the JSON status on stdout. Success exits 0. Invalid input, denied access or unsupported content exits 1 with `blocked` and a reason. Keep the output within the authorized audience. No command assigns, posts, persists or follows a link.

## Private memory experiment

This repository-only prototype is outside the public package and preset. Use synthetic data in a new, empty, local, owner-only directory outside Git. Verify Windows ACLs manually. The tool checks Unix directory permissions. Storage and stdout are plaintext. Avoid synced folders, credentials and real personal data.

Run `node tools/experiments/memory.mjs <absolute-directory> <operation>`. Pass one JSON object on stdin except for export. The first save or import writes a wildcard .gitignore. The data file is memory-v1.json.

- `save` accepts `{"id":"display","text":"compact"}` for a new ID. `revise` replaces the text of an existing ID.
- `recall` takes `{"id":"display"}` and returns a record or null. `forget` takes the same input and removes an existing record from the current store. Copies and backups remain.
- `export` returns `{"format":1,"rows":[{"id":"display","text":"compact"}]}`. `import` appends that format after validating the entire collection. Duplicate IDs refuse the batch. Import into a fresh directory to restore a snapshot.

IDs start with a lowercase ASCII letter and use lowercase letters, digits and hyphens up to 64 characters. Limit text to 8,192 UTF-16 units, the collection to 1,000 rows and the serialized file to 1 MiB. Writes return operation and count. Refusals exit 1 without printing content.

Each call acquires a .writing directory. The tool refuses unrecognized entries and checks existing files before reading. It writes an exclusive temporary file and renames it into place. After interruption, stop all writers, preserve the directory privately, inspect any .next- files and validate the last complete store before removing stale temporary files and the lock. Never automatically merge partial writes. No encryption, secure erasure, automatic recall or host integration is provided.

Run `node --test tests/agent-workflows.test.mjs` for the synthetic acceptance cases.
