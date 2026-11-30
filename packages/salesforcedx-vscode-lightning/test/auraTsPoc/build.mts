/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
// eslint-disable-next-line import/no-extraneous-dependencies -- Repository-root build dependency; standalone Node fixture builder.
import { build } from 'esbuild';
// eslint-disable-next-line no-restricted-imports -- Standalone Node build script, never bundled into the extension.
import { mkdir, writeFile, copyFile } from 'node:fs/promises';

const root = new URL('./generated/', import.meta.url);
const write = (file: string, content: unknown) =>
  Effect.tryPromise(() => writeFile(new URL(file, root), JSON.stringify(content, undefined, 2)));
const plugin = new URL('node_modules/@salesforce/aura-ts-poc/', root);
const program = Effect.gen(function* () {
  yield* Effect.tryPromise(() => mkdir(plugin, { recursive: true }));
  yield* write('package.json', {
    name: 'aura-ts-poc-probe',
    publisher: 'salesforce',
    version: '0.0.1',
    engines: { vscode: '^1.90.0' },
    main: './dist/main.cjs',
    browser: './dist/browser.js',
    activationEvents: ['*'],
    capabilities: { virtualWorkspaces: true, untrustedWorkspaces: { supported: true } },
    contributes: process.argv.includes('--ambient-only')
      ? {}
      : {
          typescriptServerPlugins: [{ name: '@salesforce/aura-ts-poc', enableForWorkspaceTypeScriptVersions: true }]
        }
  });
  yield* write('node_modules/@salesforce/aura-ts-poc/package.json', {
    name: '@salesforce/aura-ts-poc',
    version: '0.0.1',
    main: './index.cjs',
    browser: './browser.js'
  });
  yield* Effect.tryPromise(() =>
    build({
      entryPoints: [new URL('plugin.ts', import.meta.url).pathname],
      outfile: new URL('factory.cjs', plugin).pathname,
      bundle: true,
      platform: 'node',
      format: 'cjs'
    })
  );
  yield* Effect.tryPromise(() =>
    writeFile(new URL('index.cjs', plugin), "module.exports = require('./factory.cjs').default;\n")
  );
  yield* Effect.tryPromise(() =>
    build({
      entryPoints: [new URL('plugin.ts', import.meta.url).pathname],
      outfile: new URL('browser.js', plugin).pathname,
      bundle: true,
      platform: 'browser',
      format: 'esm'
    })
  );
  yield* Effect.forEach(['node', 'browser'] as const, platform =>
    Effect.tryPromise(() =>
      build({
        entryPoints: [new URL('probe.ts', import.meta.url).pathname],
        outfile: new URL(platform === 'node' ? 'dist/main.cjs' : 'dist/browser.js', root).pathname,
        bundle: true,
        platform,
        format: 'cjs',
        external: ['vscode']
      })
    )
  );
  yield* Effect.tryPromise(() =>
    build({
      entryPoints: [new URL('hostTest.ts', import.meta.url).pathname],
      outfile: new URL('dist/hostTest.cjs', root).pathname,
      bundle: true,
      platform: 'browser',
      format: 'cjs',
      external: ['vscode']
    })
  );
  yield* Effect.tryPromise(() => mkdir(new URL('workspace/.sfdx/typings/aura/', root), { recursive: true }));
  yield* Effect.tryPromise(() =>
    mkdir(new URL('workspace/force-app/main/default/aura/Demo/', root), { recursive: true })
  );
  yield* Effect.tryPromise(() =>
    copyFile(new URL('aura.d.ts', import.meta.url), new URL('workspace/.sfdx/typings/aura/aura.d.ts', root))
  );
  yield* write('workspace/force-app/main/default/aura/jsconfig.json', {
    compilerOptions: { checkJs: false },
    include: ['**/*.js', '../../../../.sfdx/typings/aura/**/*.d.ts']
  });
  yield* Effect.tryPromise(() =>
    writeFile(
      new URL('workspace/force-app/main/default/aura/Demo/DemoController.js', root),
      `({
  run: function(cmp, evt, tools) {
    $A.util.isEmpty('');
    const eventAlias = $A.get('e.c:ready');
    eventAlias.setParams({}).fire();
    cmp.get('c.save').setParams({});
    evt.getParam('name');
    tools.save(cmp);
    $A.localizationService.formatDate(new Date());
  }
});\n`
    )
  );
  yield* Effect.tryPromise(() =>
    writeFile(
      new URL('workspace/force-app/main/default/aura/Demo/DemoHelper.js', root),
      '({ save: function(component) { return component.getGlobalId(); } });\n'
    )
  );
  yield* Effect.tryPromise(() =>
    writeFile(
      new URL('workspace/force-app/main/default/aura/Demo/DemoRenderer.js', root),
      '({ render: function(view, helpers) { view.getGlobalId(); helpers.save(view); } });\n'
    )
  );
  yield* Effect.tryPromise(() => mkdir(new URL('workspace/unrelated/', root), { recursive: true }));
  yield* Effect.tryPromise(() => mkdir(new URL('workspace/.vscode/', root), { recursive: true }));
  yield* write('workspace/.vscode/settings.json', { 'typescript.tsserver.log': 'verbose' });
  yield* write('workspace/unrelated/jsconfig.json', { include: ['*.js'] });
  yield* Effect.tryPromise(() => writeFile(new URL('workspace/unrelated/plain.js', root), '$A.util.isEmpty(0);\n'));
  yield* Effect.log(`Built isolated fixture ${root.pathname}`);
});
await Effect.runPromise(program);
