# IA Design Base Kit (`inventarch/ia-design-base-kit`)

Public `Apache-2.0` base kit for Atomic Design component hierarchies, design-pattern code lowering, and declarative `ia.ui.template/1` (`profile structured-v1`) `@template` presentation views. It declares `design-base-system` (`0.1.0`), its uniform steward (`@agent design-base-system-steward`) and stewardship mandate (`@mandate design-base-system-stewardship`), six canonical schemas (`@design-token`, `@level`, `@part`, `@slot`, `@pattern`, `@recipe`) without colliding with floor `@template`, authoring guidance, atomic composition, semantic-token and `ia.ui.template/1` laws and placement conventions, two plain four-phase offline procedures (`@capability design-base` and `@capability design-template`), and the offline `check-design-patterns` verifier.

## Minted Vocabulary

- `@design-token` — primitive, semantic, or component visual token (`token.name`, `token.tier`, `token.category`, optional `token.css-var`, `token.classes`, `token.value`, `token.modes`, and `token.standing`).
- `@level` — ranked Atomic Design stage (`level.rank`, `level.stage` in `[atom, molecule, organism, page-template, page]`, and `level.title`).
- `@part` — reusable UI component or template part (`part.name`, `part.level`, optional `part.composes`, `part.slots`, `part.tokens`, `part.variants`, `part.figma-names`, `part.code-export`, `part.because`, and `part.standing`).
- `@slot` — named composition slot owned by a `@part` (`slot.name`, `slot.part`, optional `slot.accepts` and `slot.required`).
- `@pattern` — structural arrangement of design nodes yielding a `@part` or `@level` (`pattern.name`, `pattern.yields`, `pattern.matches`, optional `pattern.slots`, `pattern.recipe`, `pattern.because`, `pattern.evidence`, and `pattern.standing`).
- `@recipe` — code-lowering specification for a `@part` (`recipe.name`, `recipe.part`, `recipe.target`, `recipe.mode` in `[use, adapt, compose, define]`, optional `recipe.template`, `recipe.props`, optional `recipe.variants`, `recipe.overrides`, `recipe.gap`, `recipe.classes`, `recipe.output`, and `recipe.standing`).

See [assets/design-vocabulary.md](assets/design-vocabulary.md) for the atomic composition rules, pattern-language grammar, recipe mode matrix, `ia.ui.template/1` structured-v1 `@template` presentation rules, and offline checker invariants.

## Declarative Presentation Rules (`ia.ui.template/1`)

- `@law design-ui-template-no-raw-code` — requires structured-v1 `@template` records (`ia.ui.template/1`, eight closed Slice 1 arrangements, explicit `origin`/`availability`/`standing` axes, host-side `Position` field resolution) and forbids raw agent-authored HTML, CSS, JavaScript, script elements, arbitrary embeds, or ad-hoc markup injection.
- `@law design-ui-template-semantic-tokens-only` — requires declarative semantic Instrument tokens (`surface`, `accent`, `status`, `typography`, `density`) and refuses hardcoded light/dark colours, raw colour literals, inline styles, or custom CSS.
- `@convention design-ui-template-authoring-guide`, `@convention design-ui-template-placement-discipline`, and `@convention design-ui-template-responsive-and-theme-hygiene` — guide `conversation-inline` vs `inspector-card` vs `folio-page` placement discipline, compact single-purpose inline views without nested scroll traps, and narrow-viewport responsiveness.

## Plain Offline Procedures (`bindings.json`, `delivery.json`)

- `delivery.design-base` -> `design-base` (declared whole in `delivery.json`): a four-phase (`orient`, `plan`, `act`, `learn`) plain procedure for authoring, revising and verifying `@design-token`, `@level`, `@part`, `@slot`, `@pattern` and `@recipe` records offline, attaching both `design-check-validate` and `check-design-patterns`.
- `delivery.design-template` -> `design-template` (declared whole in `delivery.json`): a four-phase (`orient`, `plan`, `act`, `learn`) plain procedure for designing, authoring and verifying declarative `ia.ui.template/1` (`profile structured-v1`) `@template` presentation views offline against placement, semantic-token, responsiveness and no-raw-code rules.

## Compatibility Rule

No workspace may compose another system that mints `design-token`, `level`, `part`, `slot`, `pattern`, or `recipe`. Knowledge bases and application repositories stand on `inventarch/ia-design-base-kit` (and optionally `inventarch/ia-approval-kit` for cryptographic seals) to validate atomic UI structures, patterns, recipes offline with `@inventarch/cli@3.13.0` and `inventarch/language` (`^3.0.0`, locked at `3.2.0`).

## Reviewing a host template offline

Copy [the example](assets/ui-template.example.json) to the path named by `template.resource`. Check the file against the [JSON Schema](assets/ui-template.schema.json) for the eight arrangements and allowed token values. The application host renders `ia.ui.template/1`. CLI 3.13.0 uses a different format, `ia.structured-template.v1`, for its `structured-v1` renderer.

Neither declared check opens `template.resource`. Report both template laws as **not checked by a tool**. Open the file and fail review if it is missing, unreadable or outside the schema. Record a separate manual verdict for each law. Inspect free text for markup, scripts and styles, and check for literal colours even in schema-valid strings. Verify layout in the host before claiming responsive behaviour.

## Declared Checks (`checks.json`)

- `design-check-validate`: runs `ia validate --json` in the workspace through the resolved CLI.
- `check-design-patterns`: runs `scripts/check-design-patterns.mjs` offline over the workspace's admitted records.

## License

Apache-2.0.

## Review result

The native `@template ia-design-base-result` supplies a draft scaffold. Use a safe local name and review the rendered result before any separate write or delivery.
