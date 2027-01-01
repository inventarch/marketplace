# ia-slack implementation

[Agent preset](ia-agent.md) · [Source and release history](../../../kits/ia-slack-base/README.md)

Published identity `inventarch/ia-slack-base-kit` at `0.2.0`. Distribution `workspace-system/definition/distribution/ia-slack-base-distribution`.

## Responsibilities and acceptance tests

**Owns** offline @slack-channel settings for channels, groups and direct conversations. The organization controls membership, approvers, permitted sources, response policy, disclosure, rate limits and the secret reference. The live client remains external.

**Process.** Read channel records by workspace and application. Check conversation identity, membership, checkpoint approver, content limits and allowed sources. Return redacted diagnostics and the applicable disclosure setting. Never dereference credentials, fetch messages or send a reply as part of this check.

**Acceptance.** A unique channel with a member approver and valid link-only configuration passes. Duplicate channel IDs, raw tokens, an approver outside membership or wildcard sources with content disclosure fail. Report the field without echoing a secret. Correct the record with the workspace owner and rerun slack-check-validate and check-slack-channels offline.

## Execution sequence

Use [Slack vocabulary](../../../kits/ia-slack-base/assets/slack-vocabulary.md). Each channel belongs to one workspace. The app is organisation or person. The form identifies a channel, group or direct conversation.

1. Check the channel ID and uniqueness of app plus channel. Deduplicate membership by identifier and require the checkpoint approver to be a member.
2. Accept only an opaque reference in slack.secret. Default disclosure is link-only. Content disclosure or enabled answers require bounded allowlists. A wildcard is rejected. Validate message and character caps.
3. Return the offending identity and field. SLACK_APPROVER_NOT_MEMBER calls for a roster correction. SLACK_SECRET_TOKEN calls for removal of the embedded credential without logging it. The checker cannot authenticate a workspace or prove live permissions.

## Result contract

Use [`@template ia-slack-base-intake-result`](../../../kits/ia-slack-base/.ia/src/systems/slack-system/records/result.ia) for a draft at `results/intake-{{name}}.md`. Supply the scalar fields `name, source, audience, request, owner, draft, missing`. Choose a local filename slug for name. Keep unknowns explicit and record which checks actually ran. A result template is a scaffold. The preset does not render or publish it.

Read the [native procedure cells](../../../kits/ia-slack-base/.ia/src/systems/slack-system/records/procedures.ia) for the exact phase sequence.

The [offline message experiment](ia-agent.md#offline-message-intake) handles two provider formats. This binding remains Slack-specific.

## Route selection

| Key | Capability | Profile |
|---|---|---|
| `delivery.slack-intake` | `slack-intake` | Workspace default |

## Check interface

The checker runner resolves placeholders from the approved context. Each array is the declared argument vector. The timeout column uses the runner default of 600 seconds when omitted.

| Check | Working directory | Seconds | Argument vector |
|---|---|---|---|
| `slack-check-validate` | workspace | 600 | `["${IA}","validate","--json"]` |
| `check-slack-channels` | workspace | 600 | `["${NODE}","${KIT}/scripts/check-slack-channels.mjs","${IA}"]` |

## Automatic entry points

No handlers.json or onwrite.json entries.

See [offline message intake](ia-agent.md#offline-message-intake) for the separate Slack and Teams adapter experiment. The Slack binding continues to use Slack evidence and checks.
