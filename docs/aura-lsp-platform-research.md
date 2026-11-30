# AuraLS replacement: platform research

Source inspection: 2026-11-29. Companion research, not an implementation plan. **Verified** below means checked against source/docs, not executed in VS Code. No build, browser session, or behavioral/performance experiment was run.

Snapshots: local `salesforcedx-vscode` commit `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`; Apex `464be76546089455330cda35f4ac5b3dd21662b3`; VS Code `723015baec0b0f0a31f9ceb8e76dbf06b61e5e18`; LSP libraries `082e3b66b0370211bc1ca02ace3e8690322d56ca`; Monaco `e72f0cd8ae1683dd06f9dcf5a8b81738a3149073`.

## 1. Desktop/browser LSP: supported, with distinct entry points

- **Verified:** despite the repository name, `microsoft/vscode-languageserver-node` supports common, Node, and browser code. Browser support was introduced with protocol 3.16/client+server 7. Official imports are `vscode-languageclient/browser` and `vscode-languageserver/browser`; the browser server runs in a worker using `postMessage`. [Library history][lsp-history], [official web-extension guide][web-lsp].
- **Verified:** Node client transports include stdio, IPC, pipes, and sockets. Browser client wraps a worker in `BrowserMessageReader`/`BrowserMessageWriter`; browser server `createConnection(reader, writer)` shares the common server API. This supports a shared language engine with thin platform entry points—not an unchanged Node dependency graph. [Node transport enum][lsp-node], [browser client][lsp-browser-client], [browser server][lsp-browser-server].
- **Verified:** web extension entry point is manifest `browser`; `main` is Node. Web extension code runs in a browser worker, cannot spawn processes or use Node FS, and must access workspace/extension resources using `workspace.fs`; workers can host language servers. Web extension host is also supported on desktop. [Official web-extension guide][web-guide].
- **Verified:** virtual workspace identity is a URI, not necessarily `file:`. Official docs explicitly restrict `uri.fsPath` to `file:` resources and recommend `workspace.fs`. Scheme, authority, and path must survive URI handling. [Virtual workspace guidance][virtual-workspaces].
- **Version warning:** local LWC declares client/server `^9.0.1`. Its browser constructor is `(id, name, clientOptions, worker)`, matching the 9.0.1 release source. Current upstream main uses `(id, name, serverOptions, clientOptions)`; the history documents this breaking change. Do not copy current-main signatures into this repo without choosing a compatible version. [Local client manifest](../packages/salesforcedx-vscode-lwc/package.json), [local server manifest](../packages/salesforcedx-lwc-language-server/package.json), [9.0.1 constructor][lsp-browser-client-9], [current constructor][lsp-browser-client], [history][lsp-history].

## 2. Local LWC: concrete reuse candidates and limits

