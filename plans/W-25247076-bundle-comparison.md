# W-25247076: services bundle comparison

Pre-change `develop`: `d5c377502`. Review baseline: `0f840a2dee3265165aaad753c8542630523e3640`. Reviewed implementation: `a8bcc3e`. Each build uses its own lockfile, Node 24.20.0, pnpm 12.14.0, and esbuild 0.28.2. From the root of each snapshot:

```sh
pnpm install --frozen-lockfile
unset DEBUG_BUNDLE ESBUILD_WEB_LOCAL ESBUILD_WEB_ORG_ALIAS
pnpm --filter salesforcedx-vscode-services vscode:bundle
wc -c packages/salesforcedx-vscode-services/dist/{index.mjs,web/index.js}
```

| Minified file | Pre-change `develop` | Review baseline | Reviewed implementation | vs. `develop` | vs. review baseline |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop `dist/index.mjs` | 8,274,263 B | 8,160,103 B | 8,160,252 B | −114,011 B | +149 B |
| Web `dist/web/index.js` | 7,429,331 B | 7,489,702 B | 7,489,846 B | +60,515 B | +144 B |

Counts are of emitted JavaScript only and match `dist/{node,browser}-metafile.json`. The `develop` comparison includes dependency changes, not just schema adoption. No `@salesforce/effect-schemas` code shipped on `develop`. The review baseline and reviewed implementation emit the same shared structs on both targets, verified by tracing emitted JavaScript through the source maps:

- `api/query`: `QueryEnvelope` (both REST page shapes), `QueryCursor`, `QueryRequest$60_61`, `QueryRequest$62`, `QueryRows`, and `QueryTotals`. The request, row, and total structs still emit constructor calls even though the page decoder does not use them.
- `api/apexRest`: `DebuggingInfo`, `ApexTestMethod`, `ApexTestClass`, `TestDiscoveryResult`, `SyncCodeLocation`, `SyncCodeCoverageResult`, `SyncCodeCoverageWarning`, `SyncTestSuccess`, `SyncTestFailure`, `SyncTestResult`, `ApexTestRunResult`, `ApexTestQueueItem`, `ApexTestResult`, `FlowTestResult`, `ApexCodeCoverageDetail`, `ApexCodeCoverage`, and `ApexCodeCoverageAggregate`. The full shared `ApexTestRunResult` struct survives the `ClassesCompleted` field access; unrelated structs such as `TestDiscoveryResult` survive too.
- `api/smallRest` contributes no bytes to either services target.

For each bundle, positive `bytesInOutput` entries identify one Effect 4 package (4.1.4 on `develop`, 4.2.1 in both review snapshots) and the intentional Effect 3.22.4 compatibility package. The emitted JavaScript has one version literal for each, mapped to its respective `effect/src/internal/version.ts`. Both targets use Apex's ESM entry, not its CommonJS build. No OpenCode client or additional Effect copy was found in the services output.

## OpenCode alignment: blocked upstream

The npm registry has no published `@opencode/client` compatible with Effect 4.2.x. Even `2.5.1` declares the exact `4.1.0` peer; its `@opencode/schema` and `@opencode/protocol` dependencies also pin `4.1.0` directly. Switching to the Promise entry alone would not remove those installs. The workspace keeps its existing `2.4.2` / `4.1.0` pair behind the Promise boundary without a peer override.
