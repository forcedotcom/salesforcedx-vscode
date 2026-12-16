# SOQL Language Server

The SOQL Language Server provides diagnostics and completions for SOQL queries in the Salesforce SOQL VS Code extension and other LSP-compatible editors.

The Salesforce SOQL VS Code extension bundles its node server and web worker from this package. npm publication for other editor integrations is coordinated separately.

## Development

From the repository root:

```sh
pnpm --filter @salesforce/soql-language-server compile
pnpm --filter @salesforce/soql-language-server test
pnpm --filter @salesforce/soql-language-server lint
```

To build the extension and its language-server bundles:

```sh
pnpm --filter salesforcedx-vscode-soql vscode:bundle
```

## License

BSD 3-Clause. See [LICENSE.txt](LICENSE.txt).