| Concern | Verified implementation |
| --- | --- |
| Desktop transport | `src/languageClient/node.ts:30–44`: Node `LanguageClient`, `TransportKind.ipc`; selector only `file:`. [Source](../packages/salesforcedx-vscode-lwc/src/languageClient/node.ts) |
| Browser transport | `src/languageClient/web.ts:27–29,60–77`: `new Worker(serverPath)`, browser `LanguageClient`; selector includes `file:` plus schemes from current workspace folders. [Source](../packages/salesforcedx-vscode-lwc/src/languageClient/web.ts) |
| Server platform split | `lwcServerNode.ts` uses Node `createConnection()`. `lwcServerBrowser.ts:23–25` uses browser message reader/writer over `globalThis`; both extend `BaseServer`. [Node](../packages/salesforcedx-lwc-language-server/src/lwcServerNode.ts), [browser](../packages/salesforcedx-lwc-language-server/src/lwcServerBrowser.ts) |
| Bundling | `esbuild.config.mjs:33–119` bundles the same server entry twice with compile-time `ESBUILD_PLATFORM`; Node and browser outputs are separate, browser server is an IIFE. `languageClient/index.ts` uses extension URI + `dist/web/lwcServer.js` in browser, `.fsPath` only for Node server launch. [Build](../packages/salesforcedx-vscode-lwc/esbuild.config.mjs), [launch](../packages/salesforcedx-vscode-lwc/src/languageClient/index.ts) |
| Open documents | `BaseServer` owns `TextDocuments(TextDocument)`, listens on the connection, requests full-change sync, and reads live request text from `documents.get(uri)`. [Source, lines 134–232,240–246](../packages/salesforcedx-lwc-language-server/src/baseServer.ts) |
| Unopened files | `LspFileSystemAccessor` sends custom `workspace/readFile`, `workspace/stat`, `workspace/readDirectory`, `workspace/findFiles` requests. No direct disk read in these accessor methods. [Source, lines 152–175,205–261](../packages/salesforcedx-lightning-lsp-common/src/providers/lspFileSystemAccessor.ts) |
| Client file access | `registerWorkspaceReadFileHandler` reads through services `FsService`, uses `workspace.fs.readDirectory`, and discovers files through `FsService.findFiles(RelativePattern)`. `FsService.readFile` itself uses `workspace.fs.readFile` and UTF-8 decoding. [Handlers, lines 101–150](../packages/salesforcedx-lightning-lsp-common/src/workspaceReadFileHandler.ts), [FS service, lines 35–40](../packages/salesforcedx-vscode-services/src/vscode/fsService.ts) |
| Handler startup | Extension registers workspace handlers **before** `client.start()` (`index.ts:148–153`). Server also delays indexing after returning initialize capabilities. Follow actual code rather than the handler doc comment saying “after start.” [Client](../packages/salesforcedx-vscode-lwc/src/index.ts), [server, lines 195–209](../packages/salesforcedx-lwc-language-server/src/baseServer.ts) |
| Wire URI shape | Read/stat/readDirectory params use `ReturnType<URI['toJSON']>` and receivers `URI.revive(params.uri)`. Find-files uses URI strings. This is a custom protocol, not a standard LSP filesystem feature; reuse sender **and** receiver contracts. [Types](../packages/salesforcedx-lightning-lsp-common/src/lspCustomRequests.ts), [receiver](../packages/salesforcedx-lightning-lsp-common/src/workspaceReadFileHandler.ts) |

**Verified limits, not a recommendation to duplicate them:** accessor stores only the first workspace folder URI; URI-to-path conversion strips leading slashes for non-file URIs; path-to-URI conversion special-cases `memfs` and otherwise falls back to `URI.file`. It imports `node:path`. Therefore current LWC is evidence of the client-mediated FS pattern, not proof of arbitrary-scheme/authority or multi-root correctness. Its browser selector is built from folders present at client creation. [Accessor, lines 55–149](../packages/salesforcedx-lightning-lsp-common/src/providers/lspFileSystemAccessor.ts), [selector construction](../packages/salesforcedx-vscode-lwc/src/languageClient/web.ts).

**Verified boundary:** LWC's JS completion branch returns custom component import names; template bindings come from extracted component members. `javascript/compiler.ts` calls `@lwc/compiler.transformSync` and `@lwc/metadata.collectBundleMetadata`. It is not a general JS type-inference service to substitute for Tern. [Completion, lines 258–293,318–335](../packages/salesforcedx-lwc-language-server/src/baseServer.ts), [compiler, lines 99–143](../packages/salesforcedx-lwc-language-server/src/javascript/compiler.ts).

