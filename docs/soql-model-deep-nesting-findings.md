# SOQL model: deep-nesting findings

Investigation of how `@salesforce/soql-model` and the SOQL builders handle deeply
nested SOQL (subqueries in SELECT, TYPEOF, nested WHERE groups, IN-subqueries,
etc.). Companion to the nested-SOQL plan (`docs/W-25090608-nested-soql-model.md`)
and ADR `docs/adr/0023-soql-builder-recursive-editable-query.md`.

Scope: analysis only. No work items created here.

## Summary

The model's **types are not the problem.** The condition/select/query types in
`packages/soql-model/src/model/model.ts` are genuinely recursive, and
`deserialize(soql)` -> `ModelSerializer.serialize()` round-trips every nested
construct byte-for-byte, including subqueries and TYPEOF.

The problem is that **both builders edit through a flat subset projection** that
carries only `fields / where / orderBy / limit / sObject / allRows /
headerComments`. Everything else is captured as an opaque `UnmodeledSyntax` string
and **dropped the next time the query is serialized from the editable model**.

Deep nesting is therefore one recurring issue, not several independent ones:
complex WHERE groups and subqueries-in-SELECT are the same lossy-projection problem
in different branches of the tree.

## Root cause

1. **Deserialize builds a full tree**, then tags anything the flat editor cannot
   represent as `UnmodeledSyntax` with a specific reason code.
2. **`UnmodeledSyntax` is a cross-cutting intersection type** (`model.ts:278-291`):
   it can stand in for a `SelectExpression`, `Field`, `Condition`, `CompareValue`,
   `With`, `GroupBy`, `Offset`, etc. A nested construct anywhere becomes one opaque
   leaf holding the raw source text.
3. **`SoqlModelUtils.containsUnmodeledSyntax`** (`util.ts:29`) walks the whole tree,
   so any unmodeled leaf taints its entire branch as non-editable.
4. **The editable projection is lossy by construction.** In the Lit adapter,
   `buildQueryModel` (`soqlBuilderModelAdapter.ts:187-229`) rebuilds `select` only
   from `query.fields` as plain `FieldSelectionImpl`, and never reconstructs
   `with`, `groupBy`, `offset`, `bind`, subquery selects, or TYPEOF. The legacy LWC
   path (`soqlUtils.ts`) has the same shape.

### What actually protects correctness today

Not the model — the **UI block**. `soqlBuilderElement.ts:98-102`: any
`unsupportedSyntax` sets `isBlockedByQuery`, which replaces the form with the
"unsupported query" notice. The nested constructs survive only because the form is
disabled while they are present.

**"Edit query anyway" is the trap door.** `NotificationsDismissed`
(`vscodeSoqlBuilderService.ts:392-398`) sets `notificationsDismissed: true` and
unblocks the form. The next edit flows `modifyQuery` -> `publishQuery` ->
`serializeQuery(query)` (rebuilt from the flat projection) and **silently drops**
every unmodeled construct. Same end result on the legacy builder.

## The deep-nesting family

All parse and serialize losslessly in the model; all are flattened to an opaque
`unmodeled` leaf for editing and lost on re-serialize after "edit anyway".

| Construct | Example | Reason code | Captured at |
| --- | --- | --- | --- |
| Subquery in SELECT | `SELECT Id, (SELECT Name FROM Contacts) FROM Account` | `unmodeled:semi-join` | deserializer.ts:576-577 |
| TYPEOF in SELECT | `SELECT TYPEOF What WHEN Account THEN Name END FROM Event` | `unmodeled:type-of` | deserializer.ts:578-579 |
| DISTANCE in SELECT | `SELECT DISTANCE(loc, GEOLOCATION(...), 'mi') FROM ...` | `unmodeled:distance` | deserializer.ts:580-581 |
| Subquery in WHERE IN | `WHERE Id IN (SELECT AccountId FROM Contact)` | `unmodeled:in-semi-join-condition` | deserializer.ts:906 |
| Colon expr in WHERE IN | `WHERE Id IN :ids` | `unmodeled:in-colon-expression-condition` | deserializer.ts:904 |
| Complex WHERE group | `A = 1 AND (B = 2 OR C = 3)`, `NOT ...` | `unmodeled:complex-group` | deserializer.ts:620-625 (see W-25090608) |
| GROUP BY | `GROUP BY StageName` | `unmodeled:group-by` | deserializer.ts:659-662 |
| WITH | `WITH DATA CATEGORY ...` | `unmodeled:with` | deserializer.ts:655-658 |
| OFFSET / BIND | `OFFSET 10`, bind clauses | `unmodeled:offset` / `:bind` | deserializer.ts:671-678 |
| Field / object alias | `SELECT Name n`, `FROM Account a` | `unmodeled:alias` / `:as` | deserializer.ts:566-570, 521-528 |
| Function reference | `SELECT COUNT(Id)` (non-`COUNT()`) | `unmodeled:function-reference` | deserializer.ts:744-746 |

## Notable sub-findings

1. **Subqueries already have a parallel read-only model.** `SelectAnalyzer`
   (`analyzers/selectAnalyzer.ts`) models subqueries as `subTables` for the results
   grid via its own visitor. It is display-only and never feeds the editable query
   model, but it shows nested-query understanding already exists in the package.

2. **The inner SELECT of a subquery is never a nested `Query`.** It is frozen as a
   raw string in one `UnmodeledSyntaxImpl`. Making subqueries editable requires the
   editable domain to carry a recursive nested-query representation, not a string.

3. **The WHERE model work (W-25090608) fixes one row of the table only.** Preserving
   complex WHERE groups as a typed tree is necessary for the WHERE editor but does
   not make subqueries-in-SELECT or IN-subqueries editable.

## Options (not decided)

- **A. Status quo + keep blocking.** Leave nested constructs unmodeled; rely on the
  UI block and accept that "edit anyway" drops them. Lowest cost; current behavior.
  Risk: silent data loss once notifications are dismissed.
- **B. Preserve-on-passthrough.** Even when unmodeled, round-trip the original
  source for untouched branches so "edit anyway" edits to other clauses do not drop
  nested constructs. Medium cost; no new editing, but removes the silent-loss trap.
- **C. Typed nested `Query` in the editable domain.** Model subqueries (SELECT and
  WHERE IN) and TYPEOF as first-class recursive nodes the builder can edit. Highest
  cost; the real "deep nesting editable" outcome. Large change to both the domain
  schema and both adapters; UI work beyond that.

**Decision: option C** (recorded in ADR 0023, scoped into W-25090608). The editable
domain becomes recursive and nested constructs become typed editable nodes;
option B (preserve-on-passthrough) is folded in as the safety phase for any branch
not yet fully editable. See `docs/W-25090608-nested-soql-model.md` for phasing.

## Backward-compatibility note

The model is shared by the legacy LWC builder and the new Lit builder. Any change
to `deserialize` default behavior or to `SoqlModelUtils` contracts must preserve
the legacy builder (see the opt-in approach in `docs/W-25090608-nested-soql-model.md`:
default `deserialize` stays byte-identical; new behavior is opt-in).
