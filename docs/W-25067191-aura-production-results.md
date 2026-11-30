# W-25067191 Aura-only production verification

Checkout: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/witty-panda`.
Branch: `sm/W-25067191-aura-ts-poc-results`. Captures below precede PR publication.

## Public declaration coverage audit

The canonical exported `src/resources/typings/aura.d.ts` now includes all methods in the six standard platform JavaScript API reference objects, the historical `@platform` methods, and the public application storage entrypoints. The checked-in [inventory](../packages/salesforcedx-vscode-lightning/test/auraDeclarations/publicApiInventory.json) records revision `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`, source paths, SHA-256 hashes, annotation roles, retained supplemental methods, and explicit scope decisions. A one-time TypeScript JavaScript-AST audit extracted the historical prototype assignments and leading JSDoc; the regression tests run offline without Git objects or deleted framework runtime files.

New standard methods: `$A.getToken`; Component `getType`, `addEventHandler`, deprecated `addHandler`, `removeEventHandler`, `addValueHandler`, `clearReference`, `autoDestroy`, `isConcrete`, `addValueProvider`, `getVersion`; Action `getName`, `setParam`; Util `getBooleanValue`. Event and Localization already covered every historical `@platform` method. Added `$A.storageService` with `getStorage`, `getStorages`, `initStorage`, plus all 17 exported application-storage methods. Inventory totals: **164 distinct methods across eight interfaces**, plus three `$A` service properties; overloads are counted once.

Runtime-backed contracts: Action `setParam` returns void (not chainable); `autoDestroy()` reads a boolean, while `autoDestroy(boolean)` returns void; handlers accept callbacks or live references and constrained phases; custom value providers require `get`; missing storage returns undefined. Component version metadata is string/null/undefined, consistent with historical `RequiredVersionDef` strings, destroyed-component null, and absent metadata. Application token values, component attributes, event parameters, stored values, and Apex results remain intentionally unknown: their schemas are application-defined, not missing framework methods. Deprecated platform methods remain visible with deprecation documentation.

Localization callback correction: historical `AuraLocalizationService.js` at the inventory revision, lines 968–990, explicitly calls `callback(null)` when both date patterns fail (line 984). `getToday` delegates to it (946–947). Both callback parameters therefore accept `string | null`; this is a real runtime result, not an empty-value placeholder. Strict negative contracts reject unchecked `toUpperCase()` for both callbacks; positive contracts narrow before use. Method inventory remains 164; the inventory stores names/source hashes, not signature metadata.

Scope is the component application API, not every symbol that Tern could traverse. Historical `$A.getContext` is deliberately excluded: its `@public` annotation exposes internal `AuraContext`, but it is absent from the supported [platform $A reference](https://developer.salesforce.com/docs/platform/aura-platform/guide/ref-jsapi-dollara.md). Storage adapter registration/selection and framework startup isolation/partition configuration are not component APIs. No wildcard interface or `any` masks omissions. The namespace remains an exported module with a separate Aura-only global wrapper; the historical POC declarations are unchanged.

The ten inventory regressions check exact approved method names, `$A` properties, and absence of wildcard members. Both strict declaration projects exercise newly added methods, return values, invalid arguments/phases/chaining, missing storage, and nullable date callbacks. All eight historical source hashes were independently recomputed after the callback correction and equal the inventory. No historical framework runtime is shipped.

Lightning was rebuilt after the nullable correction. Packaged and installed canonical/global declaration bytes equal current source; `evidence/declarationArtifacts.json` records hashes, inventory totals, and callback provenance. Older 57-check captures and pre-correction hashes are preserved in `evidence/preStandardApis/`, not relabeled.

## Fresh installed-host results — 2026-11-30, after declaration completion

Evidence: `packages/salesforcedx-vscode-lightning/test/productionAuraHost/evidence/`.
Actual production Lightning, Services, and LWC 68.17.4 VSIXs; no simulated language providers/commands.

| Host | Result |
| --- | --- |
| Installed desktop, `--templates --lwc` | **90/90**, exit 0 |
| Browser, `--templates --lwc` | **88/90**, exit 1; only `lwcInAura` and `lwcBaselineProperty` fail |
| Desktop activation off | **3/3**, exit 0 |
| Browser activation off | **3/3**, exit 0 |

Every Aura semantic/markup/schema/configuration check and all four creators plus bundle rename pass on both hosts: **86/86** Aura/environment/creator checks, separate from four LWC baseline checks. Browser is actual Services-owned `memfs:/aura-production`, COI true, `typeof process === 'undefined'`, no remote host. Both hosts use VS Code 1.148.0 and built-in TypeScript 6.0.3, not Tern or another TypeScript runtime.

The **27 added checks** comprise 24 Method-kind completion, exact typed hover, and typed-signature assertions for `$A.getToken`, Component `getType` / `addEventHandler`, Action `setParam` / `getName`, Util `getBooleanValue`, and StorageService `initStorage` / `getStorage`; plus three assertions proving typed storage instances and numeric members on both Promise callback and `await` results. Word/text completions and `any` cannot satisfy these checks. `evidence/addedApiProviders.json` preserves selected actual payloads and capture hashes. These are editor requests only: no Salesforce Aura runtime API is executed.

The cold-signature defect is fixed, not bypassed. TypeScript lazily contextualized one/two-parameter callbacks and sometimes fell back to the unrelated DOM `ClipboardItem.getType(type: string): Promise<Blob>` signature; both synchronous and async callbacks reproduced it before span mapping. Signature help now resolves only the requested call's innermost AST callee with the injected public `Program.getTypeChecker().getTypeAtLocation(callee)` API in the same companion program. No second language service/runtime, source edits or private checker mutation, broad request warming, JSDoc-union removal, or generic JavaScript forwarding change.

The production fixture again uses **`standardApis: async function(cmp)`**, including component/action methods and storage `await`. Six installed-host probes request signature help before completion/hover on their tested documents: sync/async callbacks with one/two/three parameters. Readiness is established on a separate parameterless document without `getType`; an incorrect signature is never retried. All six return `getType(): string`, zero parameters, active parameter zero, and unchanged source on desktop and browser. `evidence/coldSignatures.json` records actual signatures, source, offsets, positions, and capture hashes. The original failure payload remains historical in `evidence/addedApiProbeFailures.json`.

Seventeen new regressions include six **separate fresh tsserver projects with signature help as the first protocol semantic request**, exact original spans/active parameters, incomplete/nested calls, optional/element access, method/arrow callbacks, local same-name methods, explicit JSDoc, contextual `this`, sibling helpers, and exact ordinary-JavaScript on/off equality. No hover/completion precedes the cold requests. Browser typed hover may use an arrow function display instead of a method name; the assertions still require the exact parameter and return types.

The synchronous TypeScript exception boundary is also corrected. The initial cold fix ran checker/signature SDK calls inside `Effect.sync`/`Effect.runSync`, wrapping `OperationCanceledException` in `FiberFailure`. Both SDK calls now execute directly in the thin synchronous adapter, like the existing `original()` path; Effect still owns companion state, configuration, and scopes. No catch/swallow, exception reconstruction, or cancellation-token replacement. Ten new regressions inject real TypeScript cancellation objects and ordinary SDK errors across Aura on/off, unrelated original fallback on/off, and callee checker paths, then assert **the thrown object is exactly the injected object** with `toBe`, not name/message equality. Before the fix, four cases failed and six controls passed; afterward all ten pass, along with the existing diagnostic cancellation and all cold-inference tests. `evidence/signatureCancellation.json` records source hashes and red/green logs.

Preserved checks: `$A`, event aliases, controller/helper/renderer context, `this` inference, explicit JSDoc, signatures, exact original definitions, references/rename ranges, unsaved helper changes, no companion leaks/source mutations, unrelated-project exclusion, existing config preservation, live package addition/removal, standard/custom markup, typed/optional/name-only/documentation-only attributes, and exact attribute-name definition selection. Off controls positively verify ordinary typed JavaScript while contextual Aura assistance/config generation remain absent.

The unchanged LWC baseline fixture uses `productioncard` / `recordid`; ordinary LWC template completion and no reverse Aura suggestions pass on both hosts. No camelCase/acronym/documentation enhancements are required. The browser's two LWC-in-Aura failures remain visible; this is **not** an all-green combined host run.

A separate browser run loads only the unchanged-source LWC and Services VSIXs: **Lightning is not installed**, so no Aura plugin runs. With the same memfs/lowercase fixture, ordinary LWC template completion succeeds, while the Aura tag is absent after readiness retries and `recordid` is absent from attribute completion. `evidence/lwcBrowserBaseline.json` preserves the actual payload, diagnostic harness, artifact identity, and log reference. This establishes the failures without Aura, but alone did not prove they predated the current changes. Two earlier isolation attempts failed fixture setup because `extra-pkg` was missing, then were corrected; they are not passing baseline runs.

The direct original-vs-current comparison now answers that question: `evidence/lwcOriginalComparison.json` is copied verbatim from `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/aura-original-lwc-baseline-w25067191/baselineEvidence/comparison.json`. It records pristine production baseline commit `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965` and an empty production-source diff. Original and current Services+LWC VSIXs used the same probe (`6e75c67f1e1ad40ffceb192068a8f029a664756357c029e30931c2394c05bcc1`), VS Code 1.148.0, TypeScript 6.0.3, Chromium, and `memfs:/aura-production`; Lightning/Aura was absent in both runs. The ordinary `c-productioncard` tag (kind 9) and `recordid` attribute (kind 11) positive controls passed on both sides. Aura tag and `recordid` completions were absent on both sides. Therefore, both browser LWC-in-Aura failures predate the current Aura-only changes in this tested configuration. The first current-side attempt was inconclusive because its ordinary LWC positive control was not ready; only the successful original run and current retry establish this comparison. One environment difference remains: `process` is an object in the original host (from its bundle polyfill) and undefined in the current host; no TypeScript semantic assertion is made. The successful raw logs remain in the original checkout at `baselineEvidence/original.log` and `baselineEvidence/current-retry.log`.

Fresh desktop Playwright against the cancellation-corrected Lightning artifact: **10/10**, 2.9 minutes, VSIX mode, one worker, zero retries, span-capture service running. Includes real reload/deactivation and telemetry exporter positive controls. Log: `.wireit/aura-cancellation-playwright.log`. Service stopped afterward; port 3003 is closed. No earlier result is relabeled.

Desktop capture provenance: the host writes `productionEvidence.json` before asserting all checks. The full expanded desktop payload was absent from redirected stdout even on exit 0; the durable current desktop capture is copied directly from that workspace file before another runner recreates the fixture. Browser captures are decoded from actual host output. Earlier setup attempts and source/result history remain in the archived evidence and logs.

## Artifact provenance

`hostArtifacts.json` records the final three VSIX SHA-256 values. `sourceArtifactLinks.json` freshly verifies **122** packaged/local/installed JavaScript byte matches and **739** local sourcemap-input matches (**709** `src` entries; the remainder are bundling shims/intermediate bundles), including the physical Aura TypeScript plugin. This broader scan includes shared-package inputs omitted from the previous 487-link tally. No Tern archive entries or sourcemap inputs. Services and LWC artifacts are unchanged; the pristine LWC comparison remains applicable. Lightning and the physical plugin were rebuilt after the cancellation-identity correction, before the final installed-host and Playwright runs.

| VSIX | SHA-256 |
| --- | --- |
| Lightning | `bb4f9b3fa25d8851ca2f239bd971a1eeb4a568e85f2f01857c2e0a3045aea194` |
| Services | `8c2c70bd3b4c6965259c796cdc7f2f0694570db2618e8473803bb20a5401cbeb` |
| LWC | `4b840457c781388519904797a6da8d30de39f36a28fd4be777366229080d65af` |

## Scope audit

- `packages/salesforcedx-lwc-language-server`: zero HEAD diff and no untracked files.
- `packages/salesforcedx-vscode-lwc`: only two shared `process-global.js` bundle-cache inputs in `package.json`. No implementation/test/esbuild changes.
- Common base classes, indexer types/rendering, detector/configuration, helpers, and root exports remain HEAD. Retained common changes: structured filesystem protocol error codes/handler/tests, safe protocol subpath exports, focused strict protocol config.
- Attribute schema/renderer belongs to Aura. The broad LWC/common workspace/compiler/provider/schema migration is reverted, not a follow-up proposal.

## Source gates

Root compile, lint, knip, script checks, and all 77 installed Effect rules pass with normal Wireit caching; changed contracts/test/tool projects also pass direct uncached diagnostics. Fresh uncached Vitest: package tests **537** (common 145, LWC server 133, Aura 28, plugin 79, Lightning 34, LWC extension 118); scripts **188**; zero skips. Logs: `.wireit/aura-cancellation-{common,lwc,aura,plugin,lightning,lwc-extension,script}-tests.log`. Both strict declaration projects and Lightning/plugin test-project and Aura script-project typechecks pass. These totals are separate from host/Playwright checks.

During the earlier cold-fix validation, a concurrent scripts run hit the unchanged 5-second native-script help timeout (187/188); its failed log remains `.wireit/aura-cold-script-tests-concurrent.log`. That complete-suite retry passed 188/188 in 18.47 seconds. The current cancellation-correction validation independently passed **188/188** in **25.47 seconds** after installed-host runs, before Playwright; no timeout, test, or quality rule changed.

Legacy common/LWC test-project typechecks failed with identical diagnostics reproduced on independently installed archived HEAD during the earlier scope audit; those projects remain unchanged. Duplication gate still fails its unchanged 0% threshold: **136 clones / 1.38%**, versus HEAD **148 / 1.51%**; all current fragments match the archived HEAD report. No quality rule was relaxed.

## Reproduce

Run sequentially from this checkout, with already-built VSIXs:

```sh
pnpm install --frozen-lockfile
pnpm exec tsx scripts/aura/productionAuraHost.mts --desktop --templates --lwc
cp packages/salesforcedx-vscode-lightning/test/productionAuraHost/generated/workspace/productionEvidence.json packages/salesforcedx-vscode-lightning/test/productionAuraHost/evidence/desktop.json
pnpm exec tsx scripts/aura/productionAuraHost.mts --web --templates --lwc
pnpm exec tsx scripts/aura/productionAuraHost.mts --desktop --off
pnpm exec tsx scripts/aura/productionAuraHost.mts --web --off
VSCODE_DESKTOP=1 E2E_FROM_VSIX=1 PLAYWRIGHT_WORKERS=1 pnpm exec playwright test --config=packages/salesforcedx-vscode-lightning/test/playwright/playwright.config.desktop.ts --retries 0
```

Before the direct Playwright invocation, run `pnpm --filter salesforcedx-vscode-services spans:server` in a separate terminal, verify port 3003 responds, and stop that service afterward. The normal package `test:desktop` task manages this dependency automatically but may repackage artifacts; the direct invocation above preserves the recorded VSIX identities.

Fresh logs: `.wireit/aura-cancellation-*`. The prior cold-fix captures are preserved in `evidence/preCancellationIdentity/`, pre-signature-fix captures in `evidence/preColdSignatureInference/`, earlier Aura-only captures in `evidence/preStandardApis/`, expanded production captures in `evidence/preAuraOnly/`; the old production narrative is [historical](W-25067191-aura-production-results-historical.md). Historical POC evidence is untouched. Older counts/hashes do not validate the current tree.
