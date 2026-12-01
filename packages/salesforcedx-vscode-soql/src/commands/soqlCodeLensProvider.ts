/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  type CancellationToken,
  CodeLens,
  EventEmitter,
  type ExtensionContext,
  languages,
  Range,
  type TextDocument
} from 'vscode';
import { nls } from '../messages';
import { isDefaultOrgSet, onDefaultOrgChange } from '../services/org';

const SOQL_DOCUMENT_SELECTOR = { language: 'soql' };
// add a little margin to the play icon
const RUN_ICON_PREFIX = '$(run)\u00A0';

const provideCodeLenses = async (document: TextDocument, _token: CancellationToken): Promise<CodeLens[]> => {
  if (document.getText().trim().length === 0 || !(await isDefaultOrgSet())) {
    return [];
  }
  const range = new Range(0, 0, 0, 0);
  return [
    new CodeLens(range, {
      command: 'sf.data.query.document',
      title: `${RUN_ICON_PREFIX}${nls.localize('soql_run_query_codelens')}`,
      tooltip: nls.localize('soql_run_query_codelens')
    }),
    new CodeLens(range, {
      command: 'sf.data.query.explain.document',
      title: `${RUN_ICON_PREFIX}${nls.localize('soql_query_plan_codelens')}`,
      tooltip: nls.localize('soql_query_plan_codelens')
    })
  ];
};

export const registerSoqlCodeLensProvider = (context: ExtensionContext): void => {
  const changeEmitter = new EventEmitter<void>();

  context.subscriptions.push(
    languages.registerCodeLensProvider(SOQL_DOCUMENT_SELECTOR, {
      onDidChangeCodeLenses: changeEmitter.event,
      provideCodeLenses
    }),
    onDefaultOrgChange(() => changeEmitter.fire()),
    changeEmitter
  );
};
