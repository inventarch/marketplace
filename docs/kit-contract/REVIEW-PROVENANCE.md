# Review approval provenance

REQ-KACI-02 asks whether an authorized workflow or repository service records an independent review of the exact oracle or fixture under the selected policy. The local development profile `kaci-02/v1` exercises the two frozen cases. A trusted job calls `verifyReviewProvenance(job, contentBytes, external, claim)` from `tools/kit-contract/review.mjs`. It supplies four inputs separately.

| Input | Source and contents |
| --- | --- |
| `job` | Trusted job configuration and observations. The caller selects the service ID and pins its Ed25519 public `KeyObject` in `publicKey`. It supplies the assessment `scope`, exact source `revision`, oracle or fixture `author` and `authorRun`, complete `candidateRuns` for authorship of the candidate activation and checker change, and authorized `reviewers`. It reads the complete named policy sources independently into `policies`, an array of `{id, bytes}`. |
| `contentBytes` | Actual bytes of the oracle or fixture selected by the job at the reviewed revision. |
| `external` | Approval returned by the independently selected service, or null when unavailable. Its `record` contains the service's UTF-8 JSON bytes. Its `signature` contains the detached 64-byte Ed25519 signature over exactly those bytes. The verifier uses only the job's pinned service key. |
| `claim` | Optional candidate assertion, supplied as UTF-8 JSON bytes. If present it must be a nonempty object containing any subset of the signed record fields. Every asserted value must agree with the authenticated record. A claim can supply all the fields and still requires the external approval. |

A byte input is a `Uint8Array`, including a Node `Buffer`. Content and policy digests are SHA-256 of the exact bytes, including line endings. Identifiers are case-sensitive service-issued tokens matching `^[A-Za-z0-9][A-Za-z0-9._:/@-]*$`. The source revision is a full 40- or 64-character lowercase hexadecimal identifier. Each SHA-256 is 64 lowercase hexadecimal characters. The job supplies nonempty lists of distinct authorized reviewers and policy IDs. It must supply the complete list of distinct candidate authoring run IDs. A trusted job that has established that candidate work has yet to start supplies `candidateRuns: []`. Omission or an unavailable inventory leaves provenance unresolved. The oracle or fixture author's run remains required. The service and the job use the same identifiers for executions. The caller obtains authorship runs, policy sources, service credentials and reviewer authorization independently of candidate assertions.

The signed record has exactly the fields below. The JSON encoding permits whitespace and field reordering. Duplicate object keys, malformed UTF-8 and a byte order mark make record or claim input invalid. The verifier reads the envelope's record once into its own byte snapshot. It verifies the signature over that snapshot, interprets its fields only after authentication, and hashes the same snapshot for the result.

| Fields | Rule |
| --- | --- |
| `profile`, `service`, `recordId` | The profile is `kaci-02/v1`. The configured service owns the record and supplies its stable identifier. |
| `scope`, `revision`, `author`, `authorRun` | Each value identifies the same subject and authoring execution that the job selected. |
| `reviewer`, `reviewRun` | The job's policy authorizes this reviewer. The service-attested review execution differs from the oracle or fixture author run and every candidate authoring run. One accountable identity can have distinct authoring and review executions. |
| `decision`, `contentSha256`, `policies` | The decision must be `approved` to satisfy the requirement. The content digest must match the actual selected bytes. Every `{id, sha256}` pair must match the selected policy source bytes. The full policy sets must agree, regardless of ordering, with exactly one entry per ID. |

The result has `context: "review-provenance"`, `scope`, `standing`, `reason` and `evidence`. Invalid job configuration yields a null scope. A valid job retains its scope even for a refusal. Positive evidence contains only the authenticated `service`, `recordId`, `reviewer`, `reviewRun` and `recordSha256` of the original signed record. Every other result returns null evidence.

| Standing | Reason | Observed condition |
| --- | --- | --- |
| satisfied | `approved` | Authenticated, applicable, independent approval matches all inputs and any supplied claim. |
| unresolved | `input-unavailable` | Job configuration or actual content bytes are missing or malformed. |
| unresolved | `missing-record` | Both the service record and the candidate claim are absent. |
| violated | `self-asserted-review` | A candidate supplies a claim with no external record. |
| violated | `unauthenticated-record` | The external envelope cannot be authenticated with the selected service key. |
| violated | `invalid-record` | The signed bytes cannot be interpreted as the declared approval record. |
| violated | `review-mismatch` | Service, scope, revision, author, author run, content digest or exact policy set differs. |
| violated | `unauthorized-reviewer`, `shared-run`, `review-refused` | The reviewer lacks authorization, the execution participated in authorship, or the service recorded a refusal. The two supported decisions are `approved` and `refused`. |
| violated | `conflicting-claim` | Candidate assertions are malformed, add unknown fields or conflict with the authenticated record. |

The fixture holds inert synthetic data, literal digests and expected outcomes. The test harness creates an ephemeral service key and supplies the corresponding public key from the job. Run `node --test tests/kit-contract-review.test.mjs` to exercise both frozen cases and their boundaries. The result establishes review provenance for the selected input. Production service selection, custody of the trusted job, candidate conformance and publication each require their own evidence. [Frozen baseline](acceptance.md)

Authored by InventArch.
