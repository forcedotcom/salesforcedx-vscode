# Working with Libraries

This project depends on several Salesforce libraries. To develop or debug against local changes in those libraries, use the workflow below.

## Libraries Used

| Package                                                                                     | Repo                                                                                        | npm                                                                                                    |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [@salesforce/source-deploy-retrieve](https://github.com/forcedotcom/source-deploy-retrieve) | [forcedotcom/source-deploy-retrieve](https://github.com/forcedotcom/source-deploy-retrieve) | [@salesforce/source-deploy-retrieve](https://www.npmjs.com/package/@salesforce/source-deploy-retrieve) |
| [@salesforce/core](https://github.com/forcedotcom/sfdx-core) (sfdx-core)                    | [forcedotcom/sfdx-core](https://github.com/forcedotcom/sfdx-core)                           | [@salesforce/core](https://www.npmjs.com/package/@salesforce/core)                                     |
| [@salesforce/source-tracking](https://github.com/forcedotcom/source-tracking)               | [forcedotcom/source-tracking](https://github.com/forcedotcom/source-tracking)               | [@salesforce/source-tracking](https://www.npmjs.com/package/@salesforce/source-tracking)               |
| [@salesforce/apex-node](https://github.com/forcedotcom/salesforcedx-apex)                   | [forcedotcom/salesforcedx-apex](https://github.com/forcedotcom/salesforcedx-apex)           | [@salesforce/apex-node](https://www.npmjs.com/package/@salesforce/apex-node)                           |
| [@salesforce/templates](https://github.com/forcedotcom/salesforcedx-templates)              | [forcedotcom/salesforcedx-templates](https://github.com/forcedotcom/salesforcedx-templates) | [@salesforce/templates](https://www.npmjs.com/package/@salesforce/templates)                           |

Related: `@salesforce/apex` (LWC module resolver; repo not in metadata). `@salesforce/apex-tmlanguage` ([forcedotcom/apex-tmLanguage](https://github.com/forcedotcom/apex-tmLanguage)): **root** `package.json` `devDependencies` only; grammar files are copied from **repo root** `node_modules/@salesforce/apex-tmlanguage/grammars/` in each extension (`../../node_modules/...` from `packages/<name>`). Shared Apex language configuration: **`extension-assets/syntaxes/apex.configuration.json`** (source of truth); `salesforcedx-vscode-apex-log` and `salesforcedx-vscode-apex` copy it into each package’s `syntaxes/` during `copy:grammars`. `salesforcedx-vscode-apex-log` `copy:grammars` also writes `apex.tmLanguage`; SOQL copies `soql.tmLanguage`; Apex copies `apex.tmLanguage` plus that config. In `salesforcedx-vscode-apex`, `compile` depends on `copy:grammars` (`vscode:bundle` does not list `copy:grammars` separately). `@salesforce/playwright-vscode-ext` (in-monorepo workspace package at `packages/playwright-vscode-ext`, not an external repo): also declared in **root** `package.json` `devDependencies` so pnpm links it into **repo root** `node_modules/@salesforce/playwright-vscode-ext/`, needed because root-level scripts like `scripts/codeBuilderLocalE2E.mts` import it directly.

## Running Extensions with Local Library Builds

1. **Build the library** — In the library repo, run its build script (usually `yarn build` or `npm run build`).

1. **Copy output to node_modules** — Copy the library's output folder (e.g. `lib` from salesforcedx-templates) into the corresponding `node_modules` folder in this project.
   - Target: `node_modules/@salesforce/<package-name>/` (repo root or the consuming package's `node_modules` under pnpm).
   - Alternative: `pnpm link` if you're comfortable with it; copy is simpler and avoids symlink quirks.

1. **Bundle** — Run `pnpm run vscode:bundle`. See [Build](./Build.md) for bundling details.
   - **Wireit cache:** Wireit only watches `node_modules` paths listed in `wireit.files`. `salesforcedx-vscode-services` tracks `node_modules/@salesforce/templates/lib/**`; for other copied libraries, use `WIREIT_CACHE=none` so the bundle runs with your changes instead of a cached result:

     ```bash
     WIREIT_CACHE=none pnpm run vscode:bundle
     ```

1. **Launch** -
   - Desktop: from the Launch dropdown, click "Launch extensions without compile" (the `vscode:bundle` command does the compilation for you)
   - Web: `pnpm run run:web`
1. **Repeat** — After any change to the library: build → copy → bundle -> Launch.
1. **Restore (optional)** — When done, run `pnpm install` to restore the published versions from `pnpm-lock.yaml`.

## Consumer Library Verification in CI

`apexConsumerNuts.yml` is currently disabled while the CLI consumers migrate. See the [Apex Node major compatibility gate](../packages/salesforcedx-apex/docs/consumer-compatibility.md) for the pinned consumer compile results and release blockers, and the [Apex Node migration guide](../packages/salesforcedx-apex/docs/migration-guide.md) for the consumer migration steps.

**SHA Marker Pattern:** Workflow stamps `$GITHUB_SHA` into the packed lib as `BRANCH_BUILD_SHA.txt`. Before tests run, verification step resolves the lib's entry and checks the marker matches the branch SHA, ensuring the consumer loaded the branch tarball (not published npm). Guards against silent fallback if tarball swap fails.
