# W-25067191 Aura-only production verification

Checkout: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/witty-panda`.
Branch: `sm/W-25067191-aura-ts-poc-results`. No commit, staging, or publication.

## Public declaration coverage audit — newer than the host captures below

The canonical exported `src/resources/typings/aura.d.ts` now includes all methods in the six standard platform JavaScript API reference objects, the historical `@platform` methods, and the public application storage entrypoints. The checked-in [inventory](../packages/salesforcedx-vscode-lightning/test/auraDeclarations/publicApiInventory.json) records revision `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`, source paths, SHA-256 hashes, annotation roles, retained supplemental methods, and explicit scope decisions. A one-time TypeScript JavaScript-AST audit extracted the historical prototype assignments and leading JSDoc; the regression tests run offline without Git objects or deleted framework runtime files.

New standard methods: `$A.getToken`; Component `getType`, `addEventHandler`, deprecated `addHandler`, `removeEventHandler`, `addValueHandler`, `clearReference`, `autoDestroy`, `isConcrete`, `addValueProvider`, `getVersion`; Action `getName`, `setParam`; Util `getBooleanValue`. Event and Localization already covered every historical `@platform` method. Added `$A.storageService` with `getStorage`, `getStorages`, `initStorage`, plus all 17 exported application-storage methods. Inventory totals: **164 distinct methods across eight interfaces**, plus three `$A` service properties; overloads are counted once.

Runtime-backed contracts: Action `setParam` returns void (not chainable); `autoDestroy()` reads a boolean, while `autoDestroy(boolean)` returns void; handlers accept callbacks or live references and constrained phases; custom value providers require `get`; missing storage returns undefined. Component version metadata is string/null/undefined, consistent with historical `RequiredVersionDef` strings, destroyed-component null, and absent metadata. Application token values, component attributes, event parameters, stored values, and Apex results remain intentionally unknown: their schemas are application-defined, not missing framework methods. Deprecated platform methods remain visible with deprecation documentation.

Localization callback correction: historical `AuraLocalizationService.js` at the inventory revision, lines 968–990, explicitly calls `callback(null)` when both date patterns fail (line 984). `getToday` delegates to it (946–947). Both callback parameters therefore accept `string | null`; this is a real runtime result, not an empty-value placeholder. Strict negative contracts reject unchecked `toUpperCase()` for both callbacks; positive contracts narrow before use. Method inventory remains 164; the inventory stores names/source hashes, not signature metadata.

Scope is the component application API, not every symbol that Tern could traverse. Historical `$A.getContext` is deliberately excluded: its `@public` annotation exposes internal `AuraContext`, but it is absent from the supported [platform $A reference](https://developer.salesforce.com/docs/platform/aura-platform/guide/ref-jsapi-dollara.md). Storage adapter registration/selection and framework startup isolation/partition configuration are not component APIs. No wildcard interface or `any` masks omissions. The namespace remains an exported module with a separate Aura-only global wrapper; the historical POC declarations are unchanged.

The inventory regression checks exact approved method names, `$A` properties, and absence of wildcard members. Strict compile contracts exercise the newly added methods, return values, invalid arguments/phases/chaining, and missing storage. **Installed desktop/web verification must be rerun against the newly packaged declarations; the older captures and hashes below do not verify this addition.**

Post-audit verification: Lightning **34/34** (including ten new inventory checks), plugin **52/52**, Aura markup/server **28/28**, scripts **188/188**, both strict declaration projects, package test-project compilation, root compile/lint, all **77** enforced Effect rules, and root knip pass. The canonical-declaration plugin tests also pass again after preserving destroyed-component `getReference()` null returns. Duplication remains **136 clones / 1.39%**, failing the unchanged 0% threshold; no newly edited file appears among the reported clone locations. Lightning packaging succeeds with its physical desktop/browser plugin. New Lightning VSIX SHA-256: `71a8738aeb84fb1e618529f6a6303c0adf6b6144967d4a4c36246f4f154597e9`; packaged canonical declaration bytes equal source (`9ac418f4d4c70877a71ff42b10fee085f1526b848b0a8ecf24be16eb6b2b76a1`). No old installed-host evidence was overwritten or represented as verification of this artifact.

## Earlier installed-host results — 2026-11-30, before declaration completion

Evidence: `packages/salesforcedx-vscode-lightning/test/productionAuraHost/evidence/`.
Actual production Lightning, Services, and LWC 68.17.4 VSIXs; no simulated language providers/commands.

| Host | Result |
| --- | --- |
| Installed desktop, `--templates --lwc` | **57/57**, exit 0 |
| Browser, `--templates --lwc` | **55/57**, exit 1; only `lwcInAura` and `lwcBaselineProperty` fail |
| Desktop activation off | **3/3**, exit 0 |
| Browser activation off | **3/3**, exit 0 |

Every Aura semantic/markup/schema/configuration check and all four creators plus bundle rename pass on both hosts: **53/53** Aura/environment/creator checks, separate from four LWC baseline checks. Browser is actual Services-owned `memfs:/aura-production`, COI true, `typeof process === 'undefined'`, no remote host. Both hosts use VS Code 1.148.0 and built-in TypeScript 6.0.3, not Tern or another TypeScript runtime.

Preserved checks: `$A`, event aliases, controller/helper/renderer context, `this` inference, explicit JSDoc, signatures, exact original definitions, references/rename ranges, unsaved helper changes, no companion leaks/source mutations, unrelated-project exclusion, existing config preservation, live package addition/removal, standard/custom markup, typed/optional/name-only/documentation-only attributes, and exact attribute-name definition selection. Off controls positively verify ordinary typed JavaScript while contextual Aura assistance/config generation remain absent.

The unchanged LWC baseline fixture uses `productioncard` / `recordid`; ordinary LWC template completion and no reverse Aura suggestions pass on both hosts. No camelCase/acronym/documentation enhancements are required. The browser's two LWC-in-Aura failures remain visible; this is **not** an all-green combined host run.

A separate browser run loads only the unchanged-source LWC and Services VSIXs: **Lightning is not installed**, so no Aura plugin runs. With the same memfs/lowercase fixture, ordinary LWC template completion succeeds, while the Aura tag is absent after readiness retries and `recordid` is absent from attribute completion. `evidence/lwcBrowserBaseline.json` preserves the actual payload, diagnostic harness, artifact identity, and log reference. This establishes the failures without Aura, but alone did not prove they predated the current changes. Two earlier isolation attempts failed fixture setup because `extra-pkg` was missing, then were corrected; they are not passing baseline runs.

The direct original-vs-current comparison now answers that question: `evidence/lwcOriginalComparison.json` is copied verbatim from `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/aura-original-lwc-baseline-w25067191/baselineEvidence/comparison.json`. It records pristine production baseline commit `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965` and an empty production-source diff. Original and current Services+LWC VSIXs used the same probe (`6e75c67f1e1ad40ffceb192068a8f029a664756357c029e30931c2394c05bcc1`), VS Code 1.148.0, TypeScript 6.0.3, Chromium, and `memfs:/aura-production`; Lightning/Aura was absent in both runs. The ordinary `c-productioncard` tag (kind 9) and `recordid` attribute (kind 11) positive controls passed on both sides. Aura tag and `recordid` completions were absent on both sides. Therefore, both browser LWC-in-Aura failures predate the current Aura-only changes in this tested configuration. The first current-side attempt was inconclusive because its ordinary LWC positive control was not ready; only the successful original run and current retry establish this comparison. One environment difference remains: `process` is an object in the original host (from its bundle polyfill) and undefined in the current host; no TypeScript semantic assertion is made. The successful raw logs remain in the original checkout at `baselineEvidence/original.log` and `baselineEvidence/current-retry.log`.

Existing desktop Playwright suite: **10/10 passed**, 4.4 minutes, VSIX mode, one worker, zero retries, required span-capture service running. Includes telemetry exporter positive controls and real reload/deactivation. Log: `.wireit/aura-only-playwright-final.log`. The capture service was stopped normally afterward; port 3003 is no longer listening. All three VSIX hashes remained unchanged.

Setup attempts are retained, not counted as product passes: the first direct invocation omitted `VSCODE_DESKTOP=1` and failed invalid `/` navigation; the next reached **8/10**, with two App Insights controls failing because the direct invocation omitted `spans:server` (port 3003 confirmed closed). The final full-suite run corrected setup only; no assertions, source, gates, or artifacts changed.

## Artifact provenance

`hostArtifacts.json` records the final three VSIX SHA-256 values. `sourceArtifactLinks.json` freshly verifies **122** packaged/local/installed JavaScript byte matches and **487** current-source sourcemap links, including the physical Aura TypeScript plugin. No Tern archive entries or sourcemap inputs. No source changes or repackaging were needed during these host runs.

| VSIX | SHA-256 |
| --- | --- |
| Lightning | `ebaec4e9481f0e930fb5d5fb5c7e819c686c3900905eb5a5e2c8ec51eba65035` |
| Services | `8c2c70bd3b4c6965259c796cdc7f2f0694570db2618e8473803bb20a5401cbeb` |
| LWC | `4b840457c781388519904797a6da8d30de39f36a28fd4be777366229080d65af` |

## Scope audit

- `packages/salesforcedx-lwc-language-server`: zero HEAD diff and no untracked files.
- `packages/salesforcedx-vscode-lwc`: only two shared `process-global.js` bundle-cache inputs in `package.json`. No implementation/test/esbuild changes.
- Common base classes, indexer types/rendering, detector/configuration, helpers, and root exports remain HEAD. Retained common changes: structured filesystem protocol error codes/handler/tests, safe protocol subpath exports, focused strict protocol config.
- Attribute schema/renderer belongs to Aura. The broad LWC/common workspace/compiler/provider/schema migration is reverted, not a follow-up proposal.

## Source gates

Integration run: root compile, lint, knip, script checks and all 77 installed Effect rules passed. Root lint, Effect diagnostics, and knip were invoked again after host verification and passed using normal Wireit caching. Fresh uncached Vitest rerun: package tests **500** (common 145, LWC server 133, Aura 28, plugin 52, Lightning 24, LWC extension 118); scripts **188**; zero skips. Logs: `.wireit/aura-only-{common,lwc,aura,plugin,lightning,lwc-extension,script}-tests.log`. Lightning's complete test-project typecheck, common's focused protocol-project typecheck, Aura script-project typecheck, and direct host-tool lint also freshly pass. These totals are separate from host/Playwright checks.

Legacy common/LWC test-project typechecks fail with identical diagnostics reproduced on independently installed archived HEAD. They remain unchanged. Duplication gate still fails its unchanged 0% threshold: **136 clones / 1.39%**, versus HEAD **148 / 1.51%**; all current fragments match HEAD. No quality rule was relaxed.

## Reproduce

Run sequentially from this checkout, with already-built VSIXs:

```sh
pnpm install --frozen-lockfile
pnpm exec tsx scripts/aura/productionAuraHost.mts --desktop --templates --lwc
pnpm exec tsx scripts/aura/productionAuraHost.mts --web --templates --lwc
pnpm exec tsx scripts/aura/productionAuraHost.mts --desktop --off
pnpm exec tsx scripts/aura/productionAuraHost.mts --web --off
VSCODE_DESKTOP=1 E2E_FROM_VSIX=1 PLAYWRIGHT_WORKERS=1 pnpm exec playwright test --config=packages/salesforcedx-vscode-lightning/test/playwright/playwright.config.desktop.ts --retries 0
```

Before the direct Playwright invocation, run `pnpm --filter salesforcedx-vscode-services spans:server` in a separate terminal, verify port 3003 responds, and stop that service afterward. The normal package `test:desktop` task manages this dependency automatically but may repackage artifacts; the direct invocation above preserves the recorded VSIX identities.

Fresh logs: `.wireit/aura-only-*`. Earlier expanded production captures are preserved in `evidence/preAuraOnly/`; the old production narrative is [historical](W-25067191-aura-production-results-historical.md). Historical POC evidence is untouched. Neither the old 60-check claim nor its hashes/counts validate the current Aura-only tree.
