/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { createRequire } from 'node:module';
import manifest from '../../package.json';

describe('source-extension TypeScript plugin resolution', () => {
  it('resolves the contributed package through the source extension normal dependencies', () => {
    const sourceRequire = createRequire(require.resolve('../../package.json'));
    const pluginName = manifest.contributes.typescriptServerPlugins[0].name;
    expect(Object.entries(manifest.dependencies)).toContainEqual([pluginName, 'workspace:*']);
    expect(sourceRequire.resolve(pluginName).replaceAll('\\', '/')).toMatch(
      /\/packages\/aura-typescript-plugin\/dist\/index\.cjs$/
    );
    expect(sourceRequire(pluginName)).toBeTypeOf('function');
  });
});
