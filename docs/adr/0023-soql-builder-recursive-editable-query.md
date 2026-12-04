# Recursive editable query model for the SOQL builder

The SOQL builder's editable domain (`@salesforce/soql-builder-ui` `SoqlBuilderQuery`)
becomes a **recursive tree** so nested constructs — subqueries in SELECT, WHERE
`IN (SELECT ...)`, TYPEOF, and mixed/parenthesized WHERE groups — are modeled as
typed editable nodes instead of opaque `UnmodeledSyntax` strings that are dropped on
re-serialize. `@salesforce/soql-model` already round-trips these losslessly; the gap
is the flat editable projection, which we replace with a `Schema.suspend` recursive
schema whose nested nodes carry their own `Query`. Deep nesting is one problem (a
lossy flat projection), not several, so it is solved once in the domain shape rather
than per construct.

## Considered Options

- **Keep the flat projection, keep blocking the UI.** Rejected: nested constructs
  are silently dropped once the user clicks "edit query anyway"
  (`vscodeSoqlBuilderService.ts` `NotificationsDismissed` → `serializeQuery` from the
  flat model). Silent data loss is the status quo we are removing.
- **Preserve-on-passthrough only** (round-trip original source for untouched
  branches, no new editing). A real safety improvement but not the goal here; it
  stops loss without enabling nested editing. Still viable as an interim fix if the
  recursive work is deferred.
- **Per-construct special cases** (bespoke handling for subqueries, then TYPEOF,
  etc.). Rejected: multiplies adapter/domain complexity and re-derives the same
  recursion repeatedly; the constructs share one nested-`Query` shape.

## Consequences

- The model's default `deserialize(soql)` and `SoqlModelUtils` contracts stay
  byte-identical for the legacy LWC builder; new tree/subquery behavior is opt-in
  (same contract as `docs/W-25090608-nested-soql-model.md`). The legacy builder
  keeps the flat path and its existing "unsupported syntax" block.
- `SoqlBuilderQuery` is recursive; both adapters (`soqlBuilderModelAdapter.ts`, and
  the legacy `soqlUtils.ts` only where it opts in) map tree ↔ model recursively.
- `SelectAnalyzer` already models subqueries as read-only `subTables` for the
  results grid; the editable path is separate and does not reuse it, but its
  existence shows nested-query parsing is understood in the package.
- Recursion depth is bounded by SOQL's own subquery nesting limits; schema and UI
  must degrade gracefully (fall back to unsupported-but-preserved) rather than
  assume unbounded depth.
