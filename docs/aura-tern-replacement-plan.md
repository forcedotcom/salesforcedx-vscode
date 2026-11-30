# Replace AuraLS Tern: requirements first

Status: proposed plan, not implementation. Investigated 2026-11-29 against `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`. Platform sources and pinned upstream revisions: [research appendix](aura-lsp-platform-research.md).

## W-25067191 POC results

The bounded POC passed in all four real-host cases: desktop ambient, browser ambient, desktop plugin, and browser plugin. Each evidence capture retains 12 provider payloads and 18/18 passing assertions. The browser async-plugin snapshot-cache bug was reproduced and fixed by versioning projected scripts and the project; see [full results and rerun commands](W-25067191-aura-ts-poc-results.md) and the [fixture](../packages/salesforcedx-vscode-lightning/test/auraTsPoc/README.md).

This is not production-ready: Aura declarations cover a bounded API subset, and the experimental plugin does not map rename, references, diagnostics, and other unverified editor operations. No production migration or runtime code was changed.

## W-25067191 implementation-spike scope

W-25067191, “spike: naive TS for standard aura” (Details: “see how far we can get with Aura without resorting to full LS”), asks for a TypeScript/subtractive proof of concept (POC), exercised in actual desktop and web VS Code extension hosts. This is not a production AuraLS rewrite or a requirement for full Tern parity. An isolated extension using built-in JavaScript support with Tern absent is valid POC evidence, not proof of a production migration. Finish with either a working POC in both hosts or a reproducible, concrete blocker showing why this approach cannot work.

For this spike, discover the TypeScript projects/configurations from the actual Aura fixtures and verify the Aura declarations are included in those projects; injecting a `.d.ts` only into a synthetic in-memory host is insufficient. Establish the ambient `$A`/ordinary inference baseline first, then record gaps for contextual controller parameters and sibling helpers. A tsserver plugin is optional only if it helps assess those gaps; it is not an unconditional deliverable. In main (desktop) and browser extension-host tests, invoke VS Code provider commands such as `vscode.executeCompletionItemProvider`, `vscode.executeHoverProvider`, and `vscode.executeDefinitionProvider`; verify browser cross-origin-isolation (COI) / semantic readiness. No org or UI automation is needed. The full capability audit and migration phases below are future guidance, not W-25067191 acceptance gates.

