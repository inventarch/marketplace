# `inventarch/ia-system-kit` Parity Checklist (Pre-0.7.0 Apache-2.0 Cutover)

This checklist gates cutting `inventarch/ia-system-kit` from PR #2 (`inventarch/kits` branch `claude/foundation-kit`, `0.6.0`, `UNLICENSED`, `inventarch/language ^3.4.0`, 31 laws, 8 `.mjs` scripts) into `inventarch/marketplace` under **`Apache-2.0`** as **`0.7.0`**.

> **Hold rule:** Do **not** copy PR #2 into `marketplace/kits/ia-system` and do **not** publish a competing `0.6.0` artifact. Every law, script, residual human duty, language-range claim, binding key conflict, and legacy `ia-governance` retirement obligation below must reach verified parity first.

## 1. Release Identity, License & Scope Preconditions

| Gate | PR #2 Observed State (`9e6e50e` / `0fec072`) | Required Pre-Cutover Action | Status |
|---|---|---|---|
| **Single release owner & version** | `inventarch/ia-system-kit@0.6.0` (archive `f7ebb4da8f75`, 6 recorded releases `0.1.0`..`0.6.0`) | Assign one release owner; never republish a competing `0.6.0`; cut the first public marketplace release as **`0.7.0`**. | [ ] |
| **License & public scope** | `UNLICENSED`; README explicitly leaves public scope undecided | Owner ruling recorded in `kb` authorizing `Apache-2.0` cutover into `inventarch/marketplace` (after parity verification). | [ ] |
| **Honest language range** | Declares `inventarch/language ^3.4.0` (locked `3.4.0`) | Keep `inventarch/language ^3.4.0` honestly unless `ia floor --verify` proves `3.2.0` compatibility; never relabel `^3.4.0` as `3.2`-compatible without proof. | [ ] |
| **Binding key collision (`delivery.critique`)** | `bindings.json` recommends `work.change`, `work.rule`, `work.lessons`, `knowledge.answer`, `knowledge.place`, `knowledge.split`, `delivery.set-up`, **`delivery.critique`**, `delivery.show` | Reconcile `delivery.critique` overlap with hosted `inventarch/ia-architecture-kit` so adopting both never creates an ambiguous recommended binding. | [ ] |
| **Prospective `runsCode: false`** | Ships 8 `.mjs` scripts (`changes.mjs`, `check-kb.mjs`, `fill.mjs`, `kits.mjs`, `main.mjs`, `records.mjs`, `release.mjs`, `rules.mjs`) + `checks.json` (`ia-system-kb-check`) | Migrate every script's behavior into pinned `@inventarch/cli`, `plugins/ia` core, or `inventarch/apps` runners with parity tests, and ship `0.7.0` pure `.ia` (`runsCode: false`, zero `.mjs` scripts). | [ ] |
| **Allowlist readiness** | Listed as a planned public base in `tools/check-kit-layering.mjs` (`APPROVED_PUBLIC_BASES`) | Passes `node tools/check-kit-layering.mjs` with zero unexempted scripts, `offers.length > 0`, and zero non-language dependencies. | [ ] |

## 2. All 31 Laws: Evaluator Parity & Negative-Test Matrix

Every `@law` record in PR #2 (`kits/ia-system/.ia/src/systems/ia-system/records/{deciding,places,rules-at-work,together}.ia`) mapped against `apps/api/src/platform/foundation-kit.ts` (`KEPT_HERE`) and `apps/docs/architecture/rules-and-decisions.md`.

### A. `deciding.ia` (6 laws)