**Verified cross-extension requirement:** Aura markup can contain LWC children using colon/camel-case tags (`c:lwcHelloWorld`); LWC markup cannot contain Aura children. LWC's server already handles completion/hover for LWC children inside Aura through `AuraDataProvider`, which exposes public attributes and tag descriptions from its component index. Its unit completion test expects `c:todoItem` and `c:todo` inside an Aura template. Preserve this behavior across AuraLS replacement rather than interpreting Aura's lack of an LWC index as absence of composition support. [Salesforce composition documentation](https://developer.salesforce.com/docs/platform/lwc/guide/interop-aura-composition.html), [completion/hover branches](../packages/salesforcedx-lwc-language-server/src/baseServer.ts#L285-L293), [hover](../packages/salesforcedx-lwc-language-server/src/baseServer.ts#L378-L385), [data provider](../packages/salesforcedx-lwc-language-server/src/auraDataProvider.ts), [completion test](../packages/salesforcedx-lwc-language-server/test/lwcServerNode.test.ts#L612-L628). These paths were inspected, not run in a combined VS Code session.

## 3. Referenced Apex repository: transferable patterns, not an Aura engine

- **Verified:** `packages/apex-lsp-vscode-extension/src/language-server.ts` selects a browser worker (`server.web.js`) + browser `LanguageClient`, or desktop Node client + `server-config`. Desktop `createServerOptions` specifies **stdio**, even though the Node server's comment says IPC. The launch configuration is the concrete transport evidence. [Client construction][apex-client], [desktop options, lines 283–300][apex-server-config], [Node server][apex-node].
- **Verified:** `apex-ls/src/server/webWorkerServer.ts` creates `BrowserMessageReader`/`BrowserMessageWriter`, calls `LCSAdapter.create`, then `connection.listen()`. `server/nodeServer.ts` uses Node `createConnection` and the same adapter factory. Platform entry points can share the semantic server without sharing runtime setup. [Browser][apex-web], [Node][apex-node].
- **Verified:** workspace ingestion is client-owned: `workspace-loader.ts:67–73` reads `workspace.fs.readFile(uri)`, decodes with `TextDecoder`, keeps `uri.toString()`, and sends `{uri, version, content, namespace}` through compressed workspace batches (`sendWorkspaceBatch`, then `processWorkspaceBatches`). It does not make a browser worker infer disk paths from a root URI. This is a bulk-content-transfer alternative to LWC's on-demand file requests. [Workspace loader][apex-loader].
- **Verified:** discovery examines each workspace folder. `workspace-find-files.ts` uses `workspace.findFiles` for known search-provider schemes and recursive `workspace.fs.readDirectory` for `memfs`/`vscode-test-web`. The comments' explanations about hangs/lazy search caches were **not reproduced** here. Only the branch behavior is verified. [Discovery][apex-find].
- **Verified:** `DocumentSelectorUtils.ts` explicitly distinguishes synchronization selectors from feature selectors; defaults include `file`, `apexlib`, `vscode-test-web`, `memfs`, and `reefs`, with configurable additional schemes. This is a useful precedent for separating config/source synchronization from language-feature coverage. Do not infer every advertised capability works identically for every scheme. [Selectors][apex-selectors].

**Proposed transfer:** reuse the small platform/URI/content-ownership ideas. Do not transplant Apex's compilation pools, SDK, batch compression, or Effect service topology without an Aura-specific need. No source inspected establishes an Apex facility that supplies Aura JavaScript inference.

## 4. Replacing Tern completion/hover: alternatives

### A. TypeScript language-service API inside the Aura server

**Verified feasibility, not Aura parity:** Microsoft's Monaco TS worker implements `LanguageServiceHost`, constructs `ts.createLanguageService(this)`, serves synchronized JS/TS models plus bundled `.d.ts` and extra libraries, and calls `getCompletionsAtPosition`, `getCompletionEntryDetails`, `getQuickInfoAtPosition`, and `getSignatureHelpItems`. Its `getScriptKind` recognizes `.js`; file reads/snapshots are in-memory. This is first-party browser-worker usage, not an assumption that Node `tsserver` can run unchanged in web. [Monaco worker][monaco-ts].

**Verified constraint:** TypeScript's documented host is synchronous and host-managed: input files, versions, snapshots, project membership, and threading belong to the host. Async LSP file requests cannot simply become an async `getScriptSnapshot`; fetch inputs first, then query an in-memory host. [TypeScript language-service architecture][ts-ls], [Monaco host implementation][monaco-ts].

**Proposed Aura work:** supply Aura API declarations, establish contextual types for controller/helper callback parameters, decide bundle/project isolation, preserve source-position mapping if adding virtual wrappers, and convert TS results to LSP. Ambient `$A` declarations alone do not establish callback parameter types. Prototype those cases, incomplete syntax, aliases, documentation, ES/DOM globals, hover ranges, cancellation responsiveness, startup cost, bundle size, and memory before choosing this route. None were tested here.

### B. Let built-in JavaScript support own general JS; add Aura-only providers

**Verified:** VS Code's TypeScript extension registers JS/JSX language descriptions; `languageProvider.ts` builds syntax selectors `{language}`. Its completion and hover registrations use that selector and request TS `completionInfo`/`quickinfo`; the browser extension uses a worker server. Thus a second generic JS provider overlaps, including non-file JS when its own selector permits it. Runtime capability/configuration gates still apply. [Language descriptions][vscode-js-languages], [selector and registration][vscode-ts-provider], [completion][vscode-ts-completions], [hover][vscode-ts-hover], [browser entry][vscode-ts-browser].

**Verified composition rules:** completion providers are grouped by selector score; providers within a group run in parallel, and a nonempty result stops lower-score groups. Hover providers all run and results merge. Adding a narrower filename pattern does **not** necessarily outrank a plain `javascript` selector: API matching takes the maximum matching part score, not a sum. Both can score 10. There is no demonstrated cross-provider deduplication guarantee. [API contract][vscode-api], [completion implementation, lines 290–320][vscode-suggest].

**Verified API limit:** the built-in TS extension's exported API v0 exposes `onCompletionAccepted` and `configurePlugin`; it does not export its `LanguageService` object. Registering a new provider is not direct access to the built-in TS engine. [Exported API][vscode-ts-api].

**Proposed:** preserve built-in general JS and offer only Aura-specific members/docs in Aura contexts. First verify built-in support in target hosted workspaces and with the extension disabled; prototype how Aura callback context gains types without editing customer source. Do not assume generated declarations or a TS plugin solves that automatically. Test merged results and duplicate hover/completion behavior in real desktop and browser sessions.

### C. Parser + static Aura definitions

**Verified building blocks:** Babel exposes `parse`/`parseExpression`, AST nodes/locations, modern JS syntax support, and optional error recovery; its docs explicitly say unrecoverable input may still throw. Local LWC already extracts metadata from parsed/transformed JS, but its extraction is LWC-specific. [Babel parser][babel-parser], [LWC compiler](../packages/salesforcedx-lwc-language-server/src/javascript/compiler.ts).

**Proposed:** recognize a bounded set of Aura contexts and produce members/docs from static definitions; leave ordinary JS to VS Code. This can avoid a second general inference engine, but a parser alone does not supply alias/type-flow inference or callback typing. Handling renamed parameters, nested functions/shadowing, helper aliases, chained returns, broken code at `component.`, ES/DOM members, and source ranges requires explicit behavior and tests. No package-size or parity claim is established by source inspection.

**Decision implication:** choose TypeScript LS if maintaining general JS inference independently is a requirement. Choose parser/static definitions + built-in JS only if the accepted parity boundary is deliberately Aura-specific. Browser compatibility alone does not decide between them; both need Aura fixtures and measured experiments.

## 5. Built-in editor UI can invoke LSP providers implicitly

**Registration is not usage telemetry.** `vscode-languageclient` converts advertised capabilities + selectors into VS Code API providers. Those providers forward actual calls to LSP requests. Source establishes possible/conditional invocation paths—not user counts, invocation rates, feature usefulness, or successful Aura results. [Registration selector fallback, lines 557–580][lsp-features], [completion][lsp-completion], [hover][lsp-hover], [definition][lsp-definition], [type definition][lsp-type-definition], [references][lsp-reference], [signature help][lsp-signature].

| UI behavior | Verified path and conditions |
| --- | --- |
| Quick suggestions while typing | `suggestModel.ts` cursor-change handling can call `_doTriggerQuickSuggest`; this checks `quickSuggestions`, context/focus, waits `quickSuggestionsDelay`, then calls `trigger({auto:true})`. `trigger` calls `provideSuggestionItems`. No explicit “Trigger Suggest” command is required. [Source, lines 375–418,460–528,608–665][vscode-suggest-model] |
| Trigger-character completion | `suggestModel.ts:240–287,321–327` checks `suggestOnTriggerCharacters`, collects matching providers' characters, and listens to `editor.onDidType`. It can request completion automatically, subject to its context checks. [Source][vscode-suggest-model] |
| Completion item resolve | `suggestWidget.ts:382–455` resolves the newly focused item using `item.resolve(token)`, independently of whether the details pane is visible. `suggest.ts:123–161` caches resolves and calls `provider.resolveCompletionItem` when present. LSP client installs that callback only when `resolveProvider` is advertised. This is focus/selection, not necessarily acceptance, and not “every item is always resolved.” [Widget][vscode-suggest-widget], [item resolver][vscode-suggest], [LSP adapter][lsp-completion] |
| Ordinary hover | `contentHoverController.ts` listens to mouse movement and checks configured hover mode; `MarkdownHoverParticipant.computeAsync` gets registered hover results; `getHover.ts` calls matching providers in parallel. [Controller, lines 95–111,266–275][vscode-hover-controller], [participant, lines 169–191][vscode-hover-participant], [provider dispatch, lines 27–40][vscode-get-hover] |
| Definition link/preview on modifier-hover | `goToDefinitionAtPosition.ts` listens to link-gesture mouse movement/relevant keydown and calls `findDefinition` before a navigation click. It requires an eligible content word, configured trigger modifier, and a definition provider. `clickLinkGesture.ts` maps the modifier to Cmd on macOS/Ctrl elsewhere when multicursor uses Alt; when multicursor uses Ctrl/Cmd, the definition modifier is Alt. This is not plain mouse hover or a type-definition request. [Definition contribution, lines 56–61,111–168,284–300][vscode-definition-hover], [gesture/options][vscode-link-gesture] |
| Automatic signature help | `parameterHintsModel.ts` subscribes to `onDidType`, collects all matching providers' signature trigger/retrigger characters, and triggers help when enabled and the final typed character matches; active hints may retrigger on content/cursor changes. `doTrigger` calls `provideSignatureHelp`. Trigger lists are aggregated across providers, not a guarantee a particular provider's own trigger caused every call. [Source, lines 87–90,200–204,250–315][vscode-parameter-hints] |

**Current Aura registration scope verified:** lightning client selector covers HTML and JS on `file`/`untitled`, plus JSON/XML on `file`, without an Aura filename pattern. Server advertises completion+resolve, signature help on `(`, references, hover, definition, and type definition in the initialize result regardless of request document. JSON/XML inclusion is commented as synchronization for workspace configuration, but the capability adapters use the same broad selector unless separately constrained. [Client, lines 152–167](../packages/salesforcedx-vscode-lightning/src/index.ts), [capabilities, lines 140–166](../packages/salesforcedx-aura-language-server/src/auraServer.ts), [adapter fallback][lsp-features].

**Implication, not a measured claim:** removing these handlers/capabilities can change editor-driven behavior even when no extension command explicitly invokes them. The verified automatic definition path is `definition`, not `typeDefinition`; this research does not establish automatic reference/type-definition frequency. Parent inventory should separately decide semantics, registration scope, and parity obligations for each method. Broad registration is neither proof that all handlers are useful outside Aura nor proof that they are unused.

## Unverified items to retain in the final plan

- Aura semantic parity of each replacement, including implicit requests and incomplete source.
- Actual built-in JS coverage in supported Salesforce browser filesystem providers; no provider was launched here.
- Correct round trips for scheme, authority, percent encoding, Windows paths, multiple roots, and unsaved buffers versus client FS reads.
- Performance, download size, startup/indexing time, cancellation latency, and memory of a chosen engine.
- Whether to narrow feature registrations while retaining broader synchronization. Apex offers a precedent, not a ready-made Aura policy.

[web-guide]: https://code.visualstudio.com/api/extension-guides/web-extensions
[web-lsp]: https://code.visualstudio.com/api/extension-guides/web-extensions#language-server-protocol-in-web-extensions
[virtual-workspaces]: https://code.visualstudio.com/api/extension-guides/virtual-workspaces
[lsp-history]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/README.md
[lsp-node]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/node/main.ts#L30-L35
[lsp-browser-client]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/browser/main.ts
[lsp-browser-client-9]: https://github.com/microsoft/vscode-languageserver-node/blob/release/client/9.0.1/client/src/browser/main.ts#L16-L24
[lsp-browser-server]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/server/src/browser/main.ts
[apex-client]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-lsp-vscode-extension/src/language-server.ts
[apex-server-config]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-lsp-vscode-extension/src/server-config.ts#L283-L300
[apex-node]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-ls/src/server/nodeServer.ts
[apex-web]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-ls/src/server/webWorkerServer.ts
[apex-loader]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-lsp-vscode-extension/src/workspace-loader.ts
[apex-find]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-lsp-vscode-extension/src/workspace-find-files.ts
[apex-selectors]: https://github.com/forcedotcom/apex-language-support/blob/464be76546089455330cda35f4ac5b3dd21662b3/packages/apex-lsp-shared/src/document/DocumentSelectorUtils.ts
[monaco-ts]: https://github.com/microsoft/monaco-editor/blob/e72f0cd8ae1683dd06f9dcf5a8b81738a3149073/src/languages/features/typescript/tsWorker.ts
[ts-ls]: https://github.com/microsoft/TypeScript/wiki/Using-the-Language-Service-API
[babel-parser]: https://babeljs.io/docs/babel-parser
[vscode-api]: https://code.visualstudio.com/api/references/vscode-api#languages
[vscode-js-languages]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/configuration/languageDescription.ts
[vscode-ts-provider]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/languageProvider.ts#L51-L98
[vscode-ts-completions]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/languageFeatures/completions.ts
[vscode-ts-hover]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/languageFeatures/hover.ts
[vscode-ts-browser]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/extension.browser.ts
[vscode-ts-api]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/api.ts
[lsp-features]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/features.ts#L557-L580
[lsp-completion]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/completion.ts#L99-L154
[lsp-hover]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/hover.ts
[lsp-definition]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/definition.ts
[lsp-type-definition]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/typeDefinition.ts
[lsp-reference]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/reference.ts
[lsp-signature]: https://github.com/microsoft/vscode-languageserver-node/blob/082e3b66b0370211bc1ca02ace3e8690322d56ca/client/src/common/signatureHelp.ts
[vscode-suggest-model]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/suggest/browser/suggestModel.ts
[vscode-suggest-widget]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/suggest/browser/suggestWidget.ts#L382-L455
[vscode-suggest]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/suggest/browser/suggest.ts
[vscode-hover-controller]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/hover/browser/contentHoverController.ts
[vscode-hover-participant]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/hover/browser/markdownHoverParticipant.ts#L169-L191
[vscode-get-hover]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/hover/browser/getHover.ts#L27-L40
[vscode-definition-hover]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.ts
[vscode-link-gesture]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/gotoSymbol/browser/link/clickLinkGesture.ts
[vscode-parameter-hints]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/src/vs/editor/contrib/parameterHints/browser/parameterHintsModel.ts
