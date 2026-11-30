# Aura JavaScript through VS Code's built-in TypeScript support

## Recommendation

**Yes for `$A`: include ambient declarations in the existing JavaScript project. No second TypeScript language service needed.** This supplies ordinary JS completion/hover and types for returned values. **Not enough for existing, unannotated Aura handler parameters or cross-file helper navigation.** Those require source annotations or an Aura-aware tsserver plugin. VS Code documents both `.d.ts`-based JS IntelliSense and contributed tsserver plugins. [2], [24]

Start with declarations plus Aura-scoped `jsconfig.json`; add JSDoc to generation templates. If unchanged existing files must retain positional parameter typing and helper links, prototype a plugin decorating the built-in service before choosing a second service. Browser is a **future Aura target**, not an existing support regression.

Evidence: primary-source inspection, 2026-11-29; VS Code source pinned below; TS source pinned to `v6.0.3`. No VS Code desktop/browser runtime testing here. Parent session reports a direct TS 6.0.3 probe: included declarations give `$A` member completion and chained event-result types; an unannotated handler's `component` stays `any`; multiline `@param` enables `Aura.Component`. That is compiler/service evidence, not VS Code runtime evidence.

## 1. Load declarations, not another service

`jsconfig.json` is a JS project configuration with `allowJs: true`. Its paths are relative to the configuration file. Include JS and `.d.ts` in the **same project**; dropping a declaration somewhere in the workspace is not sufficient for a separate configured/inferred project. VS Code explicitly distinguishes file-scope JS from configured JS projects. [1], [3]

Example proposal, `force-app/main/default/aura/jsconfig.json`:

```json
{
  "compilerOptions": {
    "checkJs": false
  },
  "include": [
    "**/*.js",
    "../../../../.sfdx/typings/aura/**/*.d.ts"
  ]
}
```

This is an illustrative configuration, not a tested runtime setup. Preserve existing user options, `files`, `include`, exclusions, and project boundaries; do not replace an existing `tsconfig.json` or pull Aura into the LWC-only project. IntelliSense does not require enabling JS error checking. [1], [2]

| Mechanism | Use / limitation |
| --- | --- |
| Top-level `include` | Recommended: explicit declaration glob alongside existing JS globs. Supported extensions include `.d.ts` and, with `allowJs`, `.js`. [3] |
| Top-level `files` | Exact declaration filenames; can coexist with JS `include`. Missing files produce configuration errors. Useful for a single bundled declaration. [4] |
| `compilerOptions.typeRoots` | Package directories, not a recursive declaration-file glob. Example at project root: `.sfdx/typings/aura-runtime/index.d.ts`, `typeRoots: [".sfdx/typings"]`, `types: ["aura-runtime"]`. Replacing roots changes automatic type-package discovery; retain existing roots/options. [5], [6] |
| `compilerOptions.types` | Names of type packages, not arbitrary `.d.ts` filenames. TS 6 defaults to `[]`; do not depend on ambient `@types` discovery. Explicit `include`/`files` avoids that dependency. [6] |
| `typeAcquisition.include` | DefinitelyTyped package acquisition for JS; **different from top-level `include`**. Not a way to load Salesforce-generated workspace declarations. [7] |

Ambient `$A` belongs in a global declaration file: no top-level import/export, or explicit `declare global` inside a module. Declaration namespaces/types can describe components/events/actions and `$A` return types without introducing runtime imports. `.sfdx/typings` has no special meaning to TypeScript; its declarations must enter the project through one of the mechanisms above. [1], [8]

### Future browser target

Workspace declarations are source-supported in browser VS Code: its worker host implements `readFile`, `fileExists`, `readDirectory`, and directory matching through VS Code's filesystem bridge. Custom workspace schemes can receive semantic features on web. [9], [10]

But project-wide semantic support is conditional: `crossOriginIsolated` plus enabled web project-wide IntelliSense. Without semantic capability, the client selects a syntax-only server. Without isolation, the worker lacks the workspace filesystem bridge. Current source uses `js/ts.tsserver.web.projectWideIntellisense.enabled`, with the older `typescript.*` setting as fallback. **Verify the actual hosted Web Console version, isolation headers, settings, and filesystem provider; do not promise arbitrary-browser parity.** [9], [11], [30]