| # | Law ID | Current `apps` Standing | Target Pinned Evaluator (`cli` / `core` / `apps`) | Residual Human / Critic Duty | Required Negative Test Before `0.7.0` | Parity |
|---:|---|---|---|---|---|---|
| 1 | `ia-system-people-accept` | `KEPT_HERE` (agent tokens refused; fresh sign-in <= 12h) | `apps` approval gate + `plugins/ia` seal verifier (`check-seal`) | Verify what owners keep to themselves and external send/spend ceilings | Agent-signed acceptance token refused; stale sign-in (> 12h) refused; chat button alone refused | [ ] |
| 2 | `ia-system-not-your-own` | `KEPT_HERE` (author != approver in app, Slack, merge queue) | `apps` authoring/PR decision gate + `tools/kit-contract/review.mjs` provenance | Single-owner store proposals still need independent critic report | Proposer self-approving any of the 5 protected change classes is refused | [ ] |
| 3 | `ia-system-second-owner` | `KEPT_HERE` (2-owner wait, 7-day recovery notice) | `apps` ownership/policy gate + `check-kb` diff detector for KB first page | Detect KB `README.md` edits altering charge/send/spend/owner-kept sections | Single-owner mutation of governance authority without 2nd owner or critic is refused | [ ] |
| 4 | `ia-system-somebody-in-charge` | Not yet modeled as single named person in charge in `apps` | `apps` workspace stewardship invariant + `ia-system-kb-check` | Same-day access revocation and owner reassignment on departure | Workspace with departed/missing person-in-charge falls back to owners; non-owner acceptance blocked | [ ] |
| 5 | `ia-system-accepting-in-advance` | Not yet implemented (`apps` requires per-change approval) | `apps` standing-rule engine (<= 90-day expiry, exact check digest, auto-revoke on fail) | Independent post-hoc reviewer verification | Pre-acceptance > 90 days, covering any of the 5 protected classes, or after check change is refused | [ ] |
| 6 | `ia-system-one-way-in` | `KEPT_HERE` (holds prior text until owners accept exact new text) | `apps` rules-repository gate + `ia` CLI kit release diff check (`changes.mjs` parity) | Verify `<rule>-ended` replacement decision and kit upgrade semantic diff | Direct push / unapproved merge / kit bump altering rules without explicit proposal is refused | [ ] |

### B. `places.ia` (9 laws)

| # | Law ID | Current `apps` Standing | Target Pinned Evaluator (`cli` / `core` / `apps`) | Residual Human / Critic Duty | Required Negative Test Before `0.7.0` | Parity |
|---:|---|---|---|---|---|---|
| 7 | `ia-system-one-home` | Human / critic review | Pinned CLI / core locator & duplicate-source check | Confirm canonical owner and pointer direction | Hand-edited copy diverging from canonical source is flagged/refused | [ ] |
| 8 | `ia-system-own-workspace` | Human / critic review | `ia` CLI workspace composition check (reject nested workspaces) | Verify owner ruling for new workspace, system or kit | Nested workspace inside another workspace is refused | [ ] |
| 9 | `ia-system-new-word` | Human / critic review | `tools/check-kit-layering.mjs` + `ia` CLI schema-minting guard (zero minted words in non-public kits) | Verify second-workspace need and maintainer assignment for new public word | Non-public kit minting a `@schema` or duplicating a floor word is refused | [ ] |
| 10 | `ia-system-kb-holds-rules` | Platform reads rules workspace; content checked by `check-kb.mjs` | Pinned CLI/core KB structure evaluator replacing `check-kb.mjs` | Inspect prose for customer/learner/patient names no regex can exhaust | KB containing forbidden record kinds (`@task`, `@observation`), drafts, open questions, or stray files is refused | [ ] |
| 11 | `ia-system-named-followers` | Platform enforces `everyone.ia` & `rules/<group>.ia` (gap on unnamed workspace fallback) | `apps` rules loader + pinned KB evaluator (`<group>-group` convention + `covers` match) | Verify whether a rule truly binds > 1 workspace | Rule in KB without `everyone` or valid `<group>-group` followers list is refused | [ ] |
| 12 | `ia-system-readers-first` | Platform enforces workspace-level read boundary & guest isolation | `apps` access/scope gate + Folio audience boundary (`publish_edition`) | Confirm audience before placing sensitive rationale or exception | Secret/restricted rule placed in broadly readable workspace or leaked to guest is refused | [ ] |
| 13 | `ia-system-what-apart-from-how` | Human / critic review | Pinned KB lint warning on raw paths/tables/settings inside `@law`/`@principle` records | Separate normative rule from implementation record | Normative rule coupling host path/table/setting triggers review finding | [ ] |
| 14 | `ia-system-that-not-what` | Human / critic review | Pinned kit contract & overlay checker (forbid customer defaults in shared kits) | Confirm open decisions remain open without hidden defaults | Shared kit hardcoding adopter-specific default or skipping undecided choice fails check | [ ] |
| 15 | `ia-system-lean-downward` | Human / critic review + `ia kit check` (`0.x` non-blocking gap) | `tools/check-kit-layering.mjs` (blocking `0.x` allowlist) -> upstream `@inventarch/cli 3.14.0` | Verify no customer/product names enter shared layers | Downward violation (public->private, private->private, private->non-base Apache, unreleased dep, cycle) fails blocking | [ ] |

### C. `rules-at-work.ia` (8 laws)

