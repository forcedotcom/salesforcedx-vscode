# Recursive editable query model for nested SOQL (W-25090608)

Plan to make the SOQL builder's editable domain a **recursive tree** so nested
constructs — complex WHERE groups, subqueries in SELECT, WHERE `IN (SELECT ...)`,
and TYPEOF — are typed editable nodes instead of opaque `UnmodeledSyntax` strings
that are silently dropped on re-serialize.

- **Decision:** `docs/adr/0023-soql-builder-recursive-editable-query.md`
- **Findings:** `docs/soql-model-deep-nesting-findings.md`

This story (W-25090608, epic item 9.5) is the model + editable-domain prerequisite
that gates the WHERE editor migration (W-23928689, epic item 10) and later nested
builder work.

## Problem

`@salesforce/soql-model` types are already a correct recursive tree and
`deserialize(soql)` -> `ModelSerializer.serialize()` round-trips every nested
construct losslessly. The loss is in the **editable projection**, not the model:

- Both builders edit through a flat subset (`fields / where / orderBy / limit /
  sObject / allRows / headerComments`). Everything else is captured as an opaque
  `UnmodeledSyntax` string.
- `buildQueryModel` (`soqlBuilderModelAdapter.ts:187-229`) rebuilds `select` only
  from `query.fields` as plain `FieldSelectionImpl`; it never reconstructs
  subqueries, TYPEOF, `with`, `groupBy`, `offset`, or `bind`. The legacy
  `soqlUtils.ts` has the same shape.
- Correctness today is protected only by the UI block
  (`soqlBuilderElement.ts:98-102`); **"edit query anyway"** unblocks the form and
  the next `serializeQuery` drops the unmodeled constructs (silent data loss).

See `docs/soql-model-deep-nesting-findings.md` for the full construct table and
source locations.

## The regression risk (shared `deserialize`)

`deserialize` is shared by the legacy LWC builder and the new Lit builder, so any
change hits both. The old builder depends on the current gating in coupled ways:

1. `soqlUtils.ts:69` calls `simpleGroupToArray(conditionsObj)`, which **throws**
   `'not simple group'` on a non-simple tree. Today it never sees one because the
   deserializer gate pre-converts complex groups to a single `unmodeled` node.
2. `soqlUtils.ts:98-108` populates `unsupported` by scanning for
   `containsUnmodeledSyntax`. A real typed tree has no unmodeled nodes, so the
   existing "unsupported syntax" banner would **silently disappear**.

Pinned by `soqlUtils.test.ts:189-194` and `deserializer.test.ts`
`conditionComplex`/`conditionNot`.

**Decision: all richer deserialization is opt-in.** `deserialize(soql)` with no
options stays byte-identical (gated, flat-friendly); the new builder passes an
explicit options object to get typed WHERE trees and typed nested queries. The old
builder's call site is unchanged, so it is structurally incapable of regressing,
and all existing model/old-builder tests stay green without edits.

## Design constraints (carry forward)

- `@salesforce/soql-model` is the validation authority; presentation must not
  reimplement SOQL validation.
- Parsed casing is preserved untouched.
- Recoverable serialization/editor errors must not reset the UI.
- The legacy LWC builder (`modules/querybuilder`) must keep working unchanged in
  behavior; it is being replaced, not extended.
- `soql-common` must never import `soql-model` (ADR 0020).
- Recursion is bounded by SOQL's own subquery nesting limits; beyond what the UI
  supports, degrade to preserved-but-unsupported rather than dropping syntax.

## Approach

Keep the model types as-is. Make richer deserialization **opt-in** via a single
options object. Replace the flat editable domain with a recursive `Schema.suspend`
tree whose WHERE and SELECT nodes can themselves carry nested queries. Make both
adapters map tree <-> model recursively; the old builder stays on the flat/gated
path.

```
deserialize(soqlSyntax: string, options?: {
  preserveComplexWhereGroups?: boolean;  // typed WHERE tree (AND/OR, NOT, parens)
  preserveNestedSelectExpressions?: boolean; // typed subqueries and TYPEOF SELECT expressions
})
```

### Phase 1 — Opt-in WHERE tree (`soql-model`)

Thread `preserveComplexWhereGroups` to the `QueryListener`. In
`enterSoqlWhereClause`, keep the `isSimpleGroup` gate only when the flag is
absent/false (default). When set, keep the real condition the listener already
built (`exprsToCondition`/`exprToCondition` already produce it). `REASON_UNMODELED_COMPLEXGROUP`
is still emitted by the default path.

