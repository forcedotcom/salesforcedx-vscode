# Functional workspace discovery and configuration

## SUPERSEDED / REVERTED — user requested Aura-only scope

The broad common/LWC refactor documented below has been undone. These are historical design and verification notes, **not** the current API or current evidence.

- Restored common `BaseWorkspaceContext`, `BaseWorkspaceContextOptions`, test-support subclass, root reexports, legacy filesystem accessor, workspace detector/configuration, path helpers, indexer types/rendering, and tests to HEAD `9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`.
- Restored LWC language-server and extension behavior/config/tests. No LWC inheritance or compiler/indexer/schema/provider migration remains. The LWC extension manifest only tracks the changed shared browser injection as a bundle-cache input.
- Retained shared changes are optional structured filesystem error codes and their wrapper extraction/tests, the Node-free `lspCustomRequests` runtime subpath consumed by Aura, lexical browser `process` injection, and Services' four Aura template asset prefixes. Common/LWC legacy gates retain their original scope; all installed Effect diagnostics apply to Aura/plugin/Lightning/scripts and a focused common filesystem-protocol project.
- Aura's new Effect markup service remains; it does not replace legacy LWC workspace classes. Optional attribute schema/formatting lives inside Aura, not common.
- All installed-host captures and artifact hashes below predate the scope correction. [Fresh Aura-only results](W-25067191-aura-production-results.md) supersede them; current artifact identities and source links live with that evidence. Historical research and evidence are preserved.

## Historical implementation (reverted)

Checkout: `/Users/shane.mclaughlin/.local/share/opencode/worktree/f4a634/witty-panda`

## Breaking API contract

- Removed `BaseWorkspaceContext` and `BaseWorkspaceContextOptions` from the common package root. Removed `src/baseContext.ts`; deep imports of that module also break.
- Removed `LWCWorkspaceContext` and the common test-support `WorkspaceContext` subclass. No class alias, inheritance adapter, or compatibility constructor remains.
- Preserved `AURA_EXTENSIONS` values/type and the `Indexer` call contract.
- This is an intentional breaking change. Repository searches are not evidence that external consumers do not exist; external consumers must migrate.

Common operations live in `salesforcedx-lightning-lsp-common/src/workspaceConfiguration.ts`:

- `makeWorkspaceConfiguration({ type, workspaceRoots, fileSystemAccessor, sfdxTypingsDir? })` returns immutable workspace data and `configureProject()`.
- `readSfdxProjectConfig(root, accessor)`, `discoverNamespaceRoots(options)`, `getModulesDirs(type, roots, accessor)`, and `updateForceIgnoreFile(path, addTsConfig, accessor)` return Effects, not Promises.
- `getModulesDirs` no longer takes the fourth configuration-loader callback. `initialize`, `clearNamespaceCache`, and `updateNamespaceRootTypeCache` are removed; supply the type at construction and use the explicit invalidate/refresh Effects.
- `WorkspaceConfigurationOptions` replaces the old constructor/options combination. There is no connection field: connection ownership remains with the injected `LspFileSystemAccessor`.
- `WorkspaceFileSystemError` identifies the operation, path, and original error message. Malformed configuration produces `WorkspaceConfigurationError`.

LWC operations live in `salesforcedx-lwc-language-server/src/context/lwcContext.ts`:

```ts
const workspace = yield* makeLwcWorkspace({
  type: 'SFDX',
  workspaceRoots,
  fileSystemAccessor,
  sfdxTypingsDir
});
const template = yield* workspace.isLWCTemplate(document);
yield* workspace.invalidateNamespaceRoots;
yield* workspace.refreshNamespaceRoots;
yield* workspace.configureProject();
yield* workspace.configureProjectForTs();
```

`LwcWorkspace` is derived from the factory's Effect success type. Classification functions and configuration operations return Effects. Promise conversion occurs at the existing server's callback boundaries. The unrelated `BaseServer` inheritance remains.

## Common/LWC integration contracts