| # | Law ID | Current `apps` Standing | Target Pinned Evaluator (`cli` / `core` / `apps`) | Residual Human / Critic Duty | Required Negative Test Before `0.7.0` | Parity |
|---:|---|---|---|---|---|---|
| 16 | `ia-system-rule-in-force` | `KEPT_HERE` (re-checks rules, people, exceptions at merge/release) | `apps` execution pre-flight re-evaluation + `publish_edition` rights re-check | Verify stale local draft is never treated as approval basis | Approval granted before a rule/group/word change is invalidated at execution/release | [ ] |
| 17 | `ia-system-three-answers` | `KEPT_HERE` (`unknown` stops change like `breaks`) | `apps` review gate + `plugins/ia` fail-closed `method-gate`/`ceiling`/`exit-evidence` | Human review resolves and records every `unknown` non-programmatic rule | Unrun, partial, or unreadable check returning `unknown` blocks merge/release (never passes) | [ ] |
| 18 | `ia-system-say-how-far` | Human / critic review | `plugins/ia` `exit-evidence.mjs` + `apps` evidence receipt provenance | Verify prose does not conflate proposed, built, checked and accepted | Closed task claiming verification without current observation digest is reported/refused | [ ] |
| 19 | `ia-system-only-stricter` | Human / critic review | Overlay composition validator (`kc-dec-002` — reject law loosening / `replacedBy` shadowing) | Critic checks prose rules for semantic loosening | Workspace overlay loosening a shared rule or shadowing a mandatory law is refused | [ ] |
| 20 | `ia-system-check-is-accepted-too` | Not yet enforced automatically in `apps` | `apps` protected-check diff detector + `check-kb` program-file change report | Owner explicitly accepts any change to check scope, exclusions or failure behavior | PR modifying a rule-enforcing check script without owner approval is blocked | [ ] |
| 21 | `ia-system-exceptions-end` | `KEPT_HERE` (expiry <= 90d, auto-expire, workspace-scoped) | `apps` rule-exceptions store + pinned KB evaluator (`exceptionFaults` parity) | Verify no-exception laws and post-hoc second eyes on emergency single-act exception | Exception lacking last day, > 90 days, expired, or against a "no exceptions" law is refused | [ ] |
| 22 | `ia-system-act-once` | Platform-followed (idempotency key + lost-answer reconciliation) | `apps` `run-execution-adapter` fenced attempt + idempotency key | Verify external side-effect reconciliation after crash | Retried merge/publish/send with same idempotency key executes at most once | [ ] |
| 23 | `ia-system-copies` | Platform-followed (reads live rules; keeps review snapshot scoped) | Pinned CLI/core rules projection check replacing `rules.mjs` (`check`) | Never copy private org rules into a public repo; check history before adding guests | Hand-edited `.ia/rules.md`, stale revision copy, or non-guest copy in guest repo is refused | [ ] |

### D. `together.ia` (8 laws — explicitly including `ia-system-fresh-start`)

| # | Law ID | Current `apps` Standing | Target Pinned Evaluator (`cli` / `core` / `apps`) | Residual Human / Critic Duty | Required Negative Test Before `0.7.0` | Parity |
|---:|---|---|---|---|---|---|
| 24 | `ia-system-request` | `KEPT_HERE` (cross-workspace request; 7-day escalation gap + cycle replay fix) | `apps` cycle-safe `requests.ts` (`ask_again` monotonic cycle guard) + 7-day escalation timer | Confirm requester receives only permitted links and hidden-matter phrasing | Stale rev-1 `done` reply replayed after `ask_again` is refused/archived; unrequested cross-workspace start refused | [ ] |
| 25 | `ia-system-hidden-is-missing` | Platform-followed (`scope-gate`, guest isolation, Slack public-only check) | `apps` access/scope gate + Office Context Dock & count projection (`GR01`) | Name hidden workspaces neutrally so group lists reveal nothing | Forbidden vs. missing resource yields identical status/message/counts; hidden neighbor omitted before counts | [ ] |
| 26 | `ia-system-one-leads` | Not yet modeled across multi-workspace plans in `apps` | `apps` cross-workspace dependency graph (cycle check + upstream-change reopen) | Lead workspace validates goal after all parts report revisions | Circular cross-workspace wait refused; edited prerequisite reopens dependent downstream parts | [ ] |
| 27 | `ia-system-owned-when-made` | Platform-followed (owner on every row, org export) | `apps` tenancy boundary + bounded disclosure check + `publish_edition` consent check | Verify explicit terms before accepting or forwarding external material | Forwarding third-party material without matching consent or broken receiver-inaccessible ref is refused | [ ] |
| 28 | **`ia-system-fresh-start`** | **Reconciliation gap:** present in PR #2 `together.ia` and listed under `apps` `rules-and-decisions.md` *"What the platform does not do yet"* (absent from `KEPT_HERE` summary table) | `apps` per-organisation isolated session/token boundary + `plugins/ia` task-pin workspace/org isolation (`IA-CORE-RUN-MISMATCH`) | Confirm agent session resets context on org switch and names the active organisation | Cross-organisation token/pin/memory carryover or unlabelled org switch is refused | [ ] |
| 29 | `ia-system-evidence-stays` | Human / critic review | `apps` bounded disclosure & export filter + `tools/check-identities.mjs` screening | Approve exact excerpt or rebuild case with fictional data before moving lessons | Unconsented raw evidence moving across workspace boundary is refused | [ ] |
| 30 | `ia-system-peoples-data` | Human / critic review | `apps` schema/ingestion guard keeping end-user personal data out of `.ia` records | Verify personal/learner/patient data lives only in app data store (deletable on request) | End-user personal data payload routed into `.ia` record write is refused | [ ] |
| 31 | `ia-system-page-adds-nothing` | Platform-followed (`graph-and-templates` revision fill; Folio `publish_edition` in Wave 4) | `apps` Folio slice renderer + `publish_edition` 5th approval effect | Named editor + second reviewer verify any human rewrite cites underlying records | Derived page mutating source fact, showing revoked/inaccessible record, or publishing without `publish_edition` is refused | [ ] |

