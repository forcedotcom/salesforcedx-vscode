# Publishing Apex Node

`@salesforce/apex-node` versions independently of the VS Code extensions. GitHub Actions uses conventional commits affecting Apex Node source, `package.json`, or `tsconfig.json` to choose the version, prepend release notes to the changelog, and create an `apex-node-v*` tag. For a commit that also touches files outside `packages/salesforcedx-apex`, use `apex` or `apex-node` as the conventional scope and describe the library change in the subject if it should count toward an Apex Node release. Otherwise, its monorepo subject and breaking-change notes are ignored for both versioning and release notes. Workspace consumers keep `@salesforce/apex-node: workspace:*` and bundle their local workspace build.

## One-time npm setup

After `publishApexNode.yml` is on GitHub and the candidate is approved for release, open [the existing npm package settings](https://www.npmjs.com/package/@salesforce/apex-node/access) as a package maintainer. Under **Trusted Publisher**, add a GitHub Actions connection:

- Organization: `forcedotcom`
- Repository: `salesforcedx-vscode`
- Workflow filename: `publishApexNode.yml`
- Environment: leave blank
- Allowed actions: enable **npm publish**. Dist-tag management is unnecessary for `npm publish --tag latest`.

Keep the existing publisher until the first successful release from this workflow. [npm expires unvalidated connections after two days](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry), so add the connection when ready to release. GitHub Actions uses OIDC; it needs no npm publish token.

## Release

After the consumer compatibility gate is approved, run the workflow on `develop` with the major override. CI bumps `9.0.7` to `10.0.0` and creates the release tag:

```sh
gh workflow run publishApexNode.yml --repo forcedotcom/salesforcedx-vscode --ref develop -f releaseType=major
```

CI tests the tagged checkout, packs it, installs the tarball in an isolated directory using public npm dependencies, then publishes that tarball directly to `latest`. Verify the run and `npm view @salesforce/apex-node dist-tags`. After the first successful release, retire the old publisher in coordination with the standalone repo maintainers.

After the first version bump, pushes on `develop` that change the release paths trigger the workflow. Test-, docs-, and changelog-only changes do not trigger publication. Automatic releases skip when no release notes are generated. If publishing fails after CI creates the tag, re-run the failed publish job or dispatch the workflow with the existing `tag` input to retry without bumping the version again.
