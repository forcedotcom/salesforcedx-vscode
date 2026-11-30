# Historical W-25067191 production host verification — superseded

## Scope correction — captures below are historical

User requested Aura-only work. LWC/common workspace/indexer/compiler/provider/schema/detector refactors have been reverted; Aura metadata is now local to the Aura package. Previous **60/60** captures, VSIX hashes, source links, and counts below do **not** validate the current tree. Fresh installed desktop/browser verification must replace them before current production acceptance is claimed. Historical artifacts are preserved, not relabeled. The current fixture uses baseline lowercase LWC contribution checks rather than requiring LWC name/doc-lookup fixes; all Aura/controller/helper/`$A` checks remain.

## Current Aura-only source verification

- Checkout: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/witty-panda`; HEAD remains `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`, branch `sm/W-25067191-aura-ts-poc-results`. Nothing staged or committed.
- `pnpm install`, root `compile`, `lint`, `check:knip`, `check:scripts`, `check:effect-diagnostics`, and `test:scripts` pass. Script tests: **188/188**. An initial heavily concurrent run timed out in script/ESLint tests; the unchanged gates passed on rerun without changing tests, timeouts, severities, or rules.
- All **77** installed Effect diagnostics apply to Aura, plugin, Lightning, their test/script/declaration projects, and common's focused `tsconfig.protocol.json`. Untouched common/LWC legacy projects retain the original ratchet. Changed shared protocol source/tests remain included in full ESLint checks.
- Fresh package tests: common **145**, LWC server **133**, Aura **28**, TypeScript plugin **52**, Lightning **24**, LWC extension **118**: **500 passing tests**, no skips. Aura includes **14** schema/formatter regressions and **9** real JSON-RPC markup-server tests.
- Lightning's complete `test:compile` and common's focused protocol `tsc` pass. Separate legacy common/LWC test-project `tsc` commands still fail: common's unchanged dynamic `vi.mock(import('../src/shared'))` produces TS2835; LWC has nine unchanged missing `@lwc/errors` exports, callback/type, and protected-context diagnostics. Both exact failure sets were reproduced on archived HEAD with its independently installed dependencies and normal package compilation. No legacy source/tests/config were changed to mask them.
- Lightning, Services, and LWC **68.17.4 VSIXs** rebuilt successfully, including desktop/browser bundles. Generated Services-types version synchronization is build fallout, not a retained change.
- `check:dupes` fails the unchanged **0%** threshold: **136 clones / 1.39%**. Fresh raw-HEAD scan with the same installed jscpd/config: **148 / 1.51%**. All **136** current fragments match baseline exactly; zero new fragments. No duplication settings changed.
- LWC language-server implementation/tests/config/manifests have zero diff. LWC extension has only two `process-global.js` bundle-cache input entries; its implementation/tests/esbuild config are restored. Common base classes, inheritance, indexer/rendering types, detector/configuration, helpers, and root exports match HEAD.
- Installed desktop/browser and Playwright were **not rerun** after this scope correction. Rebuilt VSIXs are ready for fresh host verification; historical evidence below remains historical.

## Historical validation, 2026-11-30

All four installed-host captures were rerun after the former shared attribute-schema changes and valid empty-source-member fix, using the then-rebuilt VSIX hashes below. Prior production captures are preserved in `evidence/preWorkspaceContext/` and `evidence/preAttributeSchema/`; historical Aura POC evidence was not changed.

## Measured production results

Evidence: `packages/salesforcedx-vscode-lightning/test/productionAuraHost/evidence/`. The fixture registers **no language providers or commands**. Lightning, Services, and LWC are extracted production 68.17.4 VSIXs, not development-linked extensions. `hostArtifacts.json` records their SHA-256 hashes and both TypeScript versions.

Final four-host captures ran after Playwright without further packaging. All three manifest hashes were recomputed from the final VSIX files and matched.

Final captures completed at **17:47 UTC**. `verification.json` derives counts from the actual capture payloads; enabled hosts have **60 true checks each**, off controls have **3 each**. Browser evidence confirms `memfs:/aura-production`, COI true, no Node `process`, and no remote host. No authenticated org was used.

| Host | Checks | Runtime |
| --- | --- | --- |
| Desktop | 60/60 | Actual VS Code application, local Node host, `file:` |
| Pure browser | 60/60 | Chromium, Services-owned `memfs:/aura-production`, COI true, `typeof process === 'undefined'`, no remote host |
| Desktop activation off | 3/3 | Ordinary typed JS positive control; contextual assistance/config creation absent |
| Browser activation off | 3/3 | Same controls in the browser worker |

VS Code 1.148.0, commit `661626d0e72f97806550790a98fb87116c9db825`; built-in TypeScript 6.0.3 on both hosts. The plugin loads from the installed VSIX's physical `node_modules/@salesforce/aura-typescript-plugin`, not the workspace package or a second TypeScript runtime.

Verified on both hosts:

- Typed `$A` APIs, event aliases, controller/renderer parameters, helper members, aliases and explicit JSDoc; documentation, signatures, exact original helper definitions and provider ranges. Controller/helper `this` completions, exact controller `this.other` definition, string return flow, and contextual-parameter return flow through `this` calls.
- Real unsaved helper changes; mapped rename/reference ranges; original JS unchanged; no companion filenames/identifiers in results; unrelated project exclusion.
- Actual markup worker: system completion, custom hover, binding definition. Actual LWC provider: `c:productionCard`, original `recordId`/`foo_bar`/`fooBar`/`URLValue` properties, ordinary LWC completion, no reverse Aura suggestions.
- Seven attribute-schema checks: typed Aura Markdown; absent-type/doc name-only Markdown without `undefined` or empty type markup; documentation without a type through HTML SDK descriptions; usable name-only completion; standard attribute type/documentation; documented LWC attribute completion in Aura; and documented LWC attribute hover in LWC HTML. The original Aura definition check now selects exactly `message` in `Demo.cmp`. The real LWC component includes a valid empty-name ordinary method and retains its public attributes. These assertions pass on both installed hosts, increasing the enabled total from 53 to 60.

Compact actual provider payloads: `evidence/attributeProviders.json` (both hosts, eight assertions including the strengthened definition check, selected completion/hover/definition responses, and source capture hashes). No provider is simulated or registered by the fixture.
- Generated config, preserved existing second-package config with contextual completion, live Aura JavaScript package-directory addition/removal, assistance removed only from the removed package.
- All four Services Aura creators and bundle rename. Names go through real quick-input UI via Playwright/CDP; the driver matches production prompt text and initial values, not transient widget visibility. Generated files establish completion, not the fire-and-forget command return value.

## Integration fixes found by these tests

- TypeScript API validation must preserve the original API instance and inherited methods. Struct decoding copied `configurePlugin` without its private plugin-manager receiver; packaged activation threw. Validate the methods without rebuilding the object.
- `ConfiguredProject.updateGraph()` emits compiler-options diagnostics. Temporarily excluding companions inside that callback replaced the just-built program. An asynchronous `geterr` then caused `Could not find source file: ….__aura_typescript_….js`. Compiler-options diagnostics now use the injected service directly; ordinary file diagnostics/edit operations still use original roots. A real event-enabled asynchronous Session regression test covers this.
- Browser TypeScript filenames use `ts-nul-authority` for an empty URI authority. The production filename converter now matches that convention.
- Shared browser bundles installed a fake global Node `process`. VS Code's TypeScript extension consequently disabled its web semantic path. The polyfill is now lexically injected into Salesforce bundles only; the VM regression test checks local path compatibility **and** absence of global pollution.
- Compiled Aura server JSON default imports lost static tag metadata without `esModuleInterop`; Vitest had masked the emit/runtime difference. Packaged system-tag completion now verifies the real data.
- Binding definitions now select the attribute's name value, not the entire tag. The existing UI assertion remains the exact `Ln 3, Col 27`.
- LWC's Aura path classification now uses its filesystem accessor's canonical path conversion. Aura attribute completion preserves camelCase and handles camelCase tag lookup without changing LWC HTML's kebab-case attributes.
- Plugin shutdown disables assistance without resolving a workspace state folder, so closing the final workspace cannot prevent cleanup.
- Post-refactor review found UNC URI construction, first-prefix workspace ownership, filesystem errors being mistaken for absence, and permissive consumed-field configuration parsing. Shared accessor-path conversion, longest directory-boundary ownership, structured protocol error codes, and consumed-field schemas fix these. Unit regressions exercise UNC/multi-root generated paths, non-file authorities, denied existing-config reads, transient provider recovery, and malformed present fields without writes; see `W-25067191-workspace-context-refactor.md`.

## Independent-review corrections

- A bare contextual callback `Record` erased `this.other()` inference. Companion-only generic identity context now combines inferred `T` with callback parameter types and `ThisType<T>`. Context applies only to statically named function-valued keys; ordinary data members keep their types. A no-call-signature `Function` union permits explicit JSDoc overrides without collapsing `this` to `any`; the real canonical declaration/host fixture reproduced that second failure. Synthetic outer-call signature help is rejected rather than leaked. Controller, renderer and helper differential tests preserve members, string return flow, exact original definitions and diagnostics. Additional checks preserve `super`/explicit `@this`/parameter JSDoc and prove that contextual callback types flow through `this` calls; originals remain untouched.
- LWC Aura attributes reverse only the compiler's uppercase-to-hyphen conversion. Actual compiler metadata and HTML completion preserve distinct `foo_bar`/`fooBar`, `foo_Bar`, `recordId`, and uppercase sequences (`URLValue`); LWC template attributes remain unchanged.
- Project setup recovers only `FsServiceError` whose cause has concrete `FileNotFound` code. Permission and malformed project-config errors are logged and retained; Services already returns false for non-Salesforce/empty workspaces. Tests cover both discovery/config-read denial, malformed project JSON, and missing/non-project workspaces.
- Markup indexing owns one scoped `Ref` containing immutable `HashMap`/`HashSet` state, roots and revision. Native synchronous callbacks read/update that same state; generation cancellation, serialized refresh, readiness and transport tests remain intact.
- Root script lint now executes the recursive Aura tooling glob. Lightning's diagnostics task explicitly runs both declaration-contract projects; the source project includes both declaration resources. All installed Effect rules remain enforced at every severity, without suppressing compile-negative contracts.

## Browser filesystem distinction

The first pure-browser run used `vscode-test-web://mount/`. Services' web `FsService.findFiles` searches its production memfs provider; its browser `SfProject` also resolves through that provider. The mounted project therefore supplied editor text but not production project discovery/template execution. `/ does not contain a valid Salesforce DX project` was observed. This is not a passing browser run.