A browser UI connected to a remote Node extension host is not the pure-browser worker case: VS Code's `isWeb()` specifically excludes environments with `process.versions.node`. [11]

## 2. Find reusable Aura declarations first

| Candidate checked | Result |
| --- | --- |
| `@types/aura`, `@types/aura-framework` | npm registry returned 404 for both; DefinitelyTyped's `types/aura/index.d.ts` also returned 404. No reusable package verified under these names. This is not proof no community definitions exist anywhere. [12] |
| `@salesforce/lightning-types@0.10.1` | Published Salesforce package verified. `types` points to `dist/index.d.ts`; it imports LWC `lightning/*` and `@salesforce/*` declarations. Example `lightning/button` extends `LightningElement`. Inspected published tarball's `.d.ts` files: no `$A`, `namespace Aura`, or `Aura.Component` match. **Not an Aura-runtime typings replacement.** [13] |
| `forcedotcom/aura` | Full `master` tree response, not truncated: no `.d.ts` paths. Framework implementation/docs are available, not a checked-in TypeScript declaration library in that tree. [14] |
| `sfdx-typegen@0.6.2` | Published community generator. Component output extends `Aura.Component`; it does **not** supply that base declaration. Helper generator emits `Helper.c.<bundle>` declarations, preserving TS/JSDoc types, with default helper input `*Helper.ts`. Node CLI/TS 3.4 dependencies, not a ready browser integration. Useful source precedent for bundle declarations, not automatic typing of untouched JS. [15] |
| Historical beer-explorer example | Actual `metadata/types.d.ts` has `$A = any` and minimal global `Component`/`Event` interfaces. Not sufficiently typed `$A`; global `Event` also risks DOM-name collision. [16] |
| This repository | Aura has `tern-server/aura_types.json` and bundled Aura JS/JSDoc resources, not a ready Aura `.d.ts`. Reuse that API inventory/documentation where accurate; Tern `!type`/`!span` records are not TypeScript declarations. [17] |

Recommendation: no verified published candidate covers `$A` here. Before implementing, audit the existing public Aura API inventory and licenses, then produce a narrow declaration resource from that inventory rather than inventing a second, unrelated API specification. Do not use LWC base-component declarations as Aura component types.

## 3. `$A` globals versus Aura callback context

An ambient variable is a resolvable global. A callback parameter is a **local binding**, so `declare var component: Aura.Component` cannot type `function(component)`. Likewise `FooHelper.d.ts` cannot associate the unrelated local `helper` parameter with an anonymous object expression in `FooHelper.js`. TS gets contextual object-method types from the containing expression and signature, not from `Controller.js`/`Helper.js`/`Renderer.js` suffixes. [18]

The current Aura adapter supplies framework context explicitly by filename and parameter position: [19]

| File | Existing adapter binding |
| --- | --- |
| `*Controller.js` | First component, second Aura event, third sibling helper |
| `*Helper.js` | First component |
| `*Renderer.js` | First component, second sibling helper |

Those are adapter conventions, not TypeScript's native inference rules. Ambient declarations alone therefore cover `$A.*`, but not this table. Helper completion/definition additionally needs bundle association and actual helper members. A generated helper interface can supply member names/signatures **once the parameter is typed**; its ordinary definition target is the declaration, not automatically the helper implementation. Definition redirection is a documented plugin use case. [18], [19], [20]

### Minimal template option

The lockfile pins `@salesforce/templates` to `66.21.3`. Its default Controller has `myAction: function(component, event, helper)`; Helper has parameterless `helperMethod`; Renderer is an empty override placeholder. They contain no typing JSDoc. [21]

Add comments to new controller methods, without changing executable JS:

```js
({
    /**
     * @param {Aura.Component} component
     * @param {Aura.Event} event
     */
    myAction: function(component, event, helper) {

    }
})
```