- LWC compiler/indexer/tag internals compose Effects. Existing Promise-facing factories, indexer methods, and server callbacks remain terminal adapters; library/LSP calls remain explicit Promise boundaries.
- Scheduled initialization calls protected `initializeWorkspace()`, which returns an Effect. Test subclasses suppress this scheduling seam and explicitly run the inherited initialization after installing client handlers. `performDelayedInitialization()` remains a Promise facade.
- `server.ts` is desktop-only. `browser.ts` is the worker entry; the LWC extension's esbuild configuration selects it explicitly. Browser bundles must not import Node transport.
- Compiler metadata types derive from `MetadataSchema`. Cached component indexes decode and encode through the same schema, including date conversion; invalid metadata fails before any write. Unknown JavaScript literal values remain `unknown`, not `any`.
- The internal `TagAttrs.file` is required and nonempty. The old optional declaration could construct a `Tag` whose required filename was actually absent; no production caller used that shape, and `tag.ts` is not a package-root export. The absent-class-members regression still tests empty provider values with a real filename. Existing nullable public lookup results are preserved, not used as mutable cache placeholders.
- Common test fixtures no longer synchronously traverse disk or start unawaited writes during import. Test `beforeAll` hooks run `initializeTestWorkspace` with `FileSystem`, then create content maps and mock findFiles handlers. Unreadable fixtures fail setup instead of silently disappearing.
- Common, LWC, and Aura package diagnostics include their source, test, and nearest build-script TypeScript projects. All 77 installed rules remain enabled; no exclusion or suppression was added to reach zero.

## Discovery and cache behavior

- Construction does no filesystem discovery or configuration writes. Delayed server initialization explicitly warms namespace discovery after client request handlers can be registered.
- Each workspace owns a native Effect `Cache`. Concurrent reads share one lookup. Roots and workspace type are readonly; namespace arrays are frozen.
- `invalidateNamespaceRoots` is lazy: it does not read files. `refreshNamespaceRoots` invalidates and completes a new lookup before returning.
- Failures are invalidated, not retained as rejected memoized Promises. A read immediately following a failed lookup retries. Explicit invalidation is necessary in addition to a zero failure TTL because Effect Cache's expiration comparison can otherwise retain a failure within the same clock millisecond.
- Actual `workspace/findFiles` transport, timeout, and protocol failures reject instead of being reported as a successful empty search. This behavior change allows a subsequent discovery to retry.
- Each SFDX root reads its own `sfdx-project.json`. Package directories are not reused from the first workspace. CORE and unknown-workspace search patterns remain restricted; generated/dependency roots remain excluded.
- Namespace discovery and module configuration targets remain distinct. `getModulesDirs` returns the directories containing configuration, not the set of namespace roots. CORE_ALL configuration still examines project directories below its first root.
- Opening an LWC source/template invalidates lazily. A first-bundle create invalidates before classification. Deletes invalidate after classification against the old cache. Project configuration events invalidate before rediscovery.
- Watcher classification uses `accessor.uriToNormalizedPath`, matching discovery and document classification. It no longer resolves memfs paths against the Node process directory.

## Configuration behavior

Independent-review corrections:

- Accessor-path URI surrogates preserve UNC authorities (`//server/share/project`) without resolving relative memfs keys against the host filesystem. All newly added tag/indexer/typing/configuration call sites use the same conversion; real extension resource URIs remain unchanged. Memfs path round trips retain their original non-file authority.
- Workspace ownership uses the longest containing directory, with a directory boundary and normalized Windows drive letters. Sibling prefixes (`/work/app` versus `/work/app2`) and nested roots produce typings includes and TypeScript extends paths relative to the actual owner.
- Filesystem protocol read/stat/directory responses include optional structured `errorCode`, derived from actual error `code` fields through Services/Effect wrappers, never inferred from message text. Only `FileNotFound` means absence. Permission, unavailable-provider, transport, and older-client unclassified errors fail conservatively; failed discovery is not cached as an empty namespace and unreadable user jsconfig is never overwritten. Local-only telemetry attributes remain intact.
- Project `packageDirectories`/entry `path`, jsconfig `compilerOptions`, and string-array `include` are decoded by consumed-field schemas. Invalid present values fail as `WorkspaceConfigurationError` before writes; intentional missing fields remain optional, unknown user keys survive. JSON parsing remains strict JSON, matching the previous SFDX jsconfig implementation; no new JSONC rewrite behavior was introduced.
- LWC now consumes common's existing `findWorkspaceFiles` operation instead of maintaining a second filesystem-error wrapper.

