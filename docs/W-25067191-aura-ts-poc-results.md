# W-25067191 — naive TypeScript for standard Aura

## Verdict

**Standard Aura API assistance works without Tern or a full Aura LS, on desktop and in a real browser.** Scoped ambient declarations plus the built-in JavaScript/TypeScript extension provide typed completion, alias return-type flow, localization hover/signatures and declaration navigation. No change to customer JavaScript is needed.

**Bounded desktop + browser POC complete; not a complete replacement.** Ambient declarations do not type positional controller parameters or find sibling helpers. The optional snapshot plugin demonstrates these in both real hosts and a TypeScript server Session. Its browser cache-invalidation bug is now fixed and reproduced independently. Do not ship this plugin: several editor operations still lack reverse coordinate mapping, and declarations cover only a subset.

## Environment and isolation

- Integrated checkout: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/witty-panda`, branch `sm/W-25067191-aura-ts-poc-results`.
- Original POC source: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/aura-ts-poc-w25067191`, branch `sm/W-25067191-aura-ts-poc`. Host captures were produced in that source checkout; fixture and six structured evidence JSON files were copied unchanged. Host captures were not rerun in the integrated checkout.
- No commits, pushes, merges or GUS writes.
- VS Code desktop/web: 1.148.0, commit `661626d0e72f97806550790a98fb87116c9db825`.
- TypeScript: 6.0.3. Desktop package and plugin's injected-runtime log agree. Browser's fetched `dist/browser/typescript/tsserver.web.js` exports version getters resolving to `6.0` / `6.0.3`; `evidence/browserTypeScriptWorker.json` records the actual source hash/version. The browser plugin also logs its injected 6.0.3 runtime. No TypeScript runtime is bundled into the fixture plugin.
- Desktop: installed `/Applications/Visual Studio Code.app/Contents/MacOS/Code`, local Node extension host, `file:` documents.
- Browser: headless Chromium through `@vscode/test-web` 0.0.81, `--coi`, `crossOriginIsolated: true`, `typeof process === 'undefined'`, no `remoteName`, `vscode-test-web://mount/` documents. Not browser UI backed by remote Node.
- Fixture + built-ins only (plus test-web's filesystem fixture). Active-extension evidence excludes Salesforce Lightning, LWC, Core and Services. Fixture registers a probe command, **no completion/hover/signature/definition providers**.

## Provider assertions

`hostTest.ts` exports the real extension-host `run()`. It activates the fixture and calls `auraTsPoc.probe(file, UTF16Offset)`. Probe calls `vscode.executeCompletionItemProvider`, `vscode.executeHoverProvider`, `vscode.executeSignatureHelpProvider`, and `vscode.executeDefinitionProvider` directly. It does not drive UI suggestions or substitute a test language service.

| Assertion | Desktop ambient | Browser ambient | Desktop plugin | Browser plugin |
| --- | --- | --- | --- | --- |
| Semantic readiness | Pass | Pass | Pass | Pass |
| `$A.util` typed Method completion | Pass | Pass | Pass | Pass |
| `$A.get('e.c:ready')` alias typed event members | Pass | Pass | Pass | Pass |
| Localization typed completion/hover/signature | Pass | Pass | Pass | Pass |
| Declaration definition | Pass | Pass | Pass | Pass |
| Hover exact original range: line 8, characters 27–37 (zero-based) | Pass | Pass | Pass | Pass |
| Completion exact original insert/replace ranges | Pass | Pass | Pass | Pass |
| Unannotated component/event/helper context | Correctly absent | Correctly absent | Pass | Pass |
| Helper original definition: line 0, characters 3–7 | Not supplied | Not supplied | Pass | Pass |
| Unrelated project and declaration-absent negatives | Pass | Pass | Pass | Pass |
| Typed positive control after declarations restored | Pass | Pass | Pass | Pass |
| Controller unchanged | Pass | Pass | Pass | Pass |

Ambient mode has **no `typescriptServerPlugins` contribution**. Method-kind assertions reject text/word fallback. Contextual component/event assertions additionally require typed hover (`AuraComponent` / `AuraEvent`), not merely matching labels. Signature assertion requires the exact typed `formatDate(value: Date | string | number, format?: string, locale?: string): string` label and three parameters; full signature payload is retained. Definition/completion/hover coordinates refer to original documents, not projected JSDoc. Source bytes are compared after requests. Generated declarations are restored after their negative test, including failure cleanup, followed by a typed positive recovery assertion.

`integration.mts` additionally verifies TypeScript Session config discovery, parameter aliases, nested parameter shadowing, original helper definition offsets, and **actual unsaved `change` after opening/warming the helper**, member replacement/removal, updated helper definition line/column and a string return hover. Helper arguments are no longer assumed to be components; only controller/renderer convention parameters receive injected JSDoc.

## Browser plugin root cause and fix

Browser plugins import asynchronously; the original program can be cached before plugin `create` runs. The POC replaced `getScriptSnapshot` but left script/project versions unchanged. TypeScript therefore reused unprojected source while the wrapper forwarded projected offsets. Browser diagnostics show original offset **50 → 171**, yet `getProgram().getSourceFile(file).text` was still the original **287-character** controller. `isEmpty` was only a warning/word suggestion. The plugin loaded correctly with injected TS 6.0.3; the virtual URI path matched correctly.

Fix: suffix the project version and projected script versions so TypeScript invalidates both caches. With the same browser/COI/virtual filesystem, diagnostics then show private JSDoc in the actual program and method-kind `isEmpty`; all provider assertions pass. `snapshotCache.mts` independently reproduces the cache behavior in TS 6.0.3: changing snapshots alone stays stale; changing only project version stays stale; changing both refreshes. No second TypeScript service or new source-map architecture was added.

`evidence/browserSnapshotRegression.json` contains decoded before/after browser diagnostics and assertion matrices from `generated/browserDebug.log` / `browserDebugFixed.log`. These historical root-cause runs precede later declaration-contract/signature/restoration refinements. The four main evidence files are the latest complete reruns, not those historical runs.

## Evidence and reproduction

Fixture root: `packages/salesforcedx-vscode-lightning/test/auraTsPoc/`.

- Durable structured evidence: `evidence/desktopAmbient.json`, `browserAmbient.json`, `desktopPlugin.json`, `browserPlugin.json`.
- Ignored `generated/` logs and build outputs are disposable and were intentionally excluded from integration; the README commands regenerate them. The original source worktree logs are not copied.
- Source-worktree verification logs were `generated/install.log`, `integrationAmbient.log`, `integration.log`, `snapshotCache.log`, `typecheck.log`, `lint.log`, `effectDiagnostics.log`, `packageCompile.log`, `packageLint.log`, `packageTest.log`, `packageBundle.log`, and `dupes.log`; they are not part of the integrated fixture.
- Exact rerunnable commands and executable override: fixture `README.md`. `capture.mts` extracts browser evidence from stdout because test-web's filesystem writes are in-memory. Evidence events encode JSON as base64 to survive console/Effect logger quoting; durable JSON is decoded, not reconstructed from expectations.

All four latest captures retain **12/12 provider payloads and 18/18 passing assertions**, host identity, negatives and restored positive. Relevant typed completion entries, original ranges and full signatures are retained; global suggestion lists are reduced to counts. TS log excerpts select startup/version/plugin/error-loading events, not every request whose pathname contains the POC name. The source-worktree desktop's additional JSON was `generated/workspace/hostEvidence.json`; it was disposable and is not copied.

Initial desktop launch failures were corrected, not treated as environment impossibility: the actual executable is `MacOS/Code`, not `MacOS/Electron`; the default worktree-based user-data path exceeded macOS Unix socket length. Launcher now uses a short temporary user-data directory. `ELECTRON_RUN_AS_NODE` is removed only for launching Electron. No security/COI bypass or quality-gate skip is used.

Removed the redundant browser package.json HTTP lookup that produced `Invalid base URL` from the worker's opaque location. Desktop package reads remain; browser version evidence comes from fetched worker source/hash and injected-runtime logs.

## Verification and remaining limits

Source-worktree verification passed: frozen pnpm install; both fixture builds; all four real host runs; fixture TypeScript check (including compile-only declaration contracts); Prettier check; explicit fixture ESLint; Effect CLI diagnostics across 10 fixture files (0 errors/warnings/messages); both tsserver Session modes; snapshot-cache reproduction; Lightning package compile/lint/test/bundle. Package test reports 5 passing tests. Package lint exits successfully with 75 warnings outside the fixture; explicit fixture lint has none. Package compile/bundle commands used Wireit's unchanged-input cache on the latest source invocation. Generated bundles use the repository's existing `dist/` convention, not source-file lint suppressions. Real host results are separate from tsserver-only results. A nested Effect-review agent could not launch because this subagent was already at the configured depth limit; CLI diagnostics and manual review were completed.

Destination integration verification: `pnpm install --frozen-lockfile`, ambient-only fixture build/integration, plugin fixture build/integration, `snapshotCache.mts`, fixture `tsc`, ESLint, Effect diagnostics, targeted Prettier, and Lightning package compile/lint/test/`vscode:bundle` all passed. The package test run reported 5 passing tests; package lint had 0 errors and 75 warnings outside this fixture. The first direct ESLint attempt preceded building the local ESLint rules; after `pnpm --filter @salesforce/eslint-plugin-vscode-extensions compile`, fixture ESLint passed. Targeted Prettier passed; the broader first check included machine-generated JSON and disposable output, so those files were intentionally excluded. The host captures remain attributable to the original source worktree and are not claimed as destination reruns.

Repository `pnpm check:dupes` **fails**: 148 clones, 1.51% versus 0% threshold. The inspected JSON report has no `auraTsPoc` matches. No claim that this failure predates the spike; no gate weakened. Full monorepo test/compile/knip and VSIX packaging were not run.

The plugin is **not fully editor-safe**: references, rename, diagnostics, refactors, formatting, completion-details and code-action edits delegate against transformed snapshots without reverse mapping. They can return wrong coordinates. Only selected completion/hover/signature/definition paths are mapped/tested. Warning suggestions are dropped to avoid exposing inserted private JSDoc/export words.

Other untested areas: renderer behavior; helper deletion/rename; explicit JSDoc precedence; CRLF/Unicode/malformed source; close/reopen restoration; identical bundles across projects; performance/cancellation. Aura path matching is a narrow filename gate, not full package-root discovery. Declaration coverage is a subset, with explicit modeled event/action overloads rather than pretending undocumented return types were extracted. `$A.getComponent` retains `undefined`.

Reviewed runtime contracts now correctly model `Action.setParams -> void`, `util.toggleClass -> boolean`, and one-argument `localizationService.formatNumber`. Compile-only assertions guard these. Omitted valid-call variants (not claimed invalid): Action callback-state/storable options; localization `isAfter` string/number inputs, `parseDateTime` strictParsing, `formatDateTime` locale; component `find({ instancesOf })`; `$A.getComponent(Element)`. No claim of complete Aura declarations.
