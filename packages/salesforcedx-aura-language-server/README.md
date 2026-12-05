# Aura attribute literal validation

## Complete catalog accounting

The independent review covers **1,553 attributes**, all 19 declared type spellings, and every metadata fingerprint: 1,499 standard attributes plus 54 system attributes. `attributeCatalog.ts` merges attributes within overlapping tags, preserving `aura:component.body` instead of replacing its entire tag.

| Disposition | Attributes | Meaning |
| --- | ---: | --- |
| Type/grammar schema | 483 | NOT a claim that every documented constraint on the property is complete. |
| Conditional | 22 | A schema applies when the controlling type, options, owned children or target declaration is known. |
| Intentionally open | 728 | Free text, CSS, names, extensible vocabularies, opaque payloads or permissive collection encodings. |
| Framework/project/runtime validation | 320 | Component instances, functions, org-dependent records, readonly runtime objects and platform formatter behavior. |
| **Total** | **1,553** | No unclassified attributes. |

`test/fixtures/attributeCatalogAudit.json` retains each independently reviewed key, original type, SHA-256, family, reason and supporting evidence—not a copy of the raw catalogs. `test/catalogValidationReview.ts` assigns the current disposition and a concrete reason to every key. Unrecognized families require review; they do not silently become open strings.

`attributeCatalogAudit.test.ts` compares **every key/type/fingerprint** against both original catalogs and checks the accounting above. Any new or changed metadata requires review, including prose that doesn't match an enum-candidate regex. `catalogSchemaExamples.test.ts` exercises a valid and invalid XML literal for every schema-backed attribute, with raw UTF-16 diagnostic ranges. The older enum-prose audit remains supplementary, not the coverage denominator.

**Property counts are not constraint coverage.** `attributeConstraintAudit.test.ts` separately inventories every source-evidence aspect and executes independent boundary, vocabulary, default, relationship, conditional-presence and scoped-reference witnesses. Runtime/default-dependent and editing-policy constraints have distinct reasons, rather than inheriting “validated” merely because an Integer/Object schema exists. In particular, generic `metadataRequired` flags do not establish effective defaults or distinguish framework-injected values; they are not claimed as constructor-presence checks.

## Implemented contracts

- 101 scalar string enums, 191 actual Boolean properties, six access grammars, four string-valued ARIA vocabularies, five finite collection vocabularies and region widths.
- All 79 genuinely Integer declarations, nine Decimals, numeric String coordinates/step, and the missing `recordForm.columns` type. Basic scalar arrays reuse their element codecs and the same relaxed literal scanner; Long/Decimal array numeric lexemes never pass through lossy JavaScript numbers. Defaults, directly indexed custom attributes and `aura:set` share these codecs. Long uses exact signed 64-bit BigInt bounds. Unrestricted Decimal strings retain precision/magnitude and enforce BigDecimal scale limits.
- Documented ranges include layout sizes, tab order, geographic coordinates, progress-ring percentage, map zoom, digit counts, list-view rows and datatable line counts. Fraction digits use the active `Intl.NumberFormat`, not an invented 20/21 limit. Literal min/max relationships are checked for numeric inputs and digit pairs without guessing dynamic bounds. Slider values outside min/max remain valid: the Aura reference explicitly documents clamping.
- Finite comma/array grammars cover layout flexibility, name fields, rich-text categories/formats and Flow navigation. Current Aura documentation corrects the old Flow `PREVIOUS` label to `BACK` and adds `RESUME`; current region documentation includes `XLARGE` and inconsistent capitalization, which is normalized.
- Qualified/custom menu descriptors, framework definition descriptors/lists, the complete `DefType` resource vocabulary and standalone wildcard, icon categories, currency-code syntax, file-extension/MIME lists, regex syntax and Salesforce ID syntax. ID existence is not checked.
- Calendar/leap-year checked dates, formatting date-times and times. Java Date conversion and broader String/Object formatting inputs have separate schemas; local ISO date-times are not incorrectly rejected by applying Java's converter grammar.
- Non-executable JSON/object/array data literals, including documented single quotes and unquoted keys. Known structures include map locations/markers/shapes/opacity/geocoding limits, label/value options, tree items, pills, page references, table data and column definitions. Column `typeAttributes` reuse the scalar attribute schemas; row-field references remain unresolved. Unknown application fields stay open.
- Conditional `input` values/limits/step, declared attribute defaults, known dynamic-icon options, static option membership, dashboard ID/name exclusivity and `aura:set` targets. The server supplies document-specific indexed custom attribute types, so directly declared custom primitives are checked too. Inherited attributes absent from that index are not guessed.
- Consumer diagnostics are invalidated after definition/index commits, watched deletion and configuration changes, using the existing serialized update mechanism. Publication batches retain their revision and document versions while awaiting scoped settings; obsolete batches are discarded. Identical consumer results are not redundantly republished.
- That revision tracks index dependencies, not unrelated document versions: opening/editing/saving/closing a `.design` document cannot cancel another consumer's publication. Every watched event that does invalidate the index schedules a refresh and replacement batch. Rapid component reversals still invalidate obsolete results.
- Device-size presence recognizes only the owner's own `aura:set` children and waits until the owner is complete before proving absence. Numeric ranges remain checked. Literal min/max length, selection-bound and column-width relationships, compatible date/datetime bounds and variant-dependent icon sizes are separate refinements. HTML time ranges can wrap overnight. The exact pinned name validators (including their compatibility quirks) apply only to `aura:attribute.name` and `aura:method.name`.
- A complete record form requires `fields` or `layoutType` (own child setters count); literal analytics/draft controllers require their documented companions. Literal toast placeholders require supplied data and, for a fully literal array, in-range indices. These are independent requirement checks, not consequences of primitive type success.

