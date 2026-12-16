# Aura TypeScript plugin

Contextual assistance in the **injected** TypeScript service. No second TypeScript runtime, VS Code dependency, Node filesystem access, checker mutation, or source rewrites.

## Integration contract

- Package: `@salesforce/aura-typescript-plugin`.
- Desktop `main`: `dist/index.cjs`, directly exports the initializer.
- Browser `browser`: `dist/index.mjs`, default exports the initializer.
- Both bundles include Effect; neither includes TypeScript. Ship `package.json` and both bundles in a real `node_modules/@salesforce/aura-typescript-plugin/` directory visible to the TypeScript plugin loader. No runtime dependency installation is necessary for those bundled entrypoints.
- The consuming extension's bundle task must depend on `../aura-typescript-plugin:bundle`; `compile` alone produces typechecked `out/` files, not the shipped entrypoints.
- The integration owner supplies the canonical declaration resource. **Do not duplicate its schema here.** It must be an external module exporting `namespace Aura` with `Component` and `Event`, plus named `$A`. `declarationsPath` references this module, **not** the ambient wrapper. Ambient declarations apply project-wide; use the separate ambient wrapper only in genuinely Aura-only projects.

```json
{
  "name": "@salesforce/aura-typescript-plugin",
  "enable": true,
  "roots": ["/project/force-app/main/default/aura"],
  "declarationsPath": "/extension/resources/typings/aura.d.ts",
  "activationMode": "always"
}
```

Paths are TypeScript-host filenames, not VS Code URI strings. Roots match complete directory boundaries. `enable`, `roots`, and `declarationsPath` are required; missing/invalid configuration fails closed. `activationMode`: `always` (default), `configured` (exclude inferred projects), or `off`. Live `configurePlugin` changes are supported.

Only sole top-level object-expression Controller/Helper/Renderer `.js` files under configured roots receive virtual files. Malformed source uses TypeScript recovery; other shapes keep ordinary JavaScript behavior. Statically named controller callbacks receive positional component/event/sibling-helper context; renderer callbacks component/helper. A generic identity function infers the original object as `T`, adding `ThisType<T>` and callback context only to those function-valued keys. Data, accessors and dynamic keys retain ordinary inference. The contextual signature is unioned with TypeScript's `Function` (which has no call signature): explicit JSDoc stays assignable while only the callback signature supplies contextual parameters. Without that union, an explicit incompatible parameter can collapse the whole object's `this` inference to `any`. This preserves `this.other()` definitions and return-type flow, including returns inferred from contextual callback parameters. Explicit parameter/object/`@this` JSDoc remains authoritative. Helpers receive no conventional parameter types.

## Safety

Original snapshots are returned unchanged. Generated modules contain one contiguous copied UTF-16 interval; synthetic prefix/suffix have no reverse mapping. Virtual files are registered with public mixed-content `ScriptInfo` APIs and hidden from project file lists. Missing/deleted generated snapshots never fall through to stale ScriptInfos. Scoped cleanup restores original host descriptors and detaches virtual files.

Completions/details, hover, signature, definitions/type definitions and contextual helper references/rename query virtual files. Diagnostic filtering also checks individual framework parameters there. Completion metadata binds details to source, position, name and virtual-file generation. Auto-import and warning candidates from generated code are excluded. Synthetic identity-call signatures are rejected even when their argument spans map. Nested documentation links and all document/context/original spans are mapped. A supplemental action is rejected in full when any edit cannot map.

Generic operations run against the same injected service with virtual-file roots temporarily excluded, then restore availability. Diagnostics/related information, formatting, fixes, refactors, imports, paste, classifications, hints, selections, outline, symbols, ordinary references/rename, call hierarchy and emit are not disabled. Helper reference/rename supplementation uses TypeScript-resolved definitions and reference groups, not property-name matching. Unknown language-service methods retain their injected implementation. `getProgram()` remains the injected internal compiler program; it is not a filtered public editor response.

The sole diagnostic exception is TS7044 (implicit-any parameter suggestion) or TS7006 (the corresponding user-enabled strict error): remove it only when its exact file/span identifies a top-level framework parameter and the virtual checker resolves that parameter to an object type with members. Missing/unresolved declarations, `any`/`unknown`/`never`, empty objects, ordinary helper arguments, nested callbacks and unrelated JavaScript retain their original diagnostics. Collect originals before querying the typed program, outside the root-exclusion scope. Kept diagnostic objects, ranges, related information and order remain unchanged; companion diagnostics are never published. No JavaScript validation or suggestion setting is disabled. Raw TypeScript diagnostic/checker exceptions propagate unchanged, including cancellation identity.

Temporarily excluding and restoring virtual-file roots preserves semantics but adds work when alternating generic and contextual requests. No claim of real desktop/browser provider validation is made by these package tests; the integration owner runs those hosts against the bundles.

## Checks

From repository root:

```text
npm run compile -w @salesforce/aura-typescript-plugin
npm run lint -w @salesforce/aura-typescript-plugin
npm run test:compile -w @salesforce/aura-typescript-plugin
npm run test -w @salesforce/aura-typescript-plugin
npm run check:effect-diagnostics -w @salesforce/aura-typescript-plugin
```

Tests use actual TypeScript server Sessions for configured/inferred projects, late `create` after a warmed program, unsaved changes, closed-file deletion, close/reopen, helper symbol identity across package roots, source preservation, project/emit privacy, and differential generic operations including applied edits. Aura-file off/on comparisons cover controller/renderer/helper `this` members, inferred return values, exact definitions, `super`, and explicit JSDoc. Separate tests cover strict boundary mapping and both physical entrypoints. The delayed-create harness does not impersonate a browser module loader.

Root compile/lint/test/Effect-diagnostic tasks include this package. Source, tests and build scripts inherit the full Effect ESLint rules and all installed Effect language-service diagnostics. The Lightning VSIX staging task installs the two bundles and their manifest as a physical plugin package; it does not copy workspace dependency symlinks.
