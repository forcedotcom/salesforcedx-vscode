# Publishing Apex Node

`@salesforce/apex-node` versions independently of the VS Code extensions. GitHub Actions uses conventional commits affecting Apex Node source, `package.json`, or `tsconfig.json` to choose the version, prepend release notes to the changelog, and create an `apex-node-v*` tag. For a commit that also touches files outside `packages/salesforcedx-apex`, use `apex` or `apex-node` as the conventional scope and describe the library change in the subject if it should count toward an Apex Node release. Those scopes are omitted from the VS Code release notes; use a VS Code package scope for a separate user-facing extension change. Otherwise, the monorepo subject and breaking-change notes are ignored for both versioning and release notes. Workspace consumers keep `@salesforce/apex-node: workspace:*` and bundle their local workspace build.

## npm trusted publishing

`publishApexNode.yml` uses npm trusted publishing. If the connection needs to be recreated, open [the npm package settings](https://www.npmjs.com/package/@salesforce/apex-node/access) as a package maintainer. Under **Trusted Publisher**, add a GitHub Actions connection:

- Organization: `forcedotcom`
- Repository: `salesforcedx-vscode`
- Workflow filename: `publishApexNode.yml`
- Environment: leave blank
- Allowed actions: enable **npm publish**. Dist-tag management is unnecessary for `npm publish --tag latest`.

[npm expires unvalidated connections after two days](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry), so add the connection when ready to release. GitHub Actions uses OIDC; it needs no npm publish token. If the standalone repo's publisher is still configured, coordinate its retirement with its maintainers.

## Release

`publishApexNode.yml` shipped its first npm release, `@salesforce/apex-node@10.0.0`, from Git tag `apex-node-v10.0.0`. Pushes on `develop` that change the release paths trigger the workflow. Test-, docs-, and changelog-only changes do not trigger publication, and automatic releases skip when no release notes are generated. Use `releaseType=major` only when intentionally publishing the next major version.

CI tests the tagged checkout, packs it, installs the tarball in an isolated directory using public npm dependencies, then publishes that tarball directly to `latest`. Verify the run and `npm view @salesforce/apex-node dist-tags`.

If publishing fails after CI creates the tag, re-run the failed publish job or dispatch the workflow with the existing `tag` input to retry without bumping the version again.