- Discovery/classification never write configuration.
- Configuration preserves settings → jsconfig → typings ordering. TypeScript configuration remains a separate opt-in operation.
- Existing SFDX jsconfig user fields and unmanaged includes survive; stale managed typings includes are replaced and deduplicated. Semantic equality avoids formatting-only writes.
- Existing tsconfig files suppress jsconfig generation and are not overwritten by TypeScript setup.
- `.forceignore` changes append missing patterns without rewriting existing bytes, CRLF, or blank lines. Repeated configuration is idempotent.
- The extension's typings URI retains its scheme/authority. Actual resource contents are copied through the accessor; missing optional resources are skipped, while rejected reads/writes propagate.
- TypeScript setup uses the accessor directly, without requiring an unrelated workspace connection property.

## Verification performed

- Normal `pnpm install`: passed, including postinstall peer checks; regenerated the lockfile for common/LWC platform dependencies. No shared/symlinked `node_modules`.
- Root `compile`, `lint`, `check:scripts`, `check:effect-diagnostics`, `check:knip`, and `vscode:bundle`: passed. Their graphs contain 42, 103, 12, 73, 43, and 57 tasks respectively; unchanged tasks use normal Wireit caching.
- Explicit uncached Effect CLI checks: **0 findings in all nine projects** — source, tests, and scripts for common, LWC, and Aura. Every project enforces all 77 installed rules. The expanded Lightning diagnostic project also passes, including Node/browser server tests; no tests were excluded.
- Both common/LWC test-project `tsc` commands passed. The LWC project includes its existing custom declaration files.
- Latest uncached package tests after the shared attribute-schema follow-up: common **181/181** (11 files), LWC server **162/162** (14), Aura **14/14** (2), Lightning **24/24** (5), LWC extension **118/118** (19). Total: **499 tests across 51 files**, no skipped tests. Repository scripts separately pass **188/188**. The context-only totals were originally 449, then 477 after review regressions; 499 is the current total.
- Lightning, Services, and LWC `vscode:package` passed, rebuilding all three 68.17.4 VSIXs and their desktop/browser bundles. LWC sourcemaps confirm desktop uses `lwcServerNode`/Node transport, while web uses `lwcServerBrowser`/browser transport with no Node transport input.
- `git diff --check`: passed. No staged changes.
- Additional `check:dupes` **fails**: **129 clones, 1.34%** against the unchanged **0%** threshold. Reran the same installed jscpd against raw archived HEAD (`9a7d0546e843b6bce0a71a4f5d1d18fdad3ab965`): **148 clones, 1.51%**. Before deduplication: 131/1.36%, three exact fragments absent from baseline. Shared SFDX TypeScript config loading and component-provider refresh remove two refactor fragments; protocol-result validation also shares its implementation. The remaining `compiler.ts` fragment is the baseline member-mapping duplication with `x.loc` changed to `isNotUndefined(x.loc)`; `bundleRename.ts`/Services matches baseline exactly. Final **128 exact baseline matches, one predicate-only changed baseline fragment, zero newly introduced fragments**. No baseline code, thresholds, or exclusions were removed. Durable comparison: `test/productionAuraHost/evidence/dupesComparison.json` under Lightning.

Logs: approved temporary directory `/private/var/folders/r4/pj95jr_j41707b_yfx_pfwf80000gn/T/opencode/`, files `integration-{install,compile,lint,check-scripts,diagnostics,knip,bundle,all77-source-test-scripts,tests-canonical,test-typechecks,lwc-extension-tests,packages,dupes}.txt`.

Added regression coverage: concurrent single-flight reads, no constructor I/O, no writes from classification, lazy invalidation versus warm refresh, immediate retry after transient read and actual findFiles protocol failures, per-workspace package directories with repeated names, CORE/unknown restrictions, browser first-bundle creation/deletion/configuration events, actual extension URI typings copies, managed jsconfig/user-field preservation, tsconfig preservation, exact forceignore bytes, configuration without a separate connection property, invalid metadata rejected before persistence, and empty tag filenames rejected.

Latest validation, including the attribute-schema follow-up, completed on the same checkout and `sm/W-25067191-aura-ts-poc-results`: actual installed desktop **60/60**, pure Chromium browser **60/60**, desktop activation-off **3/3**, browser activation-off **3/3**. Seven new checks cover actual attribute presentation through Aura/LWC providers, and Aura definition selection is exact. Browser uses Services-owned `memfs:/aura-production`, COI true, no Node `process`, and no remote host. Existing desktop Playwright is **10/10**, one worker, zero retries, VSIX mode. No authenticated org was needed.