The shared literal scanner implements the pinned reader's escapes in **both** quote styles (`\'`, `\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, `\v`, `\0`, four-digit `\u`), without eval or double decoding. Finite-array vocabularies validate decoded items, not raw escape spellings. Pill icon category prose conflicts with the same official page's `standard:account` example, so category closure is not imposed there; descriptor grammar and required icon presence remain checked. Bare-inverse size grouping is not proven by bare/non-bare prose, so its general supported-size union is preserved.

Comments are trivia even directly after unquoted numbers, booleans, null or keys. The same trivia reader locates a structured array after leading comments; it does not reinterpret legacy CSV strings or comments inside quoted URLs. Malformed and comment-only array data fail through Schema, not uncaught lexer exceptions.

Completion and hover consume schema choices/annotations. Diagnostics decode **encoded source strings** with native Effect Schema decoders; checking decoded Boolean types with `Schema.is` would reject every XML string. Source JSON remains upstream provenance; schemas do not parse English defaults at runtime.

## Corrected vendor metadata

Corrections are exact properties, affect both UI types and schema selection, and link to the Aura references:

- `dualListbox.messageWhenRangeOverflow`, `messageWhenRangeUnderflow`, `messageWhenValueMissing`: free-form String, not Boolean.
- `formattedPhone.value`: String identifier, not Integer. Preserve punctuation, extensions and leading zeroes.
- `recordForm.columns`: Integer count, not missing type.

Official Aura examples also establish `formattedNumber.style="percent-fixed"` and the combobox `button` variant. String-valued `ariaExpanded` retains native ARIA's explicit `undefined` state; it is not implicitly retyped as Boolean.

## Deliberate limits

Only **completed, quoted, nonempty** values are diagnosed. `{!…}` and `{#…}` bindings remain unresolved; an ordinary JSON opening brace no longer disables validation. XML whitespace normalization precedes entity decoding, while diagnostic offsets use untouched source text, preserving quotes, entities, CRLF and supplementary Unicode characters.

Canonical Boolean/Integer literals are intentional authoring checks: Java's Boolean converter silently turns typos into false, and its Integer converter truncates fractions. Those coercions aren't accepted as canonical literals. Locale-dependent interactive input is not confused with portable markup literals.

This is not a complete Aura compiler: no general required-attribute/placement checking, controller-member resolution, namespace eligibility, Java reflection, org SObject lookup, external target availability or evaluation of arbitrary JavaScript. Access-method syntax is checked, not class/method existence. Platform-provided values and legacy locale/format behavior are accounted for explicitly rather than falsely claimed as validated. Per-property reasons also identify unproven Canvas/String grammars; no Visualforce or LWC vocabulary is silently substituted.

Primary contracts and pinned framework sources are linked beside their schemas and in the audit evidence. Key references: [basic types](https://developer.salesforce.com/docs/platform/aura-platform/guide/ref-attr-types-basic.html), [Aura access parser](https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-impl/src/main/java/org/auraframework/impl/DefinitionAccessImpl.java), [rich text](https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-input-rich-text.html), [map](https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-map.html), [datatable](https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-datatable.html), [ARIA expanded](https://www.w3.org/TR/wai-aria-1.2/#aria-expanded).