Tests: existing `conditionComplex`/`conditionNot` stay green (default untouched);
new describe block on the opt-in path asserts real `andOr`/`nested`/`not` trees and
byte-stable round-trip.

### Phase 2 — Non-throwing projection helper (`soql-model`)

Add `SoqlModelUtils.tryToSimpleGroup(condition): { conditions, andOr? } | undefined`
— a non-throwing wrapper over `isSimpleGroup` + `simpleGroupToArray`. Purely
additive; existing contracts unchanged. The new adapter uses it to decide
editability.

### Phase 3 — Opt-in typed nested SELECT expressions (`soql-model`)

Thread `preserveNestedSelectExpressions` to the listener. Today subqueries and TYPEOF are
captured as `UnmodeledSyntax` at `deserializer.ts:576-581` (SELECT) and `:906`
(WHERE `IN (SELECT ...)`). When the flag is set:

- Model a subquery SELECT expression as a typed node holding a nested `Query`
  (recurse via the existing `enterSoqlInnerQuery` path rather than snapshotting the
  source string).
- Model WHERE `IN (SELECT ...)` as a typed condition holding a nested `Query`.
- Model TYPEOF as a typed polymorphic selection (`operand`, `WHEN` branches,
  optional `ELSE`) rather than an opaque `unmodeled:type-of` leaf.

Default path keeps emitting the existing `unmodeled:semi-join` / `:type-of` /
`:in-semi-join-condition` reasons, so the old builder is unaffected.

Model types: the recursive `Query`/`Condition`/`SelectExpression` types already
support this shape; add concrete impls (e.g. a subquery select expression and an
IN-subquery condition) only where a typed node does not yet exist. Serialization is
the straightforward half — nested `Query.toSoqlSyntax` already works.

### Phase 4 — Recursive editable domain (`soql-builder-ui` `domain.ts`)

Replace the flat `SoqlBuilderQuery` with a recursive schema via `Schema.suspend`:

```
WhereNode =
  | { kind: 'fieldCompare' | 'includes' | 'inList', ... }   // existing leaf fields
  | { kind: 'inSubquery', field, operator, query: SoqlBuilderQuery }
  | { kind: 'andOr', andOr: 'AND' | 'OR', left: WhereNode, right: WhereNode }
  | { kind: 'not', condition: WhereNode }
  | { kind: 'nested', condition: WhereNode }                 // parentheses

SelectItem =
  | { kind: 'field', fieldName }                             // existing
  | { kind: 'subquery', query: SoqlBuilderQuery }            // nested SELECT
  | { kind: 'unsupported', soql, reason }                    // preserved passthrough

SoqlBuilderQuery = { select: SelectItem[], where?: WhereNode, ... }  // recursive
```

Keep leaf shapes identical to today's `SoqlWhereConditionSchema.condition` so
existing row controls reuse unchanged. Empty WHERE = absent root node (preserves
"Add-only" empty state). Replace index-based WHERE actions with path-addressed tree
actions (`WhereNodeUpserted { path, node }`, `WhereNodeRemoved { path }`,
`WhereConjunctionChanged { path, andOr }`, plus group/paren/NOT and subquery
insert-remove). Default two flat conditions to `AND` unless the user chose `OR`, at
the relevant boundary rather than globally.

### Phase 5 — Recursive adapter (`soqlBuilderModelAdapter.ts`)

Call `deserialize(statement, { preserveComplexWhereGroups: true,
  preserveNestedSelectExpressions: true })`. Replace `simpleGroupToArray`/`arrayToSimpleGroup`
with direct recursive mapping both directions:

- `conditionFromModel` / `conditionToModel`: recurse `AndOrConditionImpl`,
  `NestedConditionImpl`, `NotConditionImpl`, IN-subquery, and leaves.
- `selectFromModel` / `selectToModel`: recurse subquery select expressions into
  nested `SoqlBuilderQuery` and back.
- Remaining leaf-level `unmodeled` nodes surface through `unsupportedSyntax` and
  render as preserved-but-non-editable items (Phase 6).

Only the new adapter opts in; the old `soqlUtils.ts` keeps calling
`deserialize(soql)` (gated, flat).

### Phase 6 — Preserve-on-passthrough (no silent loss)