## 3. All 8 PR #2 `.mjs` Scripts: Pinned Evaluator Migration Map (`runsCode: false`)

PR #2 bundles 8 `.mjs` scripts under `kits/ia-system/scripts/` and declares `checks.json` (`ia-system-kb-check`). None of these scripts may ship inside `inventarch/ia-system-kit@0.7.0`; each behavior must be replaced by a pinned runner outside the kit archive:

| # | PR #2 Script | Current Behavior in PR #2 | Target Pinned Replacement | Parity Requirement Before Deleting Script | Status |
|---:|---|---|---|---|---|
| 1 | `scripts/check-kb.mjs` | Runs `ia-system-kb-check`: validates KB folder layout (`rules/`, `decisions/`, `handbook/`, `desks/`, `pages/`, `exceptions.ia`), `README.md` 5 required sections & <= 365-day owner review date, plain-line parsing, forbids drafts/open questions/unlisted files/expired exceptions, and prints diff summary against `origin/main`. | Pinned `@inventarch/cli` subcommand or `plugins/ia` core verifier + `apps` KB validator | Every positive & negative fixture in PR #2 `tests/check-kb.test.mjs` passes identically against the pinned evaluator. | [ ] |
| 2 | `scripts/changes.mjs` | Compares working-tree KB against `origin/main` to report every changed rule, decision, right, exception, handbook, page, lock entry, and program file (supporting `ia-system-one-way-in` and `ia-system-check-is-accepted-too`). | Pinned `plugins/ia` / `apps` KB diff reporter | Produces equivalent categorized diff output (including `Who decides` & `Files for programs`) on all `check-kb.test.mjs` diff cases. | [ ] |
| 3 | `scripts/records.mjs` | Plain-line `.ia` record reader, `README.md` section/workspace parser, and 90-day `exceptionFaults` validator (`COUNTS_IN`, expiry, withdrawn status). | `@inventarch/cli` / `@inventarch/language` native parser + `apps` exception validator | Native parser + strict plain-format check catches hidden/multiline smuggling and matches every case in PR #2 `tests/records.test.mjs`. | [ ] |
| 4 | `scripts/rules.mjs` | Projects org rules + group rules + laws + exceptions into `<workspace>/.ia/rules.md` (`copy`, `check`, `show`, `--for-guests`) from `origin/main` of the KB. | Pinned `plugins/ia` core command + `apps` live rules API | `copy`/`check`/`show`/`--for-guests` parity verified against PR #2 `tests/rules.test.mjs`; refuses hand-edited/stale copies and public-repo copies. | [ ] |
| 5 | `scripts/fill.mjs` | Renders the 15 `assets/templates/*.txt` forms (`architects`, `decision`, `desk`, `exception`, `findings`, `group`, `kb`, `kb-checks`, `kit`, `placement`, `request`, `rule`, `rule-ends`, `rules-check`, `workspace`) safely into a workspace without clobbering authored files. | Pinned `@inventarch/cli` template renderer or `plugins/ia` core script | Renders all 15 templates from declared kit data assets without executing code inside the kit; passes PR #2 template tests. | [ ] |
| 6 | `scripts/kits.mjs` | Copies/restores/verifies carried kits under `<workspace>/.ia/kits` against `distribution.json` digests and publisher `releases.json`. | Superseded by `@inventarch/cli` (`ia install`/`ia restore`/`ia kit check`) + `plugins/ia/scripts/kit.mjs` + `apps` `packages/context/src/kits.ts` | Verified offline carry/tamper/version-drift parity with PR #2 `tests/install.test.mjs` and `tests/building-on.test.mjs`. | [ ] |
| 7 | `scripts/release.mjs` | Packs a kit from committed git sources and writes/checks format-2 `releases.json` + immutable `releases/<version>.json` against `origin/main`. | Superseded by `marketplace/tools/kit.mjs pack` + `tools/consistency.py --base` (and `kits` repo release tooling) | Zero kit-local release packer needed; immutable release history verified by repo CI. | [ ] |
| 8 | `scripts/main.mjs` | Git helper (`mainOf`, `baseOf`, `Refusal`) resolving `origin/main` and merge-base file trees safely without network mutation. | Shared helper in `plugins/ia/scripts/lib/` or `apps` git-base service | Preserves fail-closed `Refusal` when `origin/main` is missing or unreadable (never defaults to empty pass). | [ ] |

