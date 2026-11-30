# W-25067191: naive TypeScript for standard Aura

Isolated spike, not a production migration. No Tern, second TypeScript engine, org, or customer-file edits. Generated extension registers **no language providers**: its probe calls VS Code's built-in completion, hover, signature, and definition commands.

## Measured result

| Case | Desktop | True browser, COI |
| --- | --- | --- |
| Ambient standard API completion, event alias flow, localization hover/signature/declaration definition | Pass | Pass |
| Unrelated configured project and declarations-absent negatives | Pass | Pass |
| Exact original hover/completion ranges; controller bytes unchanged | Pass | Pass |
| Ambient-only positional component/event/helper inference | Absent, expected | Absent, expected |
| Experimental plugin positional component/event and sibling helper completion/definition | Pass | Pass |
| Typed formatDate signature (all three parameters), declarations restored positive control | Pass | Pass |

Hosts: VS Code 1.148.0, commit `661626d0e72f97806550790a98fb87116c9db825`. Desktop uses local Node extension host and `file:`. Browser uses Chromium, `vscode-test-web://mount/`, `crossOriginIsolated: true`, `typeof process === 'undefined'`, no remote extension host. Built-in browser worker source identifies TypeScript 6.0.3; desktop package/runtime plugin log identifies 6.0.3. See `evidence/*.json`, raw `generated/*Ambient.log` / `*Plugin.log`, and `docs/W-25067191-aura-ts-poc-results.md`.

Only the fixture and built-ins run; the browser also needs test-web's filesystem fixture extension. No Lightning/LWC/Core/Services extension can mask results.

## Reproduce from repository root

```sh
pnpm install --frozen-lockfile
POC=packages/salesforcedx-vscode-lightning/test/auraTsPoc
node "$POC/build.mts" --ambient-only
node "$POC/integration.mts" --ambient-only
env -u ELECTRON_RUN_AS_NODE node "$POC/desktop.mts" > "$POC/generated/desktopAmbient.log" 2>&1
pnpm exec vscode-test-web --browser=chromium --headless --coi --quality=stable --commit=661626d0e72f97806550790a98fb87116c9db825 --extensionDevelopmentPath="$POC/generated" --extensionTestsPath="$POC/generated/dist/hostTest.cjs" --verbose --printServerLog "$POC/generated/workspace" > "$POC/generated/browserAmbient.log" 2>&1
node "$POC/build.mts"
node "$POC/integration.mts"
env -u ELECTRON_RUN_AS_NODE node "$POC/desktop.mts" > "$POC/generated/desktopPlugin.log" 2>&1
pnpm exec vscode-test-web --browser=chromium --headless --coi --quality=stable --commit=661626d0e72f97806550790a98fb87116c9db825 --extensionDevelopmentPath="$POC/generated" --extensionTestsPath="$POC/generated/dist/hostTest.cjs" --verbose --printServerLog "$POC/generated/workspace" > "$POC/generated/browserPlugin.log" 2>&1
node "$POC/capture.mts"
node "$POC/snapshotCache.mts"
pnpm exec tsc -p "$POC/tsconfig.json"
pnpm exec eslint "$POC"/*.{ts,mts} --no-warn-ignored
pnpm exec effect-language-service diagnostics --project "$POC/tsconfig.json" --lspconfig '{}'
pnpm --filter salesforcedx-vscode-lightning compile
pnpm --filter salesforcedx-vscode-lightning lint
pnpm --filter salesforcedx-vscode-lightning test
pnpm --filter salesforcedx-vscode-lightning vscode:bundle
pnpm check:dupes # Currently fails: 148 clones, 1.51%; none in auraTsPoc.
```

Desktop executable defaults to `/Applications/Visual Studio Code.app/Contents/MacOS/Code`; override `AURA_POC_VSCODE_EXECUTABLE`. Launcher uses a short temporary user-data path to avoid macOS Unix socket path-length failure. Run hosts sequentially: declarations-absent test temporarily empties the generated declaration file and restores it. Browser fixture writes are in-memory; `capture.mts` extracts its JSON evidence from runner stdout. Browser quality/commit and `--coi` are material, not optional.