The passing browser run uses actual Services-owned `memfs:/aura-production`. It activates Services and seeds through `vscode.workspace.fs`; it registers no filesystem and substitutes no Services APIs. The fixture removes only Services' newly generated TypeScript-only sample config before installing the same SFDX fixture used on desktop; its explicit second-package config remains preserved. `--web-mount` retains the unsupported mounted-filesystem reproduction. Arbitrary virtual filesystem support in Services remains outside this verified result.

## Reproduce from repository root

Current rebuilt stable 68.17.4 artifacts (SHA-256):

| VSIX | SHA-256 |
| --- | --- |
| Lightning | `9b55de664d0e173207018bcfa8905b07408ec1be5d7519a7852bf240c69f5ec4` |
| Services | `07c065b76710e8eec03f239495b29e52ebf800171ed86246945691f37083563d` |
| LWC | `56990ddd493ac902edcb6d41812e29e77c2fc787550126b2ab5cb4719e3e6569` |

`evidence/sourceArtifactLinks.json` verifies **120 packaged/local/installed bundle byte matches and 469 current-source links** through sourcemap contents for common/LWC/Aura/Lightning/Services. The maps remain local build evidence; the actual VSIX entries, not development links, provide runtime code. No Tern archive entries or sourcemap inputs remain in these artifacts.