## 4. Legacy `ia-governance` Retirement Cross-Check (7 Hooks + Ledger Evaluator)

Cutting `ia-system-kit@0.7.0` eventually retires legacy `ia-apps/kits/ia-governance@0.11.0`, which is still live in `ia-infra` (`.ia/governance.json`). Before K8 withdrawal, map or explicitly retire with owner sign-off each legacy hook and evaluator:

| Legacy `ia-governance` Component | Event / Mechanism | Target Disposition | Status |
|---|---|---|---|
| `opal-session-start` (`session.mjs`) | `SessionStart` framework pin + baseline | `plugins/ia` `bootstrap.mjs` + `ia-repo-law` CLI pin check | [ ] |
| `opal-witness-prompt` (`prompt.mjs`) | `UserPromptSubmit` prompt digest & plan witness | `apps` execution/request audit log (or explicit retirement for local CLI) | [ ] |
| `opal-gate-writes` (`pre-tool.mjs`) | `PreToolUse` block writes outside act/learn + approved plan | `apps` proposal/approval gate (`ia-system-people-accept`) + `ia-infra` cutover sign-off | [ ] |
| `opal-guard-ledger` (`pre-tool.mjs`) | `PreToolUse` protect `.ia/ledger/**` | `apps` immutable append-only audit store (retire local file ledger) | [ ] |
| `opal-witness-tools` (`post-tool.mjs`) | `PostToolUse` witness commands & anchor check | `plugins/ia` `method-advise.mjs` + CI gates | [ ] |
| `opal-stop-obligations` (`stop.mjs`) | `Stop` remind to seal or park | `plugins/ia` advisory stop check / `apps` pending-work queue | [ ] |
| `opal-session-end` (CLI hook) | `SessionEnd` close run segment | `apps` run-attempt lifecycle closure | [ ] |
| `evaluate-ledger.mjs` (`checks.json`) | Ledger integrity evaluator | `apps` audit verification + `ia-infra` migration sign-off | [ ] |

## 5. Exit Criteria to Cut `inventarch/ia-system-kit@0.7.0` (`Apache-2.0`)

- [ ] All 31 laws (including `ia-system-fresh-start`) have their evaluator parity or explicit residual human-review ruling and negative test checked off in Section 2.
- [ ] All 8 `.mjs` scripts have pinned CLI/core/`apps` replacements verified in Section 3, so `0.7.0` ships with `runsCode: false` (zero `.mjs` scripts, zero `handlers.json`).
- [ ] `delivery.critique` binding key ownership is resolved without colliding with `inventarch/ia-architecture-kit`.
- [ ] Language compatibility range (`^3.4.0` vs. proven `^3.2.0`) is verified honestly with `ia floor --verify`.
- [ ] Owner approval for `Apache-2.0` cutover is recorded as a `made` `@decision` in `kb` and `marketplace/.ia/src/decisions.ia`.
- [ ] `node tools/check-kit-layering.mjs` passes with `kits/ia-system` bundled under `inventarch/marketplace` at `0.7.0` (never overwriting `0.6.0`).