All three final VSIX hashes match `test/productionAuraHost/evidence/hostArtifacts.json` and `verification.json`. `sourceArtifactLinks.json` proves **120 packaged/local/installed bundle byte matches and 469 current-source links**, including the shared attribute schema, reviewed filesystem protocol handler, and Aura worker. No Tern archive entries or bundle-map inputs remain. Earlier production captures are preserved under `evidence/preWorkspaceContext/` and `evidence/preAttributeSchema/`; historical POC evidence is unchanged. Exact final hashes, commands, and historical failed driver attempt are recorded in `W-25067191-aura-production-results.md`.

Latest raw logs live in `.wireit/aura-attribute-*.log`, including the uncached **499/499** unit run, **188/188** repository scripts, packaging, all four installed hosts, and explicit all-77 diagnostics for all nine common/LWC/Aura projects. Prior `.wireit/aura-context-final-*.log` files remain historical. No commit, staging, push, merge, or GUS write was performed.

## URI-native VS Code detector follow-up

- LWC passes original workspace-folder URIs to `detectWorkspaceType`. Marker probes use `Utils.joinPath` and `workspace.fs` directly, preserving scheme, authority, escaped/non-ASCII paths, and parent markers outside opened roots. No folder guessing or `fsPath` reconstruction remains in this boundary.
- `detectWorkspaceUri` owns the single classification algorithm. Existing LSP/path consumers retain their Promise contract through `detectWorkspace`'s explicit `workspacePathToUri` / `workspacePathFromUri` adapter, including relative virtual keys and UNC paths. Probe ordering and exact file-type checks are unchanged; multiple roots still require all `CORE_PARTIAL`.
- Only structured `FileNotFound` becomes absence. Permission, provider, and unclassified transport failures remain typed `WorkspaceDetectionError` failures with operation, URI, code, and original message. Error-code extraction is shared with the existing filesystem protocol handler.
- Installed-host captures and VSIX/source hash evidence described above predate this detector follow-up. They are historical evidence, not validation of these changed sources; no capture or hash was relabeled.
- Follow-up validation: normal `pnpm install`; root `compile`, `lint`, `check:effect-diagnostics` (all 77 rules unchanged), `check:knip`, and `vscode:bundle` passed. Common **211/211**, LWC server **162/162**, Aura **14/14**, Lightning **24/24**, and LWC extension **118/118** passed (**529 total**). Explicit common/LWC/Aura/LWC-extension test-project typechecks passed; Lightning's test task also typechecked its projects. New provider tests run actual shared classification against mocked `workspace.fs` callbacks, not mocked classification results.
- Follow-up `check:dupes` fails: **129 clones, 1.34%**, unchanged **0%** threshold; no gate was relaxed. Logs: `.wireit/uri-detector-{compile,lint,diagnostics,knip,bundle,tests,typechecks,dupes}.log`. Production installed-host tests were not rerun for this follow-up.

### Windows/UNC parent-probe correction

- Regression reproduction failed **10** cases before correction (`.wireit/uri-windows-red.log`). Legacy paths now normalize separators and drive-letter casing before URI construction. Only explicit drive/UNC paths use `URI.file`; relative accessor keys remain relative surrogates, never provider-URI guesses.
- `workspaceParentUri` uses `Utils.dirname`, except at exact file drive/share roots, where the parent is the root itself. No path-prefix matching, substring reconstruction, host-platform dependency, or Node-only Windows path implementation is used. Non-file providers retain normal URI parent semantics, even with drive/share-shaped paths.
- Actual compiled-detector callbacks confirm parent markers: `C:\work\project` → `c:/work/workspace-user.xml`; `c:/` → `c:/workspace-user.xml`; `\\server\share\project` and `//server/share` → `//server/share/workspace-user.xml`; `project/nested\mixed` → `project/nested/workspace-user.xml`. Complete ordered callbacks: `.wireit/uri-windows-actual-probes.log`.
- Latest validation passed: normal install; common **237/237** (including **43** provider/path detector regressions); LWC server **162/162**; Aura **14/14**; Lightning **24/24**; LWC extension **118/118** — **555 total**. Common/LWC test-project typechecks, root compile/lint/all-77 Effect diagnostics/knip, and desktop/browser bundles passed. Logs: `.wireit/uri-windows-{common,tests,typechecks,compile,lint,diagnostics,knip,bundle}.log`.
- Installed-host runs were not started or relabeled. Earlier VSIX/hash/host evidence remains historical; the current sources require fresh packaging and installed-host captures for that proof.
