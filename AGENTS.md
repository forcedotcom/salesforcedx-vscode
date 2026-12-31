# Engineering working agreements

- Write scripts in TypeScript with Effect; prefer this over Bash or Python.
- Prefer unary, pipeable helpers. When a helper takes both data and configuration/callbacks, curry the configuration first so the returned function accepts the data (`withArchive(use)(bytes)`), rather than `withArchive(bytes, use)`; this lets callers compose it with `.pipe` / `Effect.flatMap`.
- Use `@salesforce/octokit-effect` for GitHub API interactions in scripts. Use the GitHub CLI only for operations the local package does not support.
- Before editing, inventory existing package APIs and schemas; reuse them first, and add new ones only for a demonstrated gap.
- Never bypass Git hooks or use `--no-verify`.
- Do not set environment variables intended to skip quality gates.
- Verify through Wireit-backed `pnpm <script>` from the repo root, or `pnpm --filter <package> <script>` for scoped checks. Invoke ESLint, Vitest, or TypeScript directly only to diagnose a specific failure, never as a substitute for the Wireit check.
- Fix known check failures and inspect the staged diff before committing. Let the configured pre-commit workflow run normally.
- Do not weaken or disable quality rules merely to make checks pass.
- Use narrowly justified suppressions only where the underlying API boundary genuinely requires one.
- Preserve unrelated user changes.
- Catalog-managed `devDependencies` (`pnpm-workspace.yaml` `catalog:`) must be referenced as `catalog:`, never as a literal range — even an equal one (`package-json-catalog-deps` lint enforces this for root and `packages/*/package.json`). Runtime `dependencies` keep literal ranges: publishable packages pack/install outside the workspace, where `catalog:` cannot resolve. To add or bump a cataloged devDependency: edit only `pnpm-workspace.yaml`, run `pnpm install`, commit both files together; never hand-edit `pnpm-lock.yaml` (catalog specifiers/resolved versions live under its `catalogs:` section, importers record `specifier: catalog:`). A package needing a different devDependency version gets a named catalog (`catalogs.<name>` in `pnpm-workspace.yaml`) and references `catalog:<name>` — still not a literal.
- Do not commit unless explicitly requested.
- When needing to fetch records from GUS use sf CLI and run outside the sandbox.

When adding or removing a VS Code extension package, changing `.vscode/launch.json`, or adding a subset launch group, read [`.agents/skills/vscode-extension-launch/SKILL.md`](.agents/skills/vscode-extension-launch/SKILL.md) before editing.