`generated/` is ignored/disposable; building regenerates its manifest, bundles, physical plugin dependency, JS workspace and declarations. `--ambient-only` removes the plugin contribution entirely. `hostTest.ts` exports the real extension-host `run()` wrapper; `probe.ts` is its command adapter. `integration.mts` independently uses real TypeScript server Session/config discovery (not explicit declaration roots).

## Browser snapshot cache bug: fixed

Browser plugin imports are asynchronous. Unlike synchronous desktop loading, the original TypeScript program can already exist when `create` replaces `getScriptSnapshot`. With unchanged script/project versions, TypeScript keeps that program. The plugin nevertheless forwarded original offset **50 to 171** after adding private JSDoc: the actual program still contained the unmodified **287-character** controller. Results were warning/word completions, not semantic members. This was not a URI mapping or plugin-loading failure.

The fix gives projected scripts and the project distinct version suffixes. `snapshotCache.mts` reproduces both cache layers without VS Code: snapshot replacement alone remains stale; changing only project version also remains stale; changing both refreshes the source. `evidence/browserSnapshotRegression.json` preserves real browser before/after diagnostics: unprojected source + warning `isEmpty`, then projected source + method `isEmpty`. Its historical debug runs precede the later signature/restoration assertion additions. Raw logs are `generated/browserDebug.log` / `browserDebugFixed.log`; `capture.mts --snapshot-regression` additionally extracts them when present. Current four host evidence files each retain all 12 provider payloads and all 18 passing assertions; completion captures retain relevant members and total count, not every global suggestion.

## Scope and limitations

Ambient declarations prove standard APIs and return-type flow without any full Aura language server. They do not supply positional callback types or infer sibling helpers. The declaration subset is manually reviewed, not a complete API extractor. `$A.get('e.*') -> AuraEvent` and component `get('c.*') -> AuraAction` are explicit POC overloads, not return types claimed from public JSDoc. Undefined/null results are retained for component lookup/events/date parsing.

Runtime-checked corrections: `Action.setParams` returns `void`, `util.toggleClass` returns `boolean` (optional condition), `localizationService.formatNumber` accepts only a number. `declarationTypes.ts` guards these contracts at compile time. Deliberately omitted valid-call variants include Action callback state/storable options, localization `isAfter` string/number arguments, `parseDateTime` strictParsing, `formatDateTime` locale, component `find({ instancesOf })`, and `$A.getComponent(Element)`. These are incomplete declarations, not claims those calls are invalid Aura.

Plugin experiment uses the **injected** TypeScript parser/service, private JSDoc insertion for controller/renderer convention parameters, and a private default export for sibling Helper objects. Arbitrary Helper parameters are **not** forced to AuraComponent. Session tests cover a warmed open helper followed by an actual unsaved `change`: replacement/removal, updated definition coordinates and string return inference. They also cover positional aliases and nested parameter shadowing. Typed assertions reject word-warning suggestions. The plugin drops warning suggestions to avoid exposing inserted JSDoc/export words.

**Plugin is not fully editor-safe.** Only selected completion/hover/signature/definition spans are mapped. References, rename, diagnostics, refactors, formatting, completion-details and code-action edits delegate against transformed snapshots **without mapping**; those operations can use incorrect source coordinates. Do not enable globally or ship this implementation. Desktop and browser now pass the bounded provider assertions; this is not a production migration.

Not tested: renderer behavior, helper deletion/rename, explicit-JSDoc interactions, CRLF/Unicode/malformed source, close/reopen restoration, identical bundles in multiple projects, perf/cancellation, VSIX packaging. Existing JSDoc-tagged functions are skipped; no complete annotation-precedence policy. Path gate is `/aura/<bundle>/*Controller|Helper|Renderer.js`, not full SFDX root discovery.
