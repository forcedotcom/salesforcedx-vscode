/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import rootPackage from '../../package.json';
import lightningPackage from '../../packages/salesforcedx-vscode-lightning/package.json';

it('loads the source Aura browser extension and builds its browser runtime in run:web', () => {
  const launcher = rootPackage.wireit['run:web'];
  const extensions = [...launcher.command.matchAll(/--extension(?:Development)?Path(?:=|\s+)(\S+)/g)].map(
    match => match[1]
  );
  expect(extensions).toContain('packages/salesforcedx-vscode-lightning');
  // Preserve the existing browser auth behavior; COI/JS semantics are a separate concern.
  expect(launcher.command.split(/\s+/)).toContain('--browserOption=--disable-web-security');
  expect(launcher.command.split(/\s+/)).not.toContain('--coi');
  expect(launcher.dependencies).toContain('./packages/salesforcedx-vscode-lightning:vscode:bundle');
  expect(lightningPackage.browser).toBe('./dist/web/index.js');
  expect(lightningPackage.wireit['vscode:bundle'].dependencies).toContain('../aura-typescript-plugin:bundle');
});