For any branch still unmodeled (DISTANCE, colon binds, GROUP BY, WITH, OFFSET),
carry the original source text on the editable node and
re-emit it unchanged on serialize, so editing other clauses never drops it. This
removes the "edit query anyway" silent-loss trap even where full editing is not yet
implemented.

### Phase 7 — UI (`soqlWhereElement.ts` + SELECT/subquery UI)

Render each **scope** with its own constrained editor (ADR 0024): field list, select
item, conjunction group, condition, ORDER BY, LIMIT, subquery. A conjunction group
enforces one shared AND/OR. Navigation uses the model's canonical scope-formatted
serialization as a read-only clickable map: each scope span loads its editor; a nested
group or subquery is a child scope reached by clicking in. Structured editors are the
sole write path, and the same serializer writes back to the `.soql` file. Remove the
temporary `WhereDraftDiagnostic` telemetry after editor interaction is verified
(`domain.ts`, `telemetry/index.ts`, host spans).

### Follow-up — Model-owned editable diagnostics

Expose structured diagnostics from `soql-model`; do not derive SOQL semantics in
the UI. A diagnostic identifies severity, message, source range, and a stable
model target (WHERE condition part, WHERE group, FROM, LIMIT, or ORDER BY item).

The model owns implicit-root versus explicit-parenthesized group semantics,
including Salesforce's requirement that mixed `AND`/`OR` operators use an
explicit nested group. The UI maps a supplied target to a control/row for inline
feedback; diagnostics without a safe target retain the blocking notice.

A diagnostic target and a **scope** address (ADR 0024) share one vocabulary: the
model declares editable scope boundaries/kinds, and diagnostics point at the same
addresses. Define them together so the UI resolves both through one map.

## Sequencing

1. Phase 1 opt-in WHERE flag + model tests.
2. Phase 2 additive `tryToSimpleGroup`.
3. Phase 3 opt-in nested-query model + tests.
4. Phase 4 recursive domain schema + actions.
5. Phase 5 recursive adapter.
6. Phase 6 preserve-on-passthrough.
7. Phase 7 UI (separate slice).

Phases 1-3 are pure additions with zero user-visible change in either builder.
Phase 6 is shippable on its own as a safety fix against silent loss. Phases 4-5, 7
progressively light up editing in the new builder only.

## Old editor: no-regression guarantees

- `deserialize(soql)` with no options is byte-identical before and after — the old
  builder's single call site (`soqlUtils.ts:38`) is unchanged.
- `simpleGroupToArray`/`arrayToSimpleGroup`/`isSimpleGroup` contracts are unchanged;
  the old builder uses them on gated/simple input only, so they never throw.
- The existing `unmodeled:*` reasons are still emitted by the default path, so the
  old builder's `unsupported` banner behavior is preserved.
- Existing `deserializer.test.ts` (`conditionComplex`, `conditionNot`, semi-join,
  type-of) and `soqlUtils.test.ts` (`catches unsupported syntax in where`) pass
  **without edits** — treat any change to them as a red flag that the old path was
  touched.

## Verification

- `soql-model`: existing tests stay green unchanged (proves old path intact); new
  opt-in describe blocks assert WHERE-tree and nested-query shapes + byte-stable
  round-trip.
- `salesforcedx-vscode-soql`: `soqlUtils.test.ts` passes unchanged; new adapter
  unit tests for recursive map both directions (WHERE + subqueries).
- `soql-builder-ui`: browser tests for tree/subquery render + edit (Phase 7).
- Manual old-editor smoke test: open `(A AND B) OR C`, `NOT field = 5`,
  `SELECT Id, (SELECT Name FROM Contacts) FROM Account`, and
  `WHERE Id IN (SELECT AccountId FROM Contact)` in the legacy builder; confirm the
  existing "unsupported syntax" notice still shows and the query is preserved on
  save.
- Local migration via `dist-migration` overlay (not VSIX); rebuild and fully
  restart **Launch SOQL Lit Migration**.

## Backward compatibility

- `deserialize` gains an optional options object; the existing single-arg signature
  and output are unchanged.
- All existing `unmodeled:*` reason codes stay exported and still emitted by the
  default path — no deprecation in this work.
- `simpleGroupToArray`/`arrayToSimpleGroup`/`isSimpleGroup` keep their exact
  contracts; `tryToSimpleGroup` is added alongside them.
- Model types are unchanged in shape; new concrete impls are additive.