Use real shipped API shapes as positive checks: `localizationService.formatDate(...)` returns `string` ([source](../packages/salesforcedx-vscode-lightning/src/resources/aura/AuraLocalizationService.js#L520-L550)); after guarding `Component.getEvent(...)` against `null`, its event supports `setParams(...).fire()` ([component](../packages/salesforcedx-vscode-lightning/src/resources/aura/component/Component.js#L1728-L1758), [event](../packages/salesforcedx-vscode-lightning/src/resources/aura/event/Event.js#L198-L223), [fire](../packages/salesforcedx-vscode-lightning/src/resources/aura/event/Event.js#L386-L408)); `Component.find(...)` has a cardinality union (one component, an array, or absent) ([source](../packages/salesforcedx-vscode-lightning/src/resources/aura/component/Component.js#L363-L406)). Conversely, shipped `AuraInstance.get` documentation has no `@return` signature and its implementation dispatches by provider ([source](../packages/salesforcedx-vscode-lightning/src/resources/aura/AuraInstance.js#L1070-L1098)); do not infer a universal event return type for `$A.get`.

Current baseline is **desktop-only Aura support**. Browser support is a new target, not an existing Aura feature whose absence is a defect. Existing container tests still use a Node extension host.

## Recommendation

**Simplification under investigation:** first supply Aura declarations to VS Code's existing JS tooling and characterize only the remaining Aura-specific gaps. A direct TypeScript 6.0.3 probe confirms ambient `$A` members and chained return-type completion without virtual JS. Ambient declarations alone do not type unannotated controller parameters; explicit JSDoc does. The dedicated TS language service below is a fallback design, not the first implementation commitment. Bridge data must be included in the **Aura JS project's** files; existing LWC-only generated `jsconfig`/typings setup is not sufficient by itself.

That probe also produced ordinary JS signature help/documentation for `$A.get(` and definition navigation to its `.d.ts`. It explicitly included the declaration in an in-memory TS project; VS Code project inclusion and target hosted-web filesystem behavior still need end-to-end proof. An ambient `component` variable did not change a same-named function parameter: the local parameter correctly shadows the global declaration and remains `any`.

The useful distinction is global API knowledge versus call-context knowledge. `$A` declarations can describe methods, JSDoc, overloads, and return types once; ordinary JS inference then handles aliases/chaining of those typed values. But `({ action: function(cmp, evt, helper) { ... } })` has no call site or contextual type telling TS that Aura supplies those parameters. Its filename convention and sibling-helper relationship require JSDoc, a source-transparent tooling extension, or a bounded Aura supplement. Declarations alone cannot attach a contextual type to an arbitrary existing object expression.

If contextual typing remains a gap after the baseline, an optional experiment is a contributed tsserver plugin, reusing VS Code's existing TypeScript service for untouched controller/helper/renderer files. This is different from a second LS or a hypothetical direct `TypeChecker` extension API. Plugins can decorate language-service results or supply transformed snapshots, but there is no simple public “set this parameter's type” hook. Transformed snapshots still require source mapping. Browser plugin loading exists: the plugin package supplies a browser-compatible ESM `browser` entry with a default-exported factory. Source support is verified, not Aura runtime acceptance. Hosted web must provide project-wide semantic JS support/isolation and working filesystem access. Details, constraints, available declaration sources, and reuse: [Aura JS bridge research](aura-js-bridge-research.md).

Keep a **small LSP server** for retained server-owned behavior, using Microsoft's `vscode-languageclient` / `vscode-languageserver`. Implement our language behavior, state, file access, scheduling, errors, and lifecycle in Effect. Retain Microsoft's HTML language service for markup. Only if the built-in-JS bridge leaves required gaps, evaluate **TypeScript's in-memory language service for JavaScript**, with Aura contextual types supplied through virtual source, not edits to customer files.

Desktop: Node server over IPC, like local LWC. Web: browser worker over the libraries' browser transport, like LWC and the referenced Apex implementation. Same Effect language implementation; two small launch entry points. Apex's desktop transport is actually stdio, not IPC. [Platform evidence](aura-lsp-platform-research.md#1-desktopbrowser-lsp-supported-with-distinct-entry-points), [Apex evidence](aura-lsp-platform-research.md#3-referenced-apex-repository-transferable-patterns-not-an-aura-engine).

This is **not** a rewrite of Tern's inference algorithm in Effect, nor a translation of the current server class. Third-party parsers/language services remain third-party code; all new Salesforce-owned orchestration uses Effect. The W-25067191 spike needs only to prove its scoped standard-Aura behavior on desktop and web or identify a concrete blocker. Full semantic parity, source mapping, provider coexistence, and web performance are gates only for a later production replacement.

### Verified current defects versus unknown coverage

The following are desktop implementation defects, not claims that Aura currently supports web. Direct probes used the compiled Tern adapter, not a packaged VS Code session. Built-in JS providers may mask some missing AuraLS results in the editor; these findings do not establish the combined UI's behavior:

| Finding | Evidence / qualification |
| --- | --- |
| JS type-definition loses results | Raw Tern returned an object type with `origin: plainProbe.js`; the adapter returned no result and made no filesystem read. It references an unbound `fileSystemAccessor` inside a catch that swallows the error. [Implementation](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L384-L413). |
| Loading unopened sibling JS files returns empty | Tern's installed `getFile` callback returned empty text without invoking the supplied workspace accessor. Plugin reads `server.fileSystemAccessor`, but startup never assigns it. This breaks that loading path; it does not prove helper completion always fails when files are already open. [Plugin reader](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L56-L73), [startup](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L233-L263). |
| Reference declaration flag ignored | Direct reference request with `includeDeclaration: false` returned both declaration and use. [Adapter](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L459-L465). |
| Signature help has failing cases | Direct local-function calls, string-comma arguments, and multiline arguments returned no signature although raw Tern returned the function's parameter types. This is a reproduced compiled-adapter failure, not evidence every packaged signature call fails. Independently reproduced scanner errors: `combine("a,b", 2` counts **2** argument separators instead of 1; multiline call lookup returns no opening parenthesis. [Handler](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L468-L533), [scanners](../packages/salesforcedx-aura-language-server/src/tern-server/stringUtil.ts#L55-L89). |
| Helper refresh has an undefined constructor | One refresh branch calls `ForAllProps_Purgeable`; the declared constructor is `forAllPropsPurgeable`. Source-level defect; no packaged helper-edit reproduction yet. [Branch](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L128-L161). |
| Ready is reported before initial indexing completes | Source starts indexing in a fork and sends ready without awaiting it. Actual race frequency not measured. [Sequence](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L439-L506). |

Empty Tern snapshots and missing JS E2E coverage are **test weaknesses**, not proof that `$A`, all helper inference, or all JS navigation are broken. The failed framework-resource probe below is likewise insufficient to declare packaged `$A` support broken.

## 1. What does Aura/Tern do now?

### Three different responsibilities

1. **Aura markup:** HTML parsing/completion/hover; static system and standard component metadata; indexed workspace Aura tags/attributes; markup expression definition navigation. No Tern dependency in these feature implementations. [Server](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L195-L363), [indexer](../packages/salesforcedx-aura-language-server/src/aura-indexer/indexer.ts), [HTML data provider](../packages/salesforcedx-aura-language-server/src/markup/auraTags.ts).
2. **Aura JavaScript:** general JS inference plus Aura framework definitions and bundle conventions. Tern provides completion, hover, definition, type definition, references, signature help. [Tern adapter](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L321-L533).
3. **Initialization side effects:** discover roots, configure projects, load framework JS, synchronize files, advertise LSP providers, publish status. These are not language features, but removing them can change other editor behavior. [Initialization](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L462-L506), [project configuration](../packages/salesforcedx-lightning-lsp-common/src/baseContext.ts#L358-L592).

### Actual editor-facing contract

Capabilities are requirements candidates even without an explicit call from another extension. `vscode-languageclient` registers VS Code providers from AuraLS's initialize result. Verified against both installed `9.0.1` client source and [upstream adapters/editor call paths](aura-lsp-platform-research.md#5-built-in-editor-ui-can-invoke-lsp-providers-implicitly).

| Method | Current behavior | Who can call it | Replacement obligation |
| --- | --- | --- | --- |
| `textDocument/completion` | Aura markup: HTML + Aura tags/attributes. Aura JS: Tern inferred members, docs, types, function/property kind. Other documents: empty. | VS Code typing/trigger characters/quick suggestions; Trigger Suggest; extension provider commands. | Nonempty, useful Aura markup and JS results; correct insertion ranges and docs; incomplete source support. |
| `completionItem/resolve` | Returns the item unchanged. | VS Code can resolve a newly focused suggestion without acceptance, even with details hidden. | No separate semantic requirement. Omit `resolveProvider` if details are eager; retain only if TS completion details are fetched lazily. |
| `textDocument/hover` | Markup tag docs/attribute information from HTML data; JS expression type/docs/URL from Tern. | Hover UI and provider commands. | Preserve meaningful content and source ranges. Do not emit duplicate generic JS hover content. |
| `textDocument/definition` | Markup binding → same-file `aura:attribute`; otherwise controller-file fallback. JS → Tern declaration or bundled framework source. | Go/Peek Definition; configured modifier-hover can request a definition before a click. | Preserve meaningful navigation, including local JS and Aura API targets; resolve returned URIs in both hosts. |
| `textDocument/typeDefinition` | JS → origin file, full-file range. Implementation currently references an out-of-scope file accessor. Other documents: null. | Go/Peek Type Definition; provider commands. No automatic invocation frequency established. | Treat as reachable, not dead. Characterize intended Aura types; return useful declarations where supported, not an arbitrary full-file range. |
| `textDocument/references` | JS → Tern refs; `includeDeclaration` is not forwarded to Tern. Other documents: null. | Find/Peek References; provider commands. | Retain local/bundle JS references; honor `includeDeclaration`; no new markup/Apex reference engine. |
| `textDocument/signatureHelp` | Tern type + handwritten backward word/parenthesis/comma scans; advertised on `(`. Handler does not check Aura classification. | Automatic parameter hints and explicit signature-help UI. | Preserve JS function parameter help in Aura JS, including active parameter; use TS syntax handling rather than comma counting. |
| Document open/change/close | Full text sync; after delayed initialization **every selected document** is added to Tern, including HTML/JSON/XML. Close deletes it and clears diagnostics. | Language client synchronization, not an extension command. | Versioned live buffers; unsaved text wins over file reads; closing restores file-backed state when needed. Do not parse config/markup as JS. |
| Watched-file changes | Index Aura markup; clear tags on directory deletion; rescan on Aura-root creation. Several watched file kinds have no corresponding handler behavior. | Language client FS watchers. | Keep workspace markup current; invalidate affected JS bundles, not every JS file in the workspace. |

Sources: [capabilities and handler registration](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L89-L165), [markup definition](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L290-L363), [Tern conversion](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L321-L533), [file watching/document lifecycle](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L374-L507).

**Scope today is much broader than Aura.** Client selectors include all HTML/JS `file` and `untitled` documents, plus all file JSON/XML. Feature registration inherits those selectors. Most handlers then reject non-Aura documents, but signature help does not. `untitled` is selected; that does not prove it passes workspace-root classification. Separate synchronization from feature registration in the replacement. [Client selector/watchers](../packages/salesforcedx-vscode-lightning/src/index.ts#L152-L189), [classification](../packages/salesforcedx-lightning-lsp-common/src/baseContext.ts#L319-L350).

### What makes the JavaScript behavior Aura-specific?

Tern starts with ECMAScript/browser definitions and doc-comment/module plugins. It adds `aura_types.json`, then explicitly unloads those Aura definitions during `ideInit`; runtime JS under the extension's `resources/aura` supplies framework types. `AuraInstance.js` is loaded last with an appended `window['$A'] = new AuraInstance()`. Preserve required API knowledge, not this loading algorithm. [Startup/loading](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L70-L263), [definition unload](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L393-L412).

For functions in a bundle's top-level object expression, the plugin supplies types **by parameter position, not parameter spelling**:

| File | Context supplied |
| --- | --- |
| `*Controller.js` | parameter 1 = Aura component, 2 = Aura event, 3 = sibling helper object |
| `*Helper.js` | parameter 1 = Aura component; exports members for controller/renderer helper parameters |
| `*Renderer.js` | parameter 1 = Aura component, 2 = sibling helper object |

The plugin discovers sibling helper/controller/renderer files and tries to refresh their relationships when helper content changes. Framework global/member inference is designed to supply `$A`, component/event methods, chained return types, normal JS/browser globals, and JSDoc-derived content; this is source-level intent, not verified packaged parity. No comparable `*Test.js` typing branch exists. [Bundle binding](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L91-L336).

**Do not replace this with completion lists keyed to variable names like `component` or `helper`.** Renamed parameters, lexical shadowing, aliases, chained calls, and sibling member changes belong in the characterization fixtures.

### Extension consumers and non-LSP features

| Contract | Evidence | Decision |
| --- | --- | --- |
| `custom/auraServerReady` | Lightning extension updates its language status item. | Preserve with truthful semantics: required initial indexing complete; failure is not ready. |
| `salesforce/listComponents`, `salesforce/listNamespaces` | Server handlers exist; repository search found no callers. Client is activation-local and not returned as an extension export. | No demonstrated requirement. Check external consumers before removal. |
| `salesforce/tagAdded`, `tagDeleted`, `tagsCleared`, `indexingStarted`, `indexingEnded` | Server sends them; no repository client listeners found. | No demonstrated requirement. Do not recreate an event protocol just because it exists. |
| `workspace/readFile`, `stat`, `readDirectory`, `findFiles` | Client handles server requests via VS Code filesystem/services. | Reuse wire contracts and host handlers; make worker-side implementation URI-native and Effect-native. |
| `workspace/applyEdit` | Registered client handler; Aura's inherited project configuration writes files. | Evaluate configuration side effects separately; not needed by completion/hover/navigation itself. |
| Aura create/rename commands | Commands use Services APIs, templates, metadata/component discovery and filesystem operations, not AuraLS requests. | Keep out of the server. Web command availability needs its own verification. |
| Syntax highlighting, outline, ordinary HTML/JS editing | Aura maps extensions to HTML and contributes a grammar; server has no document-symbol/formatting implementation. Built-in providers can supply other features. | Keep manifest/grammar behavior; don't add these capabilities to AuraLS. |

Sources: [extension activation/ready/FS handlers](../packages/salesforcedx-vscode-lightning/src/index.ts#L191-L230), [status](../packages/salesforcedx-vscode-lightning/src/auraLspStatusBarItem.ts), [custom server methods](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L69-L98), [rename](../packages/salesforcedx-vscode-lightning/src/commands/renameAura.ts), [creation](../packages/salesforcedx-vscode-lightning/src/commands/createAuraComponent.ts), [manifest](../packages/salesforcedx-vscode-lightning/package.json#L447-L467).

External Salesforce CodeSearch for exact `salesforce/listComponents`, `salesforce/listNamespaces`, `salesforce/tagAdded`, `custom/auraServerReady` returned no matches. This is limited negative evidence, **not proof of no external users**; known consumers/non-default shipping branches must be checked before deleting published contracts. See [external consumer guidance](../.claude/skills/external-consumers/SKILL.md).

No current advertised AuraLS diagnostics, rename, formatting, code actions, symbols, folding, semantic tokens, code lenses, or markup references. The only diagnostic operation is clearing on close. Internal Tern `cleanup-file`, `guess-types`, and `reset` queries are not exposed as LSP features; no repository callers found for the first two. Do not reproduce Tern's protocol/plugin mechanism. [Server](../packages/salesforcedx-aura-language-server/src/auraServer.ts), [internal queries](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L414-L481).

Current ready notification is not an indexing-complete guarantee: `initializeIndexer()` starts indexing in a fork, then delayed initialization sets its flag and sends ready without awaiting that fork. Likewise document listeners are attached only after Tern startup. The replacement must cover documents/requests arriving during initialization and avoid presenting a loading/failure race as successful readiness. [Indexing fork](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L187-L193), [ready sequence](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L483-L506).

### Hidden side effects to settle before removal

Aura calls inherited `configureProject()`, which can write LWC `jsconfig.json`, append `.forceignore` entries, and write internal core workspace/settings files. Aura does not pass `sfdxTypingsDir`, so the inherited typings writer returns without copying definitions. These writes can affect built-in JS tooling even though they are unrelated to Tern requests. [Call](../packages/salesforcedx-aura-language-server/src/auraServer.ts#L493-L494), [implementation](../packages/salesforcedx-lightning-lsp-common/src/baseContext.ts#L358-L592).

Recommendation: read-only AuraLS. Identify the existing LWC/Core owner of each needed setup operation; test Aura-only activation before transferring/removing it. Preserve a required operation in that owner if necessary. Do not silently remove configuration behavior, and do not copy `BaseWorkspaceContext` solely to retain its writes.

**Aura can contain LWC; LWC cannot contain Aura.** Inside Aura markup, an LWC uses a colon and camel-case name, e.g. `<c:lwcHelloWorld name="Earthling" />`; its public properties are valid attributes. This is required composition support, not an optional new feature. [Salesforce composition documentation](https://developer.salesforce.com/docs/platform/lwc/guide/interop-aura-composition.html).

The existing owner of LWC completion/hover **inside Aura markup is LWC's server**, not Aura's indexer: its Aura branches activate `AuraDataProvider`, which presents indexed LWC tags in Aura naming syntax with public attributes/docs. Its client selects HTML documents, including Aura markup. A unit test expects `c:todoItem` and `c:todo` completions in an Aura template; the Aura-LWC hover test weakly skips assertions when no result is returned. Preserve and strengthen this cross-extension contract. Do not remove LWC's Aura selectors or build a second LWC index in AuraLS by default. [Completion](../packages/salesforcedx-lwc-language-server/src/baseServer.ts#L285-L293), [hover](../packages/salesforcedx-lwc-language-server/src/baseServer.ts#L378-L385), [provider](../packages/salesforcedx-lwc-language-server/src/auraDataProvider.ts), [client selectors](../packages/salesforcedx-vscode-lwc/src/languageClient/clientOptions.ts#L14-L21), [tests](../packages/salesforcedx-lwc-language-server/test/lwcServerNode.test.ts#L612-L664).

Aura's own context discovers LWC roots for inherited configuration, but its HTML data provider consumes only Aura's indexer. The client comment about “maintaining a lwc index for interop” names a valid use case but not that code's actual implementation. Cross-extension characterization must distinguish the two servers' contributions before changing watchers, setup or selectors. [Aura context](../packages/salesforcedx-aura-language-server/src/context/auraContext.ts), [Aura provider](../packages/salesforcedx-aura-language-server/src/markup/auraTags.ts).

Web extension enablement also exposes a confirmed command prerequisite: Services' web template manifest deliberately excludes Aura component/app/event/interface templates because lightning has no `browser` entry. Include those existing template categories in the web bundle/manifest and test the existing creators. This is host command work, not a new LS capability. [Template packaging](../packages/salesforcedx-vscode-services/esbuild.config.mjs#L51-L73).

### What has actually been verified?

- Ran `pnpm install --frozen-lockfile` and `pnpm --filter @salesforce/salesforcedx-aura-language-server test`: **47 passed, 2 skipped**. Runner emitted unresolved optimize-dependency warnings. Tests pass, but the three Tern snapshots assert empty completions, empty hover, and undefined definition; reference test is skipped. They do not prove semantic coverage. [Tests](../packages/salesforcedx-aura-language-server/test/tern-server/ternCompletion.spec.ts), [snapshots](../packages/salesforcedx-aura-language-server/test/tern-server/__snapshots__/ternCompletion.spec.ts.snap).
- Read all four Aura feature E2E specs and their desktop/container fixtures; detailed inventory below. Language assertions cover markup `aura:application` completion and same-file attribute definition, not JavaScript or LWC-in-Aura composition. These E2E tests were **not rerun for this planning task**. Container VS Code with a Node extension host is not browser-worker proof. [Fixture selection](../packages/salesforcedx-vscode-lightning/test/playwright/fixtures/index.ts).
- Executed a controlled compiled-Tern probe: initialized Tern with no framework JS, added `const value = { answer: 42 }; value.answer;`, queried it. Completion included `answer`; hover returned `number`; definition targeted its property; references included declaration despite `includeDeclaration: false`. Type definition returned nothing. This establishes real general-JS behavior, not full packaged Aura parity.
- A second direct probe supplied the 110 currently shipped framework JS files through a test accessor. `$A` completion/hover/definition were empty and type-definition failed. This was not the packaged extension/LSP lifecycle; it does not isolate a production defect, but reinforces that framework behavior needs real characterization rather than assumed parity.
- Source inspection plus the initialized probe found `server.fileSystemAccessor` unassigned, although plugin sibling reads depend on it; type-definition uses an unbound `fileSystemAccessor`; a helper refresh branch references `ForAllProps_Purgeable` rather than the declared `forAllPropsPurgeable`. Treat these as baseline risks, not permission to delete the affected features. [Plugin reads/refresh](../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L56-L161), [type definition](../packages/salesforcedx-aura-language-server/src/tern-server/ternServer.ts#L384-L413).
- Executed an isolated TypeScript **6.0.3** language-service probe with in-memory JS and Aura declarations: contextual `Aura.Controller<typeof import('./helper').default>` supplied completion members `get`/`set` for component, `getParam` for event, and `doIt` from sibling helper. Three separate incomplete documents were used. Results also contained fallback words. This proves the basic typing mechanism only; not source mapping, production declarations, browser packaging, ranking, or parity.

No real-world usage counts, browser behavior, latency, or memory measurements are claimed. Before implementation, capture reproducible protocol/editor fixtures rather than inheriting old status notes or empty snapshots.

### Existing Aura E2E coverage to carry forward

| Spec | Assertions inspected | Coverage limit |
| --- | --- | --- |
| [auraLspAutocompletion.desktop.spec.ts](../packages/salesforcedx-vscode-lightning/test/playwright/specs/auraLspAutocompletion.desktop.spec.ts) | Types `<aura:appl`, selects `aura:application`, verifies inserted text | One standard markup tag; no attributes, custom tags, LWC-in-Aura or JS |
| [auraLspGoToDefinition.desktop.spec.ts](../packages/salesforcedx-vscode-lightning/test/playwright/specs/auraLspGoToDefinition.desktop.spec.ts) | `{!v.simpleNewContact}` navigates to same-file `aura:attribute`; exact cursor and active tab | No controller/helper/API or cross-file navigation |
| [auraTemplates.desktop.spec.ts](../packages/salesforcedx-vscode-lightning/test/playwright/specs/auraTemplates.desktop.spec.ts) | Four tests: create app/component/event/interface; generated files visible in Explorer | No custom-template cases or generated-content assertions |
| [auraRename.desktop.spec.ts](../packages/salesforcedx-vscode-lightning/test/playwright/specs/auraRename.desktop.spec.ts) | Creates component; Explorer rename checks new/old folders; editor-context rename checks final folder | No individual renamed-file/content or post-rename language assertions |

These are **7 tests across 4 feature specs**, shared between desktop and container through the fixture dispatcher. Desktop pre-seeds `aura1.cmp` and metadata before launch in an unauthenticated workspace, so the language tests don't establish behavior for bundles added after startup. Keep existing tests; extend, not replace them with only unit/protocol tests. Add true web fixtures and cross-extension Aura+LWC composition E2E. [Desktop seed](../packages/salesforcedx-vscode-lightning/test/playwright/fixtures/desktopFixtures.ts#L38-L70).

Additional regression outside feature semantics: [workspaceTelemetry.desktop.spec.ts](../packages/salesforcedx-vscode-lightning/test/playwright/specs/workspaceTelemetry.desktop.spec.ts) exercises real Aura indexing filesystem requests and requires their spans to remain local, excluded from production telemetry. Preserve that behavior when adapting the shared filesystem handlers.

## 2. Minimum requirements to carry forward

| ID | Required behavior | Coverage gate |
| --- | --- | --- |
| M1 | Standard/system/custom Aura tag and attribute completion; existing HTML insertion behavior | Standard tags + custom bundles; partial opening/closing tags; attributes; docs; update/create/delete; unsaved markup |
| M2 | Markup hover | System/standard/custom tags; attribute information; valid docs/links; no generic HTML regression |
| M3 | Markup binding definition | `v` attribute binding in attribute values/body; nested expression first-property behavior; controller fallback characterized separately |
| I1 | LWC children inside Aura markup, currently supplied by LWC LS | `c:camelCase` tag completion, public-property attributes, hover/docs, create/edit/delete invalidation; Aura+LWC extensions together on desktop/web; no reverse Aura-in-LWC suggestions or duplicate indexing |
| J1 | JS completion | `$A`; controller/helper/renderer contextual types; sibling helper members; ordinary locals/objects/ES/DOM results; incomplete code |
| J2 | JS hover | Type/JSDoc/Aura docs for contextual params, globals, helper members and locals |
| J3 | JS definition | Same-file declarations; sibling helper methods; framework API definition target readable on desktop/web |
| J4 | JS type definition is a reachable candidate, not an unconditional repair project | Characterize current failures; preserve useful behavior supplied by built-in JS/declarations. Explicitly decide whether any remaining Aura-specific repair is required; never manufacture success for unsupported types |
| J5 | JS references | Local and bundle references; declaration inclusion flag; identity-aware results, not text search |
| J6 | JS signature help | Framework/helper/local calls; active parameter; nested calls, strings, multiline calls |
| H1 | Host parity | Same semantic fixtures in Node and browser worker; original URI scheme/authority/encoding preserved; no Node dependency in browser semantic bundle |
| H2 | Live state | Open/change/close, unsaved sibling content, create/delete/rename, root discovery, startup requests and cancellation |
| H3 | Extension integration | Activation modes, status, existing Aura commands/grammar; no dependency on an authenticated org for language features |
| H4 | Provider coexistence | Built-in HTML/JS enabled/disabled; no duplicate or conflicting Aura results; unrelated HTML/JS/config documents untouched |

J1–J6 are **reachable obligations**, not claims all currently work reliably. Baseline defects get documented acceptance tests/decisions rather than copied. Additional markup tag-to-component navigation, exact controller-method navigation instead of file-start fallback, attribute-name completion in string literals, diagnostics, and Apex-aware action inference are enhancements, not prerequisites.

## 3. Do we need a language server?

No editor feature above intrinsically requires a separate server: VS Code provider registrations could call an Effect module directly. LSP is the **recommended integration**, not a semantic requirement.

| Option | Benefits | Cost / reason not preferred |
| --- | --- | --- |
| Effect language implementation + Node/browser LSP adapters | Existing client/provider integration; standardized positions/results/cancellation; heavy JS work off the extension host; one feature test surface in both hosts | Two transports and custom read-only workspace requests |
| Direct VS Code providers + same Effect implementation | No LSP serialization; direct `workspace.fs`/Services reuse; fewer lifecycle pieces | Synchronous TS work occupies extension host unless another worker/protocol is introduced; manual VS Code conversion/registration. Viable fallback for a much smaller Aura-only implementation. |
| Built-in JS + Aura-specific providers/static parser | Avoid duplicating generic JS inference; potentially smaller | Built-in JS is not an exported language-service object. Aura callback types/helper links require explicit analysis or a plugin/projection mechanism. Hosted virtual-workspace behavior and provider aggregation need proof. |
| Rewrite JS inference in Effect | Full ownership | Reimplements scope/type flow/JSDoc/incomplete-code behavior already provided by TS; not justified by these requirements. |

Start with subtraction: disable Tern's JS providers, include Aura declarations in the built-in JS project, and measure the remaining required gaps. LSP + a dedicated TypeScript engine is the fallback if those gaps justify it. Do not introduce Effect RPC beside LSP, borrow Apex's worker pools/batch compression, merge Aura into LWC, or invent a reusable language-server framework for one replacement. [Alternatives and provider composition evidence](aura-lsp-platform-research.md#4-replacing-tern-completionhover-alternatives).

## 4. Proposed implementation

The JavaScript projection/engine portions below describe the **fallback design**, not an unconditional requirement. If declarations plus built-in JS and a smaller Aura supplement satisfy the fixtures, delete those portions rather than implement them for architectural symmetry.

### Small, concrete modules

Keep `salesforcedx-aura-language-server` as the language package; keep `salesforcedx-vscode-lightning` as the host/commands package. No new extension package is necessary.

- **Aura language module:** small Effect interface for M1–M3/J1–J6. Internally combines HTML language service + component metadata + TypeScript language service. Returns existing LSP result types, not a parallel result hierarchy. Tests and LSP handlers use the same interface. I1 remains owned by LWC's existing Aura provider, verified through cross-extension tests rather than duplicated here.
- **Document state:** URI-keyed live buffers and file-backed snapshots, document versions, parsed markup, bundle membership. Effect `Ref`/immutable state; bounded Effect `Cache` for parsing keyed by URI and content version. No manual TTL/in-flight promise maps or process-global indexer/Tern singleton.
- **Workspace reads:** injected read-only Effect interface for the worker; actual LSP client adapter and test in-memory adapter are the two concrete implementations. Reuse existing read/stat/readDirectory/findFiles wire definitions. Do not reuse their current path-normalizing accessor unchanged.
- **Entrypoints/adapters:** Node/browser connections and thin LSP handler wiring. Client-side services remain in the extension host; the worker/server must never import `vscode` or resolve Services-extension dependencies.

Only add internal seams where behavior actually varies: workspace reads and transport. Use `Effect.Service` for canonical behavior; caller-provided infrastructure tags where implementations vary. Declare dependencies/layers once at startup. [Effect conventions](../.claude/skills/effect-best-practices/SKILL.md).

### Markup

Retain `vscode-html-languageservice` and existing standard/system JSON data. Replace module-global indexer/data-provider state with scoped Effect-owned state. Read current buffer content before stored file content. Derive ranges with `TextDocument.positionAt`/`offsetAt`, not `line-column`.

Preserve LWC's existing Aura data-provider path alongside AuraLS. Test combined completion/hover aggregation for LWC children and public properties. Only move that implementation if the characterization reveals a demonstrated ownership problem; reuse LWC metadata extraction rather than write another compiler/indexer. Narrowing AuraLS selectors must not narrow LWC's coverage of Aura markup.

Reuse `AURA_EXTENSIONS`, existing component naming/hover helpers where browser-safe; inspect implementations before importing the common barrel. Existing helpers with Node path assumptions need URI-native implementations or extraction, not browser polyfill dependence. Data provider uses the current component snapshot. Do not recreate unused tag-event notifications or the separate unused event-map structure.

Discover SFDX roots from configured package directories instead of hardcoded `force-app`, preserving internal `components/<namespace>/<bundle>` layouts. This is a required discovery fix for host parity, not a new metadata engine. Preserve initial multi-root identity; handle added/removed roots if advertising workspace-folder support. Non-Aura standalone LWC/monorepo activation is not itself evidence of Aura content. [Current discovery](../packages/salesforcedx-aura-language-server/src/context/auraContext.ts#L29-L115).

### JavaScript without Tern

Use `typescript`'s `createLanguageService` API, **not** a spawned `tsserver`, a generic JS/TS LSP package, or VS Code's private built-in service. Microsoft already uses an in-memory host in the Monaco browser worker. Host callbacks are synchronous: fetch inputs with Effect before invoking TS; never call async workspace reads from `getScriptSnapshot`. [First-party browser implementation and host constraint](aura-lsp-platform-research.md#a-typescript-language-service-api-inside-the-aura-server).

1. Bundle a bounded set of ECMAScript/DOM declarations and Aura API declarations with the server. No framework-JS directory traversal, runtime `require`, guessed `__dirname`, or code execution. Reuse an authoritative declaration source if one is found; otherwise derive reviewed declarations/docs from the currently shipped API resources. Inventory methods exposed today before deciding public/internal filtering. No filtered API-set change hidden inside dependency removal.
2. Represent the Aura top-level JS object in virtual source with contextual controller/helper/renderer types. Expose helper's object type through an internal virtual export/import; original files remain byte-for-byte untouched. Use TS AST parsing to find the expression; no regex-only JS rewriting. Respect explicit user JSDoc and positional parameter rules. Avoid contextualizing arbitrary nested functions.
3. Maintain mappings between original and virtual UTF-16 offsets. Map every completion edit, hover range, signature context, definition, type definition, and reference. Drop synthetic wrapper/declaration results unless they are intentional readable API targets. Never return virtual compiler filenames as workspace URIs.
4. Store original URI ↔ TS filename mapping explicitly. TS identifiers can be internal path-shaped names; output identity must recover the original URI, including authority and encoding. Isolate ambient Aura/bundle names; prove identical bundle names in different roots don't contaminate each other.
5. Map TS completion/entry details, quick info, definitions, type definitions, references, signature help into LSP types. Preserve functional results, not Tern's odd signature labels or broad origin-file ranges. References need explicit declaration filtering.
6. Make bundled declaration targets openable: small read-only content provider if needed, available on both hosts. Test actual VS Code navigation, not just URI generation. Preserve necessary docs/navigation information; do not ship 110 runtime framework JS files merely as an inference substrate.

General JS behavior is part of the reachable baseline, but **one editor should not receive two competing generic answers**. Default proposal: keep the TS engine internally for Aura inference; publish Aura-specific/contextual results where built-in JS already supplies generic results, with characterized generic fallback when built-in support is absent. Determine the exact suppression/ownership policy in the spike, not by assuming narrower selectors win. Hover providers merge; completion grouping follows selector scores, not selector specificity alone. [Aggregation evidence](aura-lsp-platform-research.md#b-let-built-in-javascript-support-own-general-js-add-aura-only-providers).

### Effect scheduling and lifecycle

- Use named `Effect.fn`, typed `Schema.TaggedError` failures, `Option` for absent semantic results, `Match` for dispatch. Derive LSP/TS types from those packages; validate custom JSON/config/resource data with schemas, not duplicate TS interfaces.
- Capture a coherent document/bundle snapshot per request. Serialize TS host mutation + synchronous query with an Effect semaphore; use bounded `Effect.forEach` for workspace reads. No mutable TS service shared across concurrent mutation/query paths.
- Validate the captured versions before publishing results; discard/recompute superseded work. Do not let an older file read overwrite a newer open-buffer version.
- Preserve received-event order: either apply buffer versions synchronously on notification receipt or require an applied-version barrier before requests query queued updates. A semaphore around TS alone does not order `didChange` processing against the next request. Generation-check async read commits against the latest live version.
- Use scoped streams/queues for document/file events; coalesce by affected URI/bundle and invalidate versioned caches. Subscribe before initial discovery and reconcile changes arriving during it. Never use a lossy sliding queue as the authoritative record of create/delete events without reconciliation.
- Bind each LSP cancellation token to the request fiber; unregister listeners in finalizers. Interruption stops async reads/waits; a synchronous TS query **cannot** be preempted by wrapping it in Effect. Measure worst-case query blocking and cancellation latency; bound project size or change execution design if necessary.
- Propagate interruption through outbound filesystem requests using LSP cancellation tokens, then to host handler fibers. Disposing registrations belongs to scope. Cancelling a wait is not proof that the underlying `workspace.fs` read aborted; preserve that distinction in tests/metrics.
- Register handlers before accepting traffic. Start expensive discovery after `initialized`, not a delay-zero timing workaround. Preserve buffers opened while indexing. Ready means initial required indexes are usable; track failure/loading separately.
- Own connections/listeners, worker/client, indexes, streams, and TS service in scopes. Explicitly dispose runtimes/scopes on deactivation, shutdown, exit/disconnect, or failed activation. Log typed failures; map them to LSP errors. Return empty/null for legitimate no-result cases, not swallowed failures.

### Desktop/web and Services reuse

- Use installed-compatible `vscode-languageclient/node` + IPC on desktop; `vscode-languageclient/browser` + worker on web. Servers use the corresponding `vscode-languageserver/node` or `/browser` entrypoint. Shared language modules import common/browser-safe types. Current `9.0.1` browser constructor differs from upstream main: pin a compatible client/server pair; no incidental LSP upgrade. [Version warning](aura-lsp-platform-research.md#1-desktopbrowser-lsp-supported-with-distinct-entry-points).
- Host owns filesystem access through existing Services `FsService`; initialize handlers before `client.start()`. Keep URI values through `URI`/`Utils` and serialized URI contracts; never round-trip arbitrary resources through `.fsPath`/`URI.file`. Read/stat/list/find only; writes/deletes are not required by this language module. [Existing handlers](../packages/salesforcedx-lightning-lsp-common/src/workspaceReadFileHandler.ts), [wire types](../packages/salesforcedx-lightning-lsp-common/src/lspCustomRequests.ts).
- Adapt the shared registration rather than duplicating it: read-only registration option, scoped disposables/cancellation, `FsService.readDirectoryWithTypes` instead of direct directory reads, and explicit discovery errors instead of `{ uris: undefined }`. Preserve existing LWC behavior while adding Aura's stricter path. Current registration installs deletion and lacks cancellation/disposable ownership; it is a reuse starting point, not already the complete Effect contract. [Handler limitations](../packages/salesforcedx-lightning-lsp-common/src/workspaceReadFileHandler.ts#L48-L50), [directory/error/delete handlers](../packages/salesforcedx-lightning-lsp-common/src/workspaceReadFileHandler.ts#L125-L229), [existing directory service](../packages/salesforcedx-vscode-services/src/vscode/fsService.ts#L199-L212).
- Reuse existing host runtime/scope, Settings/Workspace/Channel services and `FileChangePubSub` where it provides the needed watch events; prove reconciliation handles its sliding-buffer behavior. Do not duplicate watchers/FS/settings just to make them Effect-shaped. Preserve transport-independent protocol tests for open/change/close and watched files. [Runtime](../packages/salesforcedx-vscode-lightning/src/services/extensionProvider.ts), [file changes](../packages/salesforcedx-vscode-services/src/vscode/fileChangePubSub.ts), [watcher](../packages/salesforcedx-vscode-services/src/vscode/fileWatcherService.ts).
- Narrow feature selectors to Aura markup/bundle JS for all supported workspace schemes. JSON/XML/project configuration can be read/watched without registering completion/hover/signature providers for them. Dynamic root/scheme updates must not require a hidden extension reload.
- Build a true browser graph: no Node FS/path/events/util, dynamic requires, process launch, native modules, or unbundled node_modules. Add manifest `browser`, worker assets, compatible activation and virtual-workspace declarations; retain commands/grammars. Use existing bundling conventions; prove activation under the actual browser extension host. [Build guidance](Build.md), [current desktop-only packaging](../packages/salesforcedx-vscode-lightning/esbuild.config.mjs).

## 5. Sequenced implementation plan

Every phase has a stop/go gate. These are implementation work units, not new GUS records.

### 1 — Characterize requirements, before replacement

- [ ] Add nonempty black-box fixtures for M1–M3/J1–J6; trace current advertised capabilities + request/results against the packaged extension.
- [ ] Exercise automatic suggestions/resolve, hover, modifier-hover definition, signature help, plus explicit reference/type-definition commands. Compare Aura enabled/disabled to identify built-in contributions; do not infer feature ownership from visible UI alone.
- [ ] Cover controller/helper/renderer, renamed params, shadowing, helper aliases, chained Aura return types, JSDoc, ordinary JS/DOM, malformed code, closed/open siblings and live edits.
- [ ] Characterize I1 with Aura+LWC extensions enabled: LWC tag/public-property completion and hover inside Aura; distinguish results from each server and preserve one-way composition. Strengthen LWC's existing Aura tests and add real desktop/web E2E.
- [ ] Record intended-but-broken cases explicitly; approve semantic expectations rather than blessing empty snapshots. Audit external custom-method consumers and initialization/config writes.
- [ ] Gate: every retained capability has a meaningful fixture; each removed/custom contract has evidence and an explicit decision.

### 2 — Prove the smallest JavaScript bridge, then any necessary fallback

- [ ] From the actual Aura fixtures, identify the tsserver project/configuration VS Code loads and verify the Aura declaration file is in that project. Synthetic hosts may help isolate behavior but do not satisfy this check alone.
- [ ] With Tern JS providers absent, establish the ambient `$A` and ordinary-JS baseline using VS Code provider commands. Exercise the typed examples above and record concrete gaps; then check contextual controller parameters and sibling-helper members. Do not require every J1–J6/Tern behavior for this POC.
- [ ] If contextual/helper gaps block useful results, optionally try an extension-contributed tsserver plugin to measure how far it closes them. Do not make plugin implementation, a second TS language-service instance, complete source mapping, or production packaging unconditional work.
- [ ] Run the relevant provider-command tests in the actual desktop and browser extension hosts. Verify browser COI/semantic readiness and report any host-specific failure. Org setup and UI automation are not required.
- [ ] Gate: finish with either a working standard-Aura POC in both hosts, or a reproducible concrete blocker that explains why the TypeScript/subtractive approach cannot work. State explicitly that POC success is not production AuraLS parity or a production migration.

### 3 — Ship shared Effect document/workspace state + markup

- [ ] Create URI-native scoped document/file/index state; reuse metadata and host FS contracts; handle startup races and invalidation.
- [ ] Adapt existing host FS registration for scoped read-only/cancellable handlers and observable errors, with regression tests for LWC consumers.
- [ ] Implement markup completion/hover/definition in Effect around HTML service. Keep JS on the legacy path only during desktop migration; browser release is not considered done until JS parity exists.
- [ ] Keep scope in Aura package; extract shared browser-safe helpers only where LWC can continue using unchanged behavior.
- [ ] Gate: M1–M3/H1–H2 tests pass; initial/full-change sync, file events and status are truthful; no inherited config writes hidden in language state.

### 4 — Replace JavaScript and wire both hosts

- [ ] Promote the successful TS projection into the shared Effect module, with J1–J6 handlers and cancellation/error mapping.
- [ ] Add browser launch/bundle/manifest/activation; desktop retains current client integration. Resolve declaration navigation targets and selector/provider ownership.
- [ ] Separate retained project setup from language startup; verify Aura-only/LWC-only/both activation. Preserve existing create/rename and activation-mode behavior.
- [ ] Add Aura's existing component/app/event/interface template categories to Services' web bundle/manifest and verify create/custom-template/rename commands through existing Services APIs.
- [ ] Gate: same feature expectations through real desktop and browser clients; no worker Node dependencies, non-file URI corruption, unauthenticated-org dependency, or unrelated-document results.

### 5 — Remove Tern and packaging baggage

- [ ] Delete vendored `src/tern`, `src/tern-server`, patch and Tern-only typings/helpers/tests after replacing their useful tests. Remove dead internal/custom contracts only after phase 1 consumer checks.
- [ ] Remove Tern resource discovery, plugin `require`, Tern-copy build steps, special external bundling and legacy packaging needs demonstrated to be Tern-only.
- [ ] Remove Acorn 6/loose/walk, `line-column`, framework JS, and telemetry/other dependencies **only if** dependency/bundle inventory proves they have no remaining consumer. Keep needed metadata, declarations/docs, notices/license provenance. Do not delete an extension dependency merely because the server no longer needs it.
- [ ] Update Wireit inputs/outputs, manifests/OSS inventory, automation build tests, `knip.json` and Tern-specific lint exclusions. Do not weaken quality gates.
- [ ] Gate: production desktop/browser VSIXs contain required assets and no Tern runtime; old and new meaningful fixtures agree except approved defect corrections.

### 6 — Verification and release gate

- [ ] Run authoritative compile, lint, Effect diagnostics (including warnings/messages), tests, circular-dependency/knip and desktop/browser bundling checks for all affected packages; duplicate check. Confirm actual outputs, not a previous note.
- [ ] Run protocol integration fixtures through Node IPC **and browser message transport**, not only direct function tests. Verify truthful capabilities, request cancellation/errors, initialize/open races, shutdown/deactivation, close/reopen, and multi-root isolation.
- [ ] Run actual desktop + true VS Code web E2E with built-in providers present. Cover every M/J row and I1 Aura+LWC composition, plus extension commands/status/grammar and existing workspace-handler telemetry exclusions. Retain all four Aura feature specs; extend coverage using existing Playwright fixtures/helpers and add web fixtures/test scripts for lightning. Container runs are additional coverage, not a web substitute.
- [ ] Test `file`, hosted virtual scheme/authority, `memfs`, browser test scheme, Windows paths, encoded spaces/non-ASCII and Unicode positions. Returned definition/type/reference targets must actually open. Test unsaved buffers and sibling files after deletion/rename.
- [ ] Run extension-host profiling/performance fixtures from phase 2; rapid edits, repeated open/close, large bundle/core workspace, cancellation and worker failure/restart. Confirm no stale responses or memory growth outside accepted budgets.
- [ ] Inspect stable/prerelease package contents and install the packaged artifacts in both supported hosts; no reliance on development-only resources. Review Effect plan/diff and licenses; then staged prerelease rollout with documented known differences.

## Decisions not yet proven

1. **Bridge versus dedicated engine:** basic ambient `$A` and explicit-JSDoc typing were executed, as was a contextual projection probe. Verify built-in VS Code project inclusion and required callback/helper gaps first; full source mapping and J1–J6/browser parity remain unproven.
2. **Provider ownership:** independently owning all generic JS results is unnecessary if VS Code reliably supplies them in supported hosts. Removing generic fallback requires that proof, not an assumption.
3. **Aura API data source/target:** find reusable authoritative declarations, or maintain reviewed declarations derived from shipped resources. Exact target resource strategy must pass actual web navigation tests.
4. **Configuration/custom-contract removal:** settle hidden editor setup and external consumers before deletion.

These are bounded first-phase experiments/decisions. The rest of the plan depends on their results; it does not depend on preserving Tern's structure.