`Aura.Component`/`Aura.Event` above are proposed names requiring an included declaration resource, not claims about an existing published package. TypeScript supports JSDoc on object property function expressions, `@param`, `@this`, and type-only `import(...)` references. A typed helper parameter needs a bundle-specific declaration; helper `this`/renderer context may need separate `@this` annotations. Parameterless Helper and empty Renderer templates provide no positional parameter to annotate yet. [22]

Creation already flows through services `TemplateService` to `@salesforce/templates`, including custom template directories; change the upstream template or an explicitly selected custom template, not a duplicate component generator. **Templates help newly generated methods only.** Retrieved/existing files, newly hand-written methods, and custom templates remain unannotated unless users opt into an edit/code action. [23]

## 4. Plugin: use the existing tsserver

VS Code's `contributes.typescriptServerPlugins` loads a normal npm dependency from the contributing extension. By default it supports bundled TypeScript; `enableForWorkspaceTypeScriptVersions: true` enables probing with workspace versions too. Plugins are global contributions: the plugin must gate its behavior to Aura roots/bundles rather than changing every JS/TS file. [24]

The built-in extension export is **`getAPI(0).configurePlugin(name, config)`**, plus a completion-accepted event. It is not a `LanguageService`, `TypeChecker`, or host object. No exported `addExtraLibs` API exists here; Monaco's standalone-editor APIs are not VS Code extension APIs. `configurePlugin` sends configuration to an already loaded plugin; it is not itself declaration injection. [25]

Inside a loaded plugin, TypeScript supplies `PluginCreateInfo.languageService`, `languageServiceHost`, `serverHost`, and `project`; `PluginModule` has `create`, optional `getExternalFiles`, and optional `onConfigurationChanged`. Use the injected TypeScript module, not a separately bundled TS implementation. Plugins affect editing, not ordinary `tsc` execution. [20], [26]

Possible implementations, increasing cost:

1. **Add external declaration files.** `getExternalFiles` returns names, not text or types. Configured-project construction concatenates these with configured root files. For virtual files, provide snapshots/existence/version behavior as well; inferred-project handling must be separately designed/verified, not assumed identical. This removes the need for a config include in suitable projects, but still does not type Aura's anonymous callbacks by itself. [26], [27]
2. **Decorate selected results.** Completion/hover/signature/definition hooks recognize Aura positional parameters and helper access. No source edits; no full contextual type propagation automatically. Each feature/result shape needs explicit handling, including intermediate local variables/chained expressions if required. Definition redirection can target the actual sibling Helper file. [20], [26]
3. **Supply transformed snapshots.** Wrap Aura object expressions or inject virtual JSDoc/contextual types through `getScriptSnapshot`, keeping actual user files unchanged. Bundle-specific helper symbols can be generated alongside the transformed view. Must manage updates, file versions, helper invalidation, and bidirectional positions for hover, diagnostics, definitions, edits, references, rename, and completions. Volar's own host decoration and result proxy demonstrate this approach; they do **not** prove Aura integration. No dedicated `setContextualType(parameter, type)` plugin hook exists in `PluginModule`. [18], [26], [28]

Option 3 preserves real TS type flow while reusing VS Code's service, but it is not just “load a `.d.ts`.” Its source mappings are the substantial work.

### Browser plugin loader: implemented, with constraints

**Do not claim tsserver plugins are desktop-only.** VS Code's web worker host implements `importPlugin`: [29]

- Fetch `<probe-root>/node_modules/<plugin-name>/package.json`.
- Read the **plugin package's** `browser` field, treating it as a script path, not a browser-remapping object.
- Dynamically import that file and use its **default export** as the plugin factory.
- Return load errors for missing `browser` or failed imports. The loader already exists in VS Code `1.95.3`; it is not merely a new proposal. [26], [29]

Ship an actual browser-compatible ESM plugin bundle with default-exported initializer, plus the Node-compatible entry for desktop. Retain its package manifest and runtime files in the extension VSIX under the normal dependency layout. Avoid Node-only APIs and use supplied hosts. Fetch/import URLs, CSP/CORS, dependency bundling, and plugin resource reads still need validation on the actual host. Extension `browser` entry and plugin package `browser` entry are different requirements. [24], [29]

