# Scope-tree focus for the SOQL structured editor

The SOQL structured editor edits **one scope at a time** instead of rendering the
whole recursive query as a single editable surface. A scope is a contiguous,
model-identified region with one editing contract (field list, single select item,
conjunction group, single condition, ORDER BY, LIMIT, subquery). The model declares
scope boundaries and kinds; the UI maps a scope kind to a constrained editor.
Navigation uses the **scope-formatted query itself** as a read-only, clickable map:
each model-declared scope span loads its editor. This keeps each editor simple and
testable, which is where the structured editor's value is highest, and contains
complex constructs (functions, dotted paths, nested SELECT, mixed WHERE) at scope
boundaries rather than inside one editor.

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

Primary: **the scope-formatted query is the navigator.** The model serializes the
query to a canonical, scope-aligned layout (one scope per line/indent level). The UI
renders that text read-only and decorates each model-declared scope span as a
clickable region. Clicking a span resolves to its scope and loads the matching
constrained editor; innermost span wins, breadcrumb climbs out. The text is a pure
model projection, never an editable buffer.

```
SELECT
  Id,
  Name,
  (SELECT LastName FROM Contacts)      ← select-item (subquery) scope
FROM Account
WHERE
  Name LIKE 'A%'                       ← condition scope
  AND (                                ← explicit group scope
    Industry = 'Tech'
    OR Industry = 'Media'
  )
```

Breadcrumb remains for climbing out of a focused scope:

```
Account ▸ WHERE ▸ (group) ▸ Name LIKE 'A%'
```

### Write path

The scope-formatted text is **read-only**; structured editors are the **sole write
path**. Edits never flow text → parse. They flow:

```
click span → focus scope → structured editor → model mutation → re-serialize → re-render
```

Re-serialization reproduces the canonical layout deterministically, so a focused
**logical scope address** (e.g. `where.group[0].condition[1]`) re-highlights after a
mutation without persistent span IDs.

### Write-back to the `.soql` file

The canonical scope-formatted serialization is what is written back to the source
`.soql` file. The builder does not preserve the user's original byte formatting on
save; adopting the scope-aligned canonical form is accepted. This keeps one
serializer for both the in-builder navigator and the file, so the navigator always
matches what will be saved.

## Editing: insert, delete, reorder

Navigation selects; the structured editor mutates. Adding a field, inserting a
subquery into the field list, adding a condition, or nesting a conjunction are
**structured-editor** actions, never navigator actions. The navigator stays
read-only (it has no place to express "add here" — a scope is a span, an insertion
is a gap between spans).

### Reroot to the editable container

Focusing a **leaf** scope reroots the editor to that leaf's **nearest editable
container**, not the leaf itself:

| Focused leaf | Editor reroots to |
| --- | --- |
| select item (field) | field list |
| condition | conjunction group |

The container is the editing unit — it owns its children's order and the valid
gaps between them. The model exposes `editableContainer(address)`; the UI never
decides what the container is. After any edit the editor **re-resolves its reroot
target against the new query**, since addresses downstream of an edit shift
(`selectItem 1` → `selectItem 2`).

### Insertion points are their own address space

A scope address identifies a region that exists; an **insertion point** identifies
a gap where something may go ("after item 0", "append", "add member"). The model
enumerates them — `insertionPoints(query, address)` — independently of existing
scopes, so a gap exists even where no child scope does yet (first field of an empty
SELECT, first condition of an empty WHERE). What is legal at a gap is also
model-owned: `insertableKinds(query, point)` (field list → field | subquery;
conjunction group → condition | nested group). The UI renders the add menu from
this list; it never hardcodes what may go where.

### Model owns the edit result

Edits flow through the model and return a new `Query` or a typed rejection:

```
applyInsert / applyDelete / applyMove(query, …) → Query | rejection
```

- **Delete carries structural consequences.** Removing one operand of `A AND B`
  collapses to `B` (no dangling `AND`); removing a nested group's sole member
  collapses the group; removing the last field is rejected. These rules are
  model-owned, not UI-inferred.
- **Reorder is a first-class verb.** Field and condition order are significant in
  SOQL, so `applyMove` ships alongside insert/delete rather than being retrofitted.
- **Mixed-operator inserts that would re-associate boolean logic are rejected.**
  Inserting an `OR` operand into an `AND` group (which would force
  `A AND B` → `A AND (B OR C)` or `(A AND B) OR C`, ambiguous) returns a typed
  rejection. The model never silently re-groups. The UI responds by offering an
  explicit "add nested group" action; the editor omits the illegal direct option so
  the rejection is a guard rail, rarely hit.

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
- **Editable formatted text (text → parse write path).** Rejected: couples the UI to
  per-keystroke reparse and re-derives semantics from text. The formatted text is a
  read-only projection; structured editors are the sole write path.
- **Inline insert/delete affordances in the navigator.** Rejected: makes the
  read-only navigator a writable surface and splits the write path. Insertion/deletion
  live in the rerooted structured editor; the navigator only selects.
- **UI-inferred insertion legality / deletion collapse.** Rejected for the same
  reason as UI-inferred scope boundaries: it re-introduces SOQL semantics into the UI.
  Insertion points, insertable kinds, deletion consequences, and mixed-operator
  rejection are model-owned.
- **Silently re-group mixed-operator inserts.** Rejected: re-associating boolean
  logic without the user's intent is ambiguous and surprising. The model rejects;
  the UI guides the user to an explicit nested group.
- **Preserve the user's original file formatting on save.** Rejected for this
  feature: the builder writes back the canonical scope-formatted serialization, so one
  serializer drives both the navigator and the file. Accepting the reformat is a
  deliberate trade for navigator/file consistency.

## Consequences

- **Scopes are model-declared.** `soql-model` exposes each editable region with a
  kind and source range; the UI maps kind → editor. A scope address and a diagnostic
  target are nearly the same address, so this shares the vocabulary of the
  model-owned diagnostics follow-up (`docs/W-25090608-nested-soql-model.md`). The UI
  holds no SOQL semantics.
- Each scope editor stays independently simple and testable; the existing
  field/filter/order/limit editors are scope editors already.
- **Editing is a model-owned surface.** `soql-model` gains `editableContainer`,
  `insertionPoints`, `insertableKinds`, and `applyInsert` / `applyDelete` /
  `applyMove` (returning a new `Query` or a typed rejection). Insertion points are a
  distinct address space from scopes. The UI holds no insertion/deletion semantics.
- **Sequencing.** The edit surface lands in stages: (a) read-only enumeration
  (`editableContainer`, `insertionPoints`, `insertableKinds`) with tests; (b) the
  mutating verbs with legality/collapse rules and tests; (c) the scope-aware editor
  rerooting and add/remove/reorder affordances, which depend on (a) and (b).
- **One serializer, two consumers.** The canonical scope-formatted serializer drives
  both the in-builder navigator and the `.soql` write-back, so saved files adopt the
  scope-aligned layout and may differ from the user's original formatting. Spans the
  navigator decorates are the same offsets saved to disk.
- Diagnostics overlay the navigator: a diagnostic's scope address is a formatted span,
  rendered as an inline marker on the same read-only text.
- Deep nesting degrades gracefully: beyond editor-enforced depth, or for an
  unstructured kind, a scope falls back to preserved source text rather than failing.
- Editor-enforced limits (e.g. nested-subquery depth) live in the UI scope
  navigation, not the parser/model; imported over-limit queries stay preserved.
