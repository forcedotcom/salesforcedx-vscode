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

const serviceLayer = VscodeSoqlBuilderServiceLive.pipe(Layer.provideMerge(VscodeMessageServiceLive));

const main = document.querySelector('#main') ?? document.body.appendChild(document.createElement('main'));
const app = new SoqlBuilderElement();
app.labels = {
  allRows: messages.label_all_rows,
  add: messages.action_add,
  addOrderBy: messages.action_add_sort_field,
  addSubquery: messages.action_add_subquery,
  cancel: messages.action_cancel,
  changeObjectConfirmation: messages.label_change_object_confirmation,
  confirmChangeObject: messages.action_confirm_change_object,
  confirmRemoveSubquery: messages.action_confirm_remove_subquery,
  subqueryDepthLimit: messages.label_subquery_depth_limit,
  and: 'AND',
  canSetDefaultOrg: document.body.dataset.canSetDefaultOrg === 'true',
  clearAllFields: messages.action_clear_all_fields,
  editQueryAnyway: messages.action_edit_query_anyway,
  fields: messages.label_fields,
  field: messages.label_field,
  filter: messages.label_filter,
  from: messages.label_from,
  inputs: messages.label_soql_query_inputs,
  invalidLimit: messages.error_invalid_limit,
  limit: messages.label_limit,
  limitPlaceholder: messages.placeholder_limit,
  loading: messages.label_loading,
  moveDown: 'Move Down',
  moveUp: 'Move Up',
  noDefaultOrg:
    document.body.dataset.canSetDefaultOrg === 'true'
      ? messages.label_no_default_org
      : messages.label_no_default_org_without_org_extension,
  noResults: messages.label_no_results_found,
  nulls: messages.placeholder_nulls,
  nullsFirst: messages.label_nulls_first,
  nullsLast: messages.label_nulls_last,
  operator: messages.label_operator,
  orderBy: messages.label_order_by,
  or: 'OR',
  ascending: messages.label_ascending,
  descending: messages.label_descending,
  dateTimeValuePlaceholder: messages.placeholder_date_time_value,
  dateValuePlaceholder: messages.placeholder_date_value,
  direction: messages.placeholder_direction,
  query: messages.label_soql_query,
  queryPlan: messages.action_get_query_plan,
  queryPlanRunning: messages.label_getting_plan,
  runQuery: messages.action_run_query,
  runQueryRunning: messages.label_running,
  remove: messages.action_remove,
  removeSortField: 'Remove Sort Field',
  removeFilter: messages.action_remove_filter,
  removeSubquery: messages.action_remove_subquery,
  saveFilter: messages.action_save_filter,
  savedSortFields: 'Saved sort fields',
  removeSubqueryConfirmation: messages.label_remove_subquery_confirmation,
  selectAllFields: messages.action_select_all_fields,
  setDefaultOrg: messages.action_set_default_org,
  scopeNavigation: messages.label_scope_navigation,
  scopeNavigationHelp: messages.label_scope_navigation_help,
  syntaxErrorEditInfo: messages.label_syntax_error_edit_info,
  syntaxErrorTitle: messages.label_syntax_error_title,
  unsupportedQueryEditInfo: messages.label_unsupported_query_edit_info,
  unsupportedQueryRunInfo: messages.label_unsupported_query_run_info,
  unsupportedQueryTitle: messages.label_unsupported_query_title,
  useToolingApi: messages.label_use_tooling_api,
  value: messages.label_value
};
app.lifecycle = new SoqlBuilderApplication(app, serviceLayer);
main.append(app);