```sh
pnpm install
pnpm --filter salesforcedx-vscode-lightning vscode:package
pnpm --filter salesforcedx-vscode-services vscode:package
pnpm --filter salesforcedx-vscode-lwc vscode:package
E2E_FROM_VSIX=1 PLAYWRIGHT_WORKERS=1 pnpm --filter salesforcedx-vscode-lightning test:desktop -- --retries 0
node scripts/aura/productionAuraHost.mts --desktop --templates --lwc > desktop.log 2>&1
node scripts/aura/productionAuraHost.mts --web --templates --lwc > browser.log 2>&1
node scripts/aura/productionAuraHost.mts --capture desktop.log
node scripts/aura/productionAuraHost.mts --capture browser.log
node scripts/aura/productionAuraHost.mts --desktop --off > desktop-off.log 2>&1
node scripts/aura/productionAuraHost.mts --web --off > browser-off.log 2>&1
node scripts/aura/productionAuraHost.mts --capture desktop-off.log
node scripts/aura/productionAuraHost.mts --capture browser-off.log
```

Host runs must be sequential: the runner recreates only its own `test/productionAuraHost/generated/workspace` fixture. Package once, then invoke the driver directly as above for byte-identical VSIX provenance across hosts. The convenience `test:host:*` tasks also package, which can change ZIP timestamps/hashes; run other packaging-dependent tests before the final captures. Browser uses `@vscode/test-web --headless --coi` without security bypass or a remote extension host. Desktop clears Electron's Node-mode flag only for the real application launch and uses a short macOS user-data path. `--capture` also accepts redirected off-mode logs and preserves their separate evidence files.

