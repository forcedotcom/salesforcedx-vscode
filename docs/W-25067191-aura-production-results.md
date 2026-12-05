# Aura production architecture and verification

## Architecture

Lightning configures the [Aura TypeScript plugin](../packages/aura-typescript-plugin/README.md) in VS Code's built-in TypeScript service. Generated virtual files provide controller/helper/renderer context without changing user source or loading a second TypeScript runtime. Ordinary JavaScript operations retain the injected service's behavior. Cold signature requests resolve the requested callee through the public checker; synchronous cancellation preserves the original exception object.

The canonical exported [declarations](../packages/salesforcedx-vscode-lightning/src/resources/typings/aura.d.ts) and separate Aura-only global wrapper share one schema. The offline [API inventory](../packages/salesforcedx-vscode-lightning/test/auraDeclarations/publicApiInventory.json) preserves source provenance and 164 approved methods across eight interfaces. Regression tests check exact method coverage, strict positive/negative contracts, and nullable localization callbacks. Application-defined values remain unknown rather than `any`.

Aura markup has language ID `aura`, with its own attribute schema, component/interface definitions, and native HTML/CSS assistance. [Finite attribute schemas](../packages/salesforcedx-aura-language-server/README.md) supply completions, hover descriptions, defaults, and diagnostics for 98 component-specific properties; open/composite values remain unrestricted. Lightning discovers projects and supplies `{ auraNamespaceRoots: [{ uri, namespace }] }` through initialization options and standard workspace configuration updates; the markup server does not read Salesforce project files. Existing customer JavaScript configs are preserved; newly generated Aura configs enable `checkJs` and disable `noImplicitAny`.

LWC compatibility changes only accept the `aura` language in its client selector and activation events and the shared Aura-markup predicate. LWC providers and workspace implementation are not migrated.

## Maintained checks

- Plugin tests: real TypeScript Sessions, first-request signatures, cancellation identity, source preservation, mapping, definitions/references/rename, and ordinary-JavaScript on/off equality.
- Lightning tests: configuration lifecycle, package-root changes, declarations, markup attributes, and activation controls.
- [Installed-host harness](../packages/salesforcedx-vscode-lightning/test/productionAuraHost/hostTest.ts): actual packaged providers and commands on desktop and browser, including creators and rename. Browser uses Services-owned memfs, cross-origin isolation, and no Node `process`.
- [Aura Actions](https://github.com/forcedotcom/salesforcedx-vscode/actions/workflows/auraE2E.yml) and [PR #8702](https://github.com/forcedotcom/salesforcedx-vscode/pull/8702): current CI results. Local run captures, machine paths, artifact hashes, and historical POC reports are not source fixtures.

Local schema-integration verification: Aura server 211/211 tests; TypeScript plugin 109/109; Lightning 77/77. Development desktop passed 108/108 provider/environment checks; stable 68.17.6 installed desktop and browser each passed 113/113 including creators and rename. Each of the three hosts passed 3/3 activation-off checks. These runs include component-specific enum completion, hover/default parity, exact invalid-value ranges, correction clearing, and ordinary JavaScript suggestion diagnostics. LWC coexistence was not rerun for this schema integration.

Root compile, lint, scripts checks, tests, Effect diagnostics, and knip passed. Duplication remains failing: 137 clones at a zero threshold; all 120 implicated files are byte-identical to the integration's starting commit. No threshold or rule was relaxed.

## Reproduce

From repository root, install dependencies and build/package Lightning, Services, and LWC VSIXs with the repository tasks before running the installed-host harness. The runner reads VSIX versions from each package manifest.

```sh
pnpm install --frozen-lockfile
npm run test -w @salesforce/aura-typescript-plugin
npm run test -w salesforcedx-vscode-lightning
node scripts/aura/productionAuraHost.mts --desktop --templates --lwc
node scripts/aura/productionAuraHost.mts --development --desktop --lwc
node scripts/aura/productionAuraHost.mts --web --templates
node scripts/aura/productionAuraHost.mts --web --templates --lwc
node scripts/aura/productionAuraHost.mts --desktop --off
node scripts/aura/productionAuraHost.mts --web --off
npm run test:desktop -w salesforcedx-vscode-lightning
```

Run hosts sequentially: each recreates its generated workspace. Preserve `test/productionAuraHost/generated/workspace/productionEvidence.json` before the next run. To decode captured host stdout and record local VSIX identities:

```sh
node scripts/aura/productionAuraHost.mts --capture /absolute/path/to/host.log
```

Captures and manifests go to ignored `packages/salesforcedx-vscode-lightning/test/productionAuraHost/generated/evidence/`. Evidence is logged in bounded chunks because desktop VS Code drops oversized console arguments; capture rejects missing, conflicting, or mixed-run chunks. Creator checks wait for each generated document to open before launching the next command: command registration starts an Effect fiber, so `executeCommand` returning does not mean creation finished.

Keep raw logs and source/artifact comparisons in generated output or CI artifacts, never checked-in evidence directories. The checked-in API inventory is a declaration regression contract, not a run artifact.
