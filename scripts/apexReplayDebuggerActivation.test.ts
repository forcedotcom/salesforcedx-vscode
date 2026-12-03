/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD-3-Clause license.
 */
/// <reference types="vitest/globals" />

import { readFileSync } from 'node:fs';

const activationEvents = (packagePath: string) =>
  (JSON.parse(readFileSync(packagePath, 'utf8')) as { activationEvents: readonly string[] }).activationEvents;

describe('Apex test extension activation', () => {
  it.each([
    ['Apex Replay Debugger', 'packages/salesforcedx-vscode-apex-replay-debugger/package.json'],
    ['Apex Testing', 'packages/salesforcedx-vscode-apex-testing/package.json']
  ])('%s activates when an Apex document opens, not merely when a DX project exists', (_, packagePath) => {
    const events = activationEvents(packagePath);
    expect(events).toContain('onLanguage:apex');
    expect(events).toContain('onLanguage:apex-anon');
    expect(events).not.toContain('workspaceContains:sfdx-project.json');
  });
});