The spawner passes extension-contributed plugin names through `--globalPlugins` and extension URIs as web probe locations. **User-configured plugin probe paths are ignored on web.** It does **not** pass `--allowLocalPluginLoads`. The worker parses that flag, but parsing is not enabling it. In TS, that flag adds the jsconfig/tsconfig directory to plugin search paths; without it, declaring a workspace-local npm plugin in `compilerOptions.plugins` does not establish workspace-relative resolution. Prefer extension contribution; do not require users to turn on an unavailable local-loading setting. Config `plugins` can still provide plugin configuration where the package is resolvable from allowed probe paths. [26], [30]

Browser package loading support does not remove the project-wide IntelliSense/isolation prerequisites for workspace declarations, helper discovery, or semantic type flow. Nor does it mean this repository currently provides Aura web support. [9], [11]

## 5. Reuse in this repository

- `salesforcedx-lightning-lsp-common/src/baseContext.ts` already writes/merges per-LWC-root `jsconfig.json`, skips roots with `tsconfig.json`, avoids semantically unchanged writes, and copies five bundled declarations into `.sfdx/typings/lwc` via `LspFileSystemAccessor`. This is reusable infrastructure/pattern, **currently LWC-specific** (`getModulesDirs`, destination, private methods, fixed resource list). Add an Aura-specific configuration/declaration path rather than silently making Aura depend on LWC activation. [31]
- `providers/lspFileSystemAccessor.ts` already reads through client filesystem requests and writes via `workspace/applyEdit`; an Aura server can reuse that boundary. For an extension-owned writer, services `FsService.safeWriteFile` already uses `workspace.fs` and creates parents. No new Node-only writer needed. [32]
- `ProjectService.getStateFolder()` gives the project `.sfdx` URI. **`getTypingsPath()` currently returns `.sfdx/typings/lwc/sobjects`**, despite its broad name; do not use it as the Aura typings root. Join `getStateFolder()` with `typings/aura`. [33]
- LWC `typingIndexer.ts`/`typing.ts` handle assets/resources/message channels/custom labels with LWC module names. Reuse appropriate discovery/write boundaries, not the LWC declaration schema as an Aura schema. [34]

## Decision and required verification

1. **Preferred baseline:** generated/included Aura declarations, built-in JS support, no extra service. Scoped configs keep `$A` out of unrelated JS projects. JSDoc templates improve new code.
2. **For untouched existing JS parity:** small plugin spike, covering Controller/Renderer parameter positions, sibling Helper completion/definition, and returned/local-variable type flow. Decide result decoration versus transformed snapshots from those requirements.
3. **Future web:** validate both declaration-only and plugin paths against the actual hosted VS Code version; check `crossOriginIsolated`, semantic settings, custom workspace FS, packaged browser plugin loading, changes to unopened Helper files, and original-source navigation/edit ranges.
4. Do not remove the existing Aura JS support until representative desktop completion/hover/helper-navigation parity is verified. Source feasibility and a direct TS probe are not runtime acceptance tests.

## Sources

