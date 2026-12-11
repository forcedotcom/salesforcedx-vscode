# Lit structured projection for the SOQL builder

The Lit SOQL builder renders a source-like, recursive projection of the typed query
model. It is not a text editor: all changes dispatch typed actions, mutate the
addressed `@salesforce/soql-model` AST scope, serialize the result, and re-project
it. This preserves nested query structure while giving each supported clause a
focused semantic editor.

## Decisions

- **AST/model-backed reads and writes only.** No DOM/source slicing or text-derived
  mutation. `SoqlStructuredQuery` is a projection; `SoqlScopeAddress`, model scope
  resolution, and scoped replacement identify the mutation target.
- **Always send a scope address for structured mutations.** Root is `[]`, not an
  omitted address. This selects the scoped AST write path and prevents root actions
  from falling back to flattened legacy state that can discard nested `SELECT`
  expressions.
- **Recursive query projection.** Root and child relationship subqueries use the
  same clause grammar and controls, with indentation and depth color as view-only
  context. A mutation is limited to its addressed query scope.
- **One clause-row grammar.** Expanded and collapsed `SELECT`, `FROM`, `WHERE`,
  `ORDER BY`, and `LIMIT` use label, content, then optional actions within a shared,
  vertically centered row boundary. Collapse changes presentation only; it does not
  change the AST.
- **Source-like tokens, semantic controls.** Rendered fields, predicates, sort
  tokens, and clauses describe the current SOQL structure. Their controls operate on
  typed concepts—field, operator, literal, ordering, conjunction—not source ranges.
- **Foreground editors, stable clause anchors.** Pickers/editors are overlays owned
  by stable clause containers, positioned after the affected projection. They must
  not travel with wrapping tokens or obscure tokens whose updates users need to see.
  `SELECT` fields anchor under `SELECT`; `ORDER BY` and `WHERE` editors anchor under
  their clauses; `FROM` and `LIMIT` already do the same. Normal-flow controls such
  as a subquery chooser do not need an overlay.
- **Start empty with one meaningful action.** An exactly empty `.soql` document
  renders a root `FROM` object picker. Field editing and query-level additions remain
  unavailable until an sObject is chosen; selecting it is a typed root `ObjectSelected`
  mutation that creates the first valid query model.
- **WHERE is a typed expression tree.** Field/operator/value changes, `AND`, `OR`,
  `NOT`, and parentheses edit typed nodes. Precedence is `NOT` → `AND` → `OR`.
  Date/DateTime assistance produces SOQL literals. Cancelling a draft must not
  mutate the model.
- **Unsupported syntax is preserved, not approximated.** A source construct without
  a supported typed editor remains visible/read-only rather than being silently
  rewritten or dropped.

## Current supported boundary

- `SELECT` simple fields and parent-to-child relationship subqueries
- `FROM` object/relationship selection
- typed `WHERE`; `ORDER BY`; `LIMIT`; query/subquery add and removal controls
- root and nested scoped edits, including root scope `[]`

Out of scope until their own model/editor contracts exist:

- parent relationship dot paths
- semi-joins and anti-joins
- polymorphic fields
- `COUNT()` and other SELECT functions

## Considered Options

- **Editable SOQL/source patching.** Rejected: a DOM/source range is not a stable
  semantic target after serialization, and text patches risk losing nested syntax or
  changing the wrong query scope.
- **A single whole-query form.** Rejected: recursive clauses and mixed boolean
  expressions become a large, unstable editing surface. Clause/scope-local editing
  limits each action to a comprehensible contract.
- **Inline editors that replace or follow their edited token.** Rejected: wrapping
  causes active controls to move during repeated selection, and overlays hide the
  projection changes users need to verify.
- **Flattened root mutations.** Rejected: flat root state cannot faithfully carry
  nested `SELECT` expressions. All structured writes use the addressed AST scope.

## Consequences

- UI components stay presentation- and action-oriented; SOQL structure, validation,
  and persistence remain in the model adapter/service boundary.
- Browser tests cover rendered row geometry, collapse behavior, stable editor anchors,
  and typed action payloads. Service tests cover root and nested AST persistence,
  especially preservation of child subqueries.
- New clause editors must define a typed action, an AST-scoped mutation, a stable
  foreground/normal-flow placement, cancellation semantics, and preservation tests
  before being exposed in the structured projection.