A historical context-refactor diagnostic attempt failed during filtered-locator Enter submission after validation changed the prompt text; it is **not** a passing run (`.wireit/aura-context-post-review-desktop-driver-failure.log`). The driver still matches the production prompt and initial value, then fills and submits the focused input with `page.keyboard.press`. All four current attribute-schema runs completed on their first attempt. Generated files, not a command's fire-and-forget return value, still determine template success.

Native Aura build/test scripts have a real `scripts/aura/tsconfig.json`: the Effect LS CLI selects files with `--project` but opens each in its nearest `tsconfig.json`. This keeps unrelated root OpenCode/Effect 4 tooling out of the Aura tools' Effect 3 program without disabling duplicate-package diagnostics.

## Verification

- Current unit suites: common **181**, LWC server **162**, markup **14**, Lightning **24**, LWC extension **118** — **499 tests in 51 files, zero skipped**, freshly run without Wireit test caching. The first four suites total **381**; repository scripts add **188** separately passing tests. Coverage includes attribute ingestion/formatting and valid empty JavaScript member names alongside workspace-context regressions. The earlier context-only total was 477; it is not the current total.
- Existing Lightning desktop Playwright suite: **10/10**, `E2E_FROM_VSIX=1`, workers 1, retries 0. Its redaction/workspace-telemetry fixtures retain their explicit development-mode overrides for exporter capture; production language/command fixtures use VSIXs. Includes real reload/deactivation. The telemetry reader uses its existing `since` parameter instead of loading 3.4 GB of historical traces; none were deleted. A command-span readiness predicate replaces the fixed 10-second wait.
- Root `compile`, `lint`, `lint:scripts`, `check:scripts`, `check:effect-diagnostics`, configured `check:knip`, `vscode:bundle`, and all three affected VSIX packages pass. Explicit uncached checks report **zero findings under all 77 installed Effect rules in nine common/LWC/Aura source, test, and build-script projects**. Root diagnostics also cover Lightning, both declaration-contract projects, the Aura plugin, and native `scripts/aura` tooling. Both common/LWC test-project TypeScript builds pass.
- `check:dupes` remains nonzero after the workspace-context refactor: **129 clones, 1.34%**, repository threshold **0%**. Reran against a raw `git archive HEAD` baseline using the same installed jscpd/config: **148 clones, 1.51%**. Deduplicated two new refactor fragments (SFDX TypeScript config reads and Node/browser component-provider refresh), and shared protocol-result validation. **128 exact baseline fragments plus one existing compiler clone whose guard changed from `x.loc` to `isNotUndefined(x.loc)`; zero newly introduced fragments remain.** Durable summary: `evidence/dupesComparison.json`. No threshold or quality rule was relaxed.
- Repository compile also synchronized the generated Services-types package version to its Services parent, 68.17.4.

Current raw logs: `.wireit/aura-attribute-{compile,lint,effect,knip,bundle,check-scripts,lint-scripts,all77-nine-projects,host-tool-effect,host-typecheck,host-lint,test-typechecks,unit,script-tests,packages,playwright,desktop,browser,desktop-off,browser-off,dupes}.log`. The durable `evidence/verification.json` references these logs, exact captures, harness hashes, and VSIX hashes.

Stable VSIXs are the runtime artifacts tested here; prerelease publication is not verified.

UNC/Windows ownership and first-bundle/error-injection cases use accessor/protocol unit fixtures, not an actual Windows desktop. The seven new production-host assertions cover the attribute-schema change. Its intentional optional type/documentation contract and whitespace policy are documented in `W-25067191-attribute-schema.md`.
