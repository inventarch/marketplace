# Local kit predicate assessment

REQ-KACI-01 defines eight predicates over local data. The development profile `kaci-01/v1` gives them an executable encoding. The public semantics belong to `ia-authoring-record` and the evaluator and fixture harness belong to `ia-authoring-exec` in the frozen contract design. The repository harness produces development evidence for this requirement. Release acceptance requires the independent approvals, runner and consumer checks in [the frozen context](context.md).

Run `node tools/kit-contract/predicate.mjs rule.json observations.json` with two local UTF-8 JSON files. Module callers can pass the same decoded texts to `evaluatePredicate(ruleText, observationsText)`. The caller supplies the rule from its selected policy and the observation bundle from its authorized local capture. The evaluator uses only these inputs. The bundle cannot select the rule, profile or predicate. Each assessment prints one JSON result. Exit 0 means `satisfied`, 1 means `violated`, and 2 means `unresolved`. An unresolved result includes an `input` array locating the operand, document or selected scope member requiring attention.

For example, a rule can require a record to exist.

```json
{"profile":"kaci-01/v1","predicate":"required-presence","scope":"example","collection":"records","item":"catalogue/kit"}
```

The corresponding observation can establish that the scope was read completely and the required record was present.

```json
{"scopes":{"example":{"complete":true,"records":["catalogue/kit"]}}}
```

A named scope must contain the literal boolean `complete: true`. Its maps use exact, case-sensitive own keys. A missing selected field or reference value is unresolved. A present reference to an identity absent from a complete target inventory violates. An explicit empty collection is observable. All required inputs must be readable and valid before the checker returns a boolean verdict, including when one composition member already fails.

Every collection is a set represented by an array of distinct values. Exact names and selectors are nonempty strings interpreted as data. Scalars are JSON strings, booleans, null and integers from −9007199254740991 through 9007199254740991. Numeric operands and observed scalar values require an integer token without a decimal point or exponent, so conversion cannot round a fractional value into the accepted range. Different scalar types compare unequal. Unsupported operands, duplicate object keys, malformed values, unknown rule keys and unknown profile versions resolve to `unresolved`.

| Predicate | Rule operands | Observed condition |
| --- | --- | --- |
| `field-equality` | `field`, scalar `expected` | `fields[field]` equals the typed value. |
| `identifier-pattern` | `field`, `pattern` | The observed string matches `lower-kebab` in full. Its first segment starts with an ASCII lowercase letter. Following characters are ASCII lowercase letters and digits, with single hyphens between nonempty segments. |
| `membership` | `field`, scalar set `allowed` | The typed field value is in the finite set. |
| `cardinality` | `collection`, `min`, `max` | The count of distinct names falls within inclusive nonnegative safe integer bounds. Collections are `records`, `assets`, `systems`, `sources` and `targets`. |
| `required-presence` | `collection`, `item` | The exact name is in the selected `records` or `assets` inventory. |
| `forbidden-presence` | `collection`, `item` | The exact name is absent from the selected `records` or `assets` inventory. |
| `reference` | `name`, `target` | `references[name]` equals the expected identity and that identity occurs in `targets` in this scope. |
| `composition` | name sets `systems`, `sources` | Both required sets are subsets of the corresponding observed inventories. Every value in the scope's `references` map occurs in its `targets`. |

The fixture file `tests/fixtures/kit-contract/predicates-v1.json` contains the 32 individually identified scenarios with literal expected results. Its content type is `application/json`. The test harness pins its normalized UTF-8 digest separately and compares the case identities to the frozen requirement. Run `node --test tests/kit-contract-predicate.test.mjs` to execute those cases and boundary controls. Changes to these expectations require independent review.

Authored by InventArch.
