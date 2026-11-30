# Shared Lightning attribute contract

## SUPERSEDED — Aura-only scope

The user rejected the broader LWC/common migration. The sections below describe a reverted implementation and historical verification, not the current tree.

- Common `AttributeInfo`, `TagInfo`, rendering, and their public exports are restored to HEAD `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`.
- LWC compiler, indexer, providers, converter, generated metadata, tests, and package configuration are restored. No shared `attributeInfo` subpath remains.
- Aura now owns `src/attributeInfo.ts`: schema-derived attribute/tag types, absent optional text, ingestion decoder, and one pure whole-tag formatter. Incomplete nameless live declarations are skipped; valid siblings survive. Aura's schema and actual markup-server regression tests remain.
- The host fixture checks Aura attribute behavior unchanged. LWC integration uses a valid lowercase component/property fixture and observes existing completions/hover; it no longer requires camelCase/acronym/doc-lookup improvements or an empty-name method. Legacy provider name/doc-lookup limitations are outside this change's acceptance criteria.
- Previous **60/60** captures and hashes below do **not** validate this scope correction. [Fresh declaration-complete Aura-only verification](W-25067191-aura-production-results.md) supersedes them: desktop 84/84; browser 82/84, with all 80 Aura/environment/creator checks passing and two unchanged-LWC failures proven against pristine original artifacts. No historical capture is relabeled.

## Historical implementation (reverted)

`@salesforce/salesforcedx-lightning-lsp-common/attributeInfo` exports the runtime schema, ingestion decoder, and pure `attributeMarkdown(bullet)(attribute)` formatter. The existing root `AttributeInfo` type export remains available; its definition now derives from `AttributeInfoSchema`.

## Intentional API change

- `name`: nonempty string, required. Whitespace is not trimmed.
- `type`, `documentation`: optional nonempty strings, not required empty-string placeholders.
- `memberType`, `decorator`: optional existing literal unions.
- `location`: optional LSP URI/range, distinct from Babel's line/column source locations. `detail` remains optional.
- Plain optional fields preserve JSON and HTML language-service compatibility; no Effect `Option` objects cross those boundaries.

`AttributeInfoInputSchema` accepts legacy null/empty optional text and removes it. `optionalAttributeTextSchema` applies the same policy to LWC class-member documentation at compiler, cache, tag construction, and metadata-update ingestion. Only exact `''` becomes absent; documentation whitespace is retained verbatim. Cached records with empty optional documentation remain readable. Invalid attribute names fail checked-in resource/build validation. Incomplete live Aura declarations without a name are skipped without discarding valid sibling declarations.

The nonempty-name constraint belongs to attributes, not JavaScript compiler metadata. `MetadataSchema` preserves valid empty-string class-member and decorator-target names, including ordinary fields/methods, `@api` methods, and `@track` fields. Attribute extraction skips empty names only in its HTML attribute projection; it does not delete source members or discard the component's valid public attributes. Actual `compileSource` regressions cover these cases alongside `@api title` and cache round-tripping. The installed upstream LWC compiler rejects an empty-name `@api` field with `LWC1007`; that behavior is unchanged.

The shared formatter does no validation or normalization. Common, LWC, Aura, and build-time rendering use it, retaining their own tag headings, links, newline layout, and bullet style. Historical attribute hover behavior remains: documentation without a type is hidden in whole-tag attribute lists. HTML SDK attributes instead receive their documentation through `description`, including when no type exists. Aura's individual attribute descriptions add type markup only when a type exists. Original camelCase, underscores, and acronym attribute names remain intact in the Aura provider.

Generated LWC resources omit two null descriptions; all nine global directives, Markdown descriptions, references, and tag documentation formatting remain covered by conversion/provider tests. Malformed conversion input now fails instead of creating an unnamed attribute/blank hover line.

## Verification

Focused coverage includes schema rejection/normalization, exact whitespace, optional JSON serialization, location/decorator/detail retention, formatter combinations, LWC public/private extraction and cache round-trip, valid empty source-member preservation through tag creation/update, both HTML data providers, real Aura JSON-RPC serialization, and valid/invalid build conversion.

Verified in this checkout:

- `pnpm install`, `pnpm compile`, `pnpm lint`, `pnpm check:scripts`, `pnpm check:effect-diagnostics`, `pnpm check:knip`: pass. The configured Effect gate enforces all 77 rules for the affected packages, including test/script projects. Root lint reports 34 warnings in `scripts/codeBuilderLocalE2E.mts`, no errors.
- Fresh package `vitest run` invocations after the empty-source-name fix: common **181**, Aura **14**, LWC **162**, Lightning **24** passing tests (**381** total). Final host-verification preparation also freshly ran LWC extension **118**: **499 tests across 51 files, zero skipped**. The attribute-ingestion suite has **8** passing tests, including actual compiler field/method regressions.
- `pnpm test:scripts`: **188** passing tests, including converter success/failure coverage; rerun freshly during final host verification.
- Explicit `tsc -p packages/<package>/test/tsconfig.json`: pass for common, Aura, LWC, Lightning.
- Lightning and LWC `vscode:bundle`: pass (Node/browser outputs).
- `pnpm check:dupes`: fails the repository's zero-duplication threshold: **129 clones**, **1.34%** duplicated lines. The current report contains no shared-formatter clones; its only clone involving these attribute implementation modules is the existing pair of extraction branches in `javascript/compiler.ts`.

The production-host fixture checks typed/name-only Aura attribute Markdown, documentation without a type through HTML SDK descriptions, name-only completion, standard attribute type/documentation, exact original Aura attribute definition selection, and documented LWC attributes through Aura and LWC HTML providers. Its LWC component includes a valid empty-name ordinary method alongside its public attributes. Final installed desktop **60/60** and pure browser **60/60**, with both activation-off controls **3/3**, pass against the rebuilt VSIXs; desktop Playwright is **10/10** with one worker and zero retries. Browser evidence confirms Services-owned memfs, COI true, no Node process, and no remote host. No authenticated org was used.

Historical POC evidence is not modified; prior production captures are preserved in `evidence/preAttributeSchema/`. Exact current VSIX hashes, seven added provider checks, commands, and **120 installed bundle byte matches / 469 source links** are recorded in `W-25067191-aura-production-results.md` and the durable `verification.json`.

`evidence/attributeProviders.json` contains compact actual completion, hover, and definition payloads from both installed hosts, with their capture hashes. It demonstrates absent-type formatting, HTML SDK documentation, name-only completion, standard metadata, and original definition selection without reproducing the full host transcripts.
