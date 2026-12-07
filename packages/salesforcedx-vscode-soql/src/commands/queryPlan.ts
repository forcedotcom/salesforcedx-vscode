/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type Column, createTable, getServicesApi, type Row } from '@salesforce/effect-ext-utils';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as HashSet from 'effect/HashSet';
import * as Schema from 'effect/Schema';
import { SFDX_CORE_SECTION } from '../constants';
import { nls } from '../messages';
import { formatErrorMessage, getDocumentQueryInputsForPlan, getQueryInputsForPlan } from './queryUtils';

const QueryPlanNote = Schema.Struct({
  description: Schema.String,
  fields: Schema.Array(Schema.String),
  tableEnumOrId: Schema.String
});

const QueryPlanEntry = Schema.Struct({
  cardinality: Schema.Number,
  fields: Schema.Array(Schema.String),
  leadingOperationType: Schema.String,
  notes: Schema.Array(QueryPlanNote),
  relativeCost: Schema.Number,
  sobjectCardinality: Schema.Number,
  sobjectType: Schema.String
});

export const QueryPlanResponse = Schema.Struct({
  plans: Schema.Array(QueryPlanEntry)
});

export const formatQueryPlanResults = (response: Schema.Schema.Type<typeof QueryPlanResponse>): string => {
  const { plans } = response;

  if (!plans?.length) {
    return nls.localize('query_plan_no_plans');
  }

  const columns: Column[] = [
    { key: 'cardinality', label: nls.localize('query_plan_col_cardinality') },
    { key: 'fields', label: nls.localize('query_plan_col_fields') },
    { key: 'leadingOperationType', label: nls.localize('query_plan_col_leading_op_type') },
    { key: 'relativeCost', label: nls.localize('query_plan_col_relative_cost') },
    { key: 'sobjectCardinality', label: nls.localize('query_plan_col_sobject_cardinality') },
    { key: 'sobjectType', label: nls.localize('query_plan_col_sobject_type') }
  ];

  const rows: Row[] = plans.map(plan => ({
    cardinality: String(plan.cardinality),
    fields: plan.fields.join(', '),
    leadingOperationType: plan.leadingOperationType,
    relativeCost: String(plan.relativeCost),
    sobjectCardinality: String(plan.sobjectCardinality),
    sobjectType: plan.sobjectType
  }));

  const table = createTable(rows, columns, nls.localize('query_plan_table_title'));

  const allNotes = HashSet.fromIterable(plans.flatMap(plan => plan.notes ?? []));
  if (HashSet.size(allNotes) === 0) {
    return table;
  }

  const notesLines = [...allNotes].map(
    note =>
      `${nls.localize('query_plan_notes_description')}: ${note.description}\n${nls.localize('query_plan_notes_table')}: ${note.tableEnumOrId}\n${nls.localize('query_plan_notes_fields')}: ${note.fields.join(', ')}`
  );
  return `${table}\n${nls.localize('query_plan_notes_header')}:\n${notesLines.join('\n\n')}`;
};

export const executeQueryPlan = Effect.fn('executeQueryPlan')(function* (query: string, useToolingApi = false) {
  const servicesApi = yield* getServicesApi;
  const channelService = yield* servicesApi.v2.services.ChannelService;

  if (
    yield* (yield* servicesApi.v2.services.SettingsService).getValueOrElse(SFDX_CORE_SECTION, 'clearOutputTab', false)
  ) {
    yield* channelService.clearChannel;
  }

  yield* Effect.gen(function* () {
    const connection = yield* servicesApi.v2.services.ConnectionService.use(service => service.getConnection());
    yield* channelService.appendToChannel(
      nls.localize('query_plan_running', nls.localize(useToolingApi ? 'tooling_API' : 'REST_API'))
    );

    const encodedQuery = encodeURIComponent(query);
    const path = `${useToolingApi ? '/tooling' : ''}/query?explain=${encodedQuery}`;

    const result = yield* Effect.promise(() => connection.request(path)).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(QueryPlanResponse))
    );
    yield* channelService.appendToChannel(`\n${formatQueryPlanResults(result)}\n`);
    yield* channelService.appendToChannel(nls.localize('query_plan_complete'));
  }).pipe(
    Effect.catchCause(cause => cause.pipe(Cause.squash, formatErrorMessage, channelService.appendToChannel)),
    Effect.ensuring(channelService.showChannel)
  );
});

export const queryPlan = Effect.fn('sf.data.query.explain')(function* () {
  const servicesApi = yield* getServicesApi;
  // precondition: fails with FailedToResolveSfProjectError when there's no project
  yield* servicesApi.v2.services.ProjectService.use(service => service.getSfProject());
  yield* getQueryInputsForPlan().pipe(Effect.flatMap(executeQueryPlan));
});

export const queryPlanDocument = Effect.fn('sf.data.query.explain.document')(function* () {
  const servicesApi = yield* getServicesApi;
  // precondition: fails with FailedToResolveSfProjectError when there's no project
  yield* servicesApi.v2.services.ProjectService.use(service => service.getSfProject());
  yield* getDocumentQueryInputsForPlan().pipe(Effect.flatMap(executeQueryPlan));
});
