/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { SoqlBuilderApplication } from '@salesforce/soql-builder-ui/application';
import { SoqlBuilderElement } from '@salesforce/soql-builder-ui/components/soqlBuilderElement';
import { registerSoqlBuilderElements } from '@salesforce/soql-builder-ui/register';
import * as Layer from 'effect/Layer';
import { messages } from '../modules/querybuilder/messages/i18n';
import { VscodeMessageServiceLive } from '../modules/querybuilder/services/message/vscodeMessageService';
import { VscodeSoqlBuilderServiceLive } from './vscodeSoqlBuilderService';

registerSoqlBuilderElements();

const serviceLayer = VscodeSoqlBuilderServiceLive.pipe(Layer.provide(VscodeMessageServiceLive));

const main = document.querySelector('#main') ?? document.body.appendChild(document.createElement('main'));
const app = new SoqlBuilderElement();
app.labels = {
  allRows: messages.label_all_rows,
  canSetDefaultOrg: document.body.dataset.canSetDefaultOrg === 'true',
  clearAllFields: messages.action_clear_all_fields,
  count: messages.label_count,
  editQueryAnyway: messages.action_edit_query_anyway,
  fields: messages.label_fields,
  from: messages.label_from,
  inputs: messages.label_soql_query_inputs,
  invalidLimit: messages.error_invalid_limit,
  limit: messages.label_limit,
  limitPlaceholder: messages.placeholder_limit,
  loading: messages.label_loading,
  noDefaultOrg:
    document.body.dataset.canSetDefaultOrg === 'true'
      ? messages.label_no_default_org
      : messages.label_no_default_org_without_org_extension,
  noResults: messages.label_no_results_found,
  query: messages.label_soql_query,
  queryPlan: messages.action_get_query_plan,
  queryPlanRunning: messages.label_getting_plan,
  runQuery: messages.action_run_query,
  runQueryRunning: messages.label_running,
  selectAllFields: messages.action_select_all_fields,
  setDefaultOrg: messages.action_set_default_org,
  syntaxErrorEditInfo: messages.label_syntax_error_edit_info,
  syntaxErrorTitle: messages.label_syntax_error_title,
  unsupportedQueryEditInfo: messages.label_unsupported_query_edit_info,
  unsupportedQueryRunInfo: messages.label_unsupported_query_run_info,
  unsupportedQueryTitle: messages.label_unsupported_query_title
};
app.lifecycle = new SoqlBuilderApplication(app, serviceLayer);
main.append(app);
