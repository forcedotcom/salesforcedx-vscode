/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { affectsAuraDiscovery, affectsAuraIndex } from '../../src/auraFileChanges';

const snapshot = {
  workspaceFolderUris: [URI.file('/project')],
  packageDirectoryUris: [URI.file('/project/pkg')],
  auraNamespaceRootUris: [URI.file('/project/pkg/main/aura')],
  auraBundleUris: [URI.file('/project/pkg/main/aura/Existing')]
};

describe('Aura file watcher relevance', () => {
  it.each([
    ['create', '/project/pkg/test.js', false, false],
    ['delete', '/project/pkg/main/aura/README.md', false, false],
    ['create', '/project/unconfigured/aura/B/B.cmp', false, false],
    ['change', '/project/pkg/main/aura/Existing/Existing.cmp', false, true],
    ['create', '/project/pkg/components/other/B/B.cmp', true, false],
    ['create', '/project/pkg/main/aura/Existing/ExistingController.js', true, false],
    ['delete', '/project/pkg/main/aura/Existing', true, true],
    ['delete', '/project/pkg/main/aura', true, true],
    ['delete', '/project/pkg/main', true, true],
    ['delete', '/project/pkg/main/a', false, false],
    ['change', '/project/jsconfig.json', true, false],
    ['change', '/project/pkg/jsconfig.json', true, false],
    ['change', '/project/pkg/sub/jsconfig.json', false, false],
    ['change', '/project/sfdx-project.json', true, false],
    ['create', '/project/workspace-user.xml', true, false]
  ] as const)('%s %s', (type, path, rediscover, forward) => {
    const event = { type, uri: URI.file(path) };
    expect(affectsAuraDiscovery(snapshot)(event)).toBe(rediscover);
    expect(affectsAuraIndex(snapshot)(event)).toBe(forward);
  });
});
