# Publishing Apex Node

`@salesforce/apex-node` versions independently of the VS Code extensions. GitHub Actions uses conventional commits affecting `packages/salesforcedx-apex` to choose the version, update the manifest and changelog, and create an `apex-node-v*` tag. Workspace consumers keep `@salesforce/apex-node: workspace:*` and bundle their local workspace build.

## npm trusted publishing

`publishApexNode.yml` uses npm trusted publishing. If the connection needs to be recreated, open [the npm package settings](https://www.npmjs.com/package/@salesforce/apex-node/access) as a package maintainer. Under **Trusted Publisher**, add a GitHub Actions connection:

- Organization: `forcedotcom`
- Repository: `salesforcedx-vscode`
- Workflow filename: `publishApexNode.yml`
- Environment: leave blank
- Allowed actions: enable **npm publish**. Dist-tag management is unnecessary for `npm publish --tag latest`.

[npm expires unvalidated connections after two days](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry), so add the connection when ready to release. GitHub Actions uses OIDC; it needs no npm publish token. If the standalone repo's publisher is still configured, coordinate its retirement with its maintainers.

## Release

`publishApexNode.yml` shipped its first npm release, `@salesforce/apex-node@10.0.0`, from Git tag `apex-node-v10.0.0`. Package changes on `develop` trigger the workflow, which uses conventional commits to determine the next release. Use `releaseType=major` only when intentionally publishing the next major version.

CI tests the tagged checkout, packs it, installs the tarball in an isolated directory using public npm dependencies, then publishes that tarball directly to `latest`. Verify the run and `npm view @salesforce/apex-node dist-tags`.

If publishing fails after CI creates the tag, re-run the failed publish job or dispatch the workflow with the existing `tag` input to retry without bumping the version again.