[1]: https://code.visualstudio.com/docs/languages/jsconfig
[2]: https://code.visualstudio.com/docs/languages/javascript#_intellisense
[3]: https://github.com/microsoft/TypeScript-Website/blob/v2/packages/tsconfig-reference/copy/en/options/include.md
[4]: https://www.typescriptlang.org/tsconfig/files.html
[5]: https://www.typescriptlang.org/tsconfig/typeRoots.html
[6]: https://www.typescriptlang.org/tsconfig/types.html
[7]: https://www.typescriptlang.org/tsconfig/include.html
[8]: https://www.typescriptlang.org/docs/handbook/declaration-files/templates/global-d-ts.html
[9]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/web/src/serverHost.ts
[10]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/configuration/fileSchemes.ts
[11]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/typescriptServiceClient.ts#L248-L285
[12]: https://registry.npmjs.org/@types%2Faura
[13]: https://cdn.jsdelivr.net/npm/@salesforce/lightning-types@0.10.1/dist/index.d.ts
[14]: https://api.github.com/repos/forcedotcom/aura/git/trees/master?recursive=1
[15]: https://cdn.jsdelivr.net/npm/sfdx-typegen@0.6.2/lib/lib/cmp.js
[16]: https://github.com/ChuckJonas/typescript-belgian-beer-explorer-lightning/blob/master/metadata/types.d.ts
[17]: ../packages/salesforcedx-aura-language-server/src/tern-server/aura_types.json
[18]: https://github.com/microsoft/TypeScript/blob/v6.0.3/src/compiler/checker.ts#L32480-L32507
[19]: ../packages/salesforcedx-aura-language-server/src/tern-server/ternAura.ts#L297-L326
[20]: https://github.com/microsoft/TypeScript/wiki/Writing-a-Language-Service-Plugin
[21]: https://github.com/forcedotcom/salesforcedx-templates/tree/b72c3af8347346011bff74aa51924b158f8bf84b/src/templates/lightningcomponent/aura/default
[22]: https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html
[23]: ../packages/salesforcedx-vscode-services/src/core/templateService.ts#L405-L423
[24]: https://code.visualstudio.com/api/references/contribution-points#contributes.typescriptServerPlugins
[25]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/api.ts
[26]: https://github.com/microsoft/TypeScript/blob/v6.0.3/src/server/project.ts
[27]: https://github.com/microsoft/TypeScript/blob/v6.0.3/src/server/editorServices.ts#L2942-L2944
[28]: https://github.com/volarjs/volar.js/blob/master/packages/typescript/lib/node/decorateLanguageServiceHost.ts
[29]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/web/src/serverHost.ts#L89-L114
[30]: https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/tsServer/spawner.ts#L245-L260
[31]: ../packages/salesforcedx-lightning-lsp-common/src/baseContext.ts#L406-L607
[32]: ../packages/salesforcedx-vscode-services/src/vscode/fsService.ts#L47-L65
[33]: ../packages/salesforcedx-vscode-services/src/core/projectService.ts#L248-L291
[34]: ../packages/salesforcedx-lwc-language-server/src/typingIndexer.ts

Additional primary-source checks: [registry: absent `@types/aura-framework`](https://registry.npmjs.org/@types%2Faura-framework); [absent DefinitelyTyped Aura file](https://raw.githubusercontent.com/DefinitelyTyped/DefinitelyTyped/master/types/aura/index.d.ts); [Lightning-types registry manifest/tarball](https://registry.npmjs.org/@salesforce/lightning-types/0.10.1); [Lightning Button declaration](https://cdn.jsdelivr.net/npm/@salesforce/lightning-types@0.10.1/dist/lightning/lightningButton.d.ts); [typegen helper implementation](https://cdn.jsdelivr.net/npm/sfdx-typegen@0.6.2/lib/lib/helper.js); [typegen package dependencies](https://cdn.jsdelivr.net/npm/sfdx-typegen@0.6.2/package.json); [Volar position/result mapping](https://github.com/volarjs/volar.js/blob/master/packages/typescript/lib/node/proxyLanguageService.ts); [VS Code 1.95.3 browser loader](https://github.com/microsoft/vscode/blob/1.95.3/extensions/typescript-language-features/web/src/serverHost.ts#L74-L98); [web flag parsing](https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/web/src/webServer.ts#L59-L70); [isolation detection](https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/utils/platform.ts); [web settings](https://github.com/microsoft/vscode/blob/723015baec0b0f0a31f9ceb8e76dbf06b61e5e18/extensions/typescript-language-features/src/configuration/configuration.ts#L368-L375); [LSP filesystem boundary](../packages/salesforcedx-lightning-lsp-common/src/providers/lspFileSystemAccessor.ts); [Aura creation](../packages/salesforcedx-vscode-lightning/src/commands/createAuraComponent.ts#L86-L100); [templates lockfile](../pnpm-lock.yaml#L1404-L1406).
