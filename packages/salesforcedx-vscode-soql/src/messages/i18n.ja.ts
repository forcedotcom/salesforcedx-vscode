/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type MessageKey } from './i18n';

/**
 * Conventions:
 * _message: is for unformatted text that will be shown as-is to
 * the user.
 * _text: is for text that will appear in the UI, possibly with
 * decorations, e.g., $(x) uses the https://octicons.github.com/ and should not
 * be localized
 *
 * If omitted, we will assume _message.
 */
export const messages: Partial<Record<MessageKey, string>> = {
  data_query_selection_text: 'SFDX: 現在選択されているテキストで SOQL クエリを実行',
  data_query_document_text: 'SFDX: 現在のファイルで SOQL クエリを実行',
  soql_scratch_query_create_error: '%s に SOQL クエリを作成できませんでした。',
  soql_run_query_codelens: 'クエリを実行'
};
