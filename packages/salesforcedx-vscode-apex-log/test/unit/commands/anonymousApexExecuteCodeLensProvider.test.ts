/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as vscode from 'vscode';
import { provideAnonymousApexExecuteLenses } from '../../../src/commands/anonymousApexExecuteCodeLensProvider';

const documentWith = (text: string): vscode.TextDocument => ({ getText: () => text }) as unknown as vscode.TextDocument;

describe('provideAnonymousApexExecuteLenses', () => {
  it('shows only Execute and Open Log on the first line when a target org is set', () => {
    const lenses = provideAnonymousApexExecuteLenses(documentWith("System.debug('hi');\n"), true);
    expect(lenses.map(lens => lens.command)).toEqual([
      {
        command: 'sf.anon.apex.execute.document.openLog',
        title: '$(run)\u00a0Execute and Open Log',
        tooltip: 'Execute and Open Log'
      }
    ]);
    expect(lenses.map(lens => lens.range.start.line)).toEqual([0]);
  });

  it('returns no lens when the script is empty or whitespace', () => {
    expect(provideAnonymousApexExecuteLenses(documentWith(''), true)).toEqual([]);
    expect(provideAnonymousApexExecuteLenses(documentWith('  \n\t'), true)).toEqual([]);
  });

  it('returns no lens when there is no target org', () => {
    expect(provideAnonymousApexExecuteLenses(documentWith("System.debug('hi');"), false)).toEqual([]);
  });
});
