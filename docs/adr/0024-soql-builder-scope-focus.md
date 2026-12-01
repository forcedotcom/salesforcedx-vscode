# Scope-tree focus for the SOQL structured editor

The SOQL structured editor edits **one scope at a time** instead of rendering the
whole recursive query as a single editable surface. A scope is a contiguous,
model-identified region with one editing contract (field list, single select item,
conjunction group, single condition, ORDER BY, LIMIT, subquery). The model declares
scope boundaries and kinds; the UI maps a scope kind to a constrained editor and
provides drill-in focus (breadcrumb) to move between scopes. This keeps each editor
simple and testable, which is where the structured editor's value is highest, and
contains complex constructs (functions, dotted paths, nested SELECT, mixed WHERE) at
scope boundaries rather than inside one editor.

## Context

Structured editing is most useful where the region's rules are few and uniform —
fields and a single filter condition. It degrades as expressive freedom grows. A
complex WHERE clause is only tractable when split into conjunction groups, where
"all conjunctions in a group are identical" is a simple, enforceable rule. The same
pattern holds elsewhere: a field list is simple, but a single select item may be an
sobject field, a dotted relationship path, a function call, or a subquery. These are
the points where one scope ends and a narrower scope begins.

The recursive model (`docs/W-25090608-nested-soql-model.md`, ADR 0023) already
produces the nested tree. The remaining decision is how the UI presents it.

## Scopes

| Scope | Constraint | Editor |
| --- | --- | --- |
| Field list | flat list of select items | chips/rows |
| Select item | one of: field, dotted path, function, subquery | item-specific |
| Conjunction group | all conjunctions identical (AND *or* OR) | rows + 1 AND/OR control |
| Condition | field + operator + value | filter row |
| ORDER BY / LIMIT | flat, few rules | existing controls |
| Subquery | itself a query = nested scope tree | same editor, re-rooted |

A scope the editor cannot structure yet (DISTANCE, GROUP BY, colon binds, unmodeled
function) renders as a **read-only chip showing its source text**, editable only as
raw text, never silently dropped (preserve-on-passthrough, ADR 0023 / Phase 6).

## Focus

Primary: **drill-in / breadcrumb**. The editor renders the current scope fully
structured and renders child scopes as compact summaries with an edit affordance;
selecting one re-roots the structured editor at that child. A subquery is a
breadcrumb hop into a fresh query editor using the same components, re-rooted — this
is how the recursive model pays off without a recursive *UI* that shows everything at
once.

```
Account ▸ WHERE ▸ (group) ▸ Name LIKE 'A%'
```

Secondary (shallow nesting): **summary + inline expand** — a child scope renders as a
single summary line that expands in place into its structured editor, collapsing
siblings. Drill-in scales better for deep nesting.

## Considered Options

- **One recursive editable surface for the whole query.** Rejected: the recursive
  WHERE editor already showed that rendering an entire nested tree as one editable
  surface is confusing (per-pair conjunction controls implied invalid mixed groups)
  and does not scale to functions, dotted paths, and subqueries.
- **Per-construct bespoke editors with no shared navigation.** Rejected: multiplies
  UI surface and re-derives the same "edit a constrained region, descend into a
  nested one" pattern per construct.
- **UI-inferred scope boundaries.** Faster to prototype, but re-introduces SOQL
  semantics into the UI. Rejected to keep semantics model-owned (see Consequences).

## Consequences

- **Scopes are model-declared.** `soql-model` exposes each editable region with a
  kind and source range; the UI maps kind → editor. A scope address and a diagnostic
  target are nearly the same address, so this shares the vocabulary of the
  model-owned diagnostics follow-up (`docs/W-25090608-nested-soql-model.md`). The UI
  holds no SOQL semantics.
- Each scope editor stays independently simple and testable; the existing
  field/filter/order/limit editors are scope editors already.
- Deep nesting degrades gracefully: beyond editor-enforced depth, or for an
  unstructured kind, a scope falls back to preserved source text rather than failing.
- Editor-enforced limits (e.g. nested-subquery depth) live in the UI scope
  navigation, not the parser/model; imported over-limit queries stay preserved.
