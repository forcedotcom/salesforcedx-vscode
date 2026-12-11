/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { ChildRelationshipSchema, SObjectFieldSchema } from './sObjectSchema.js';

const NonEmptyTrimmedString = Schema.String.pipe(
  Schema.decodeTo(Schema.NonEmptyString, {
    decode: SchemaGetter.transform(value => value.trim()),
    encode: SchemaGetter.transform(value => value)
  })
);
const NonNegativeInt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));

const SoqlObjectMetadataSchema = Schema.Struct({
  name: NonEmptyTrimmedString,
  label: NonEmptyTrimmedString,
  queryable: Schema.Boolean
});

const SoqlBuilderMetadataSchema = Schema.Struct({
  byObjectName: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        childRelationships: Schema.Array(ChildRelationshipSchema),
        fields: SObjectFieldSchema.pipe(Schema.Array, Schema.optional)
      })
    )
  ),
  objects: Schema.Array(SoqlObjectMetadataSchema),
  fields: Schema.Array(SObjectFieldSchema),
  childRelationships: Schema.Array(ChildRelationshipSchema),
  selectedObjectName: Schema.optional(NonEmptyTrimmedString)
});

const SoqlOrderBySchema = Schema.Struct({
  field: NonEmptyTrimmedString,
  order: Schema.optional(Schema.Literals(['ASC', 'DESC'])),
  nulls: Schema.optional(Schema.Literals(['NULLS FIRST', 'NULLS LAST']))
});

const SoqlLiteralSchema = Schema.Struct({
  kind: Schema.optional(Schema.Literal('literal')),
  type: Schema.Literals(['BOOLEAN', 'CURRENCY', 'DATE', 'NULL', 'NUMBER', 'STRING']),
  value: Schema.String
});

export type SoqlLiteral = typeof SoqlLiteralSchema.Type;

const SoqlWhereConditionSchema = Schema.Struct({
  index: NonNegativeInt,
  condition: Schema.Struct({
    kind: Schema.optional(Schema.Literals(['fieldCompare', 'includes', 'inList'])),
    field: Schema.Struct({
      kind: Schema.optional(Schema.Literal('fieldRef')),
      fieldName: NonEmptyTrimmedString
    }),
    operator: Schema.Literals(['=', '!=', '<>', '<=', '>=', '<', '>', 'LIKE', 'IN', 'NOT IN', 'INCLUDES', 'EXCLUDES']),
    compareValue: Schema.optional(SoqlLiteralSchema),
    values: SoqlLiteralSchema.pipe(Schema.Array, Schema.optional)
  })
});

export type SoqlWhereCondition = typeof SoqlWhereConditionSchema.Type;

const SoqlWhereLeafSchema = Schema.Struct({
  kind: Schema.Literals(['fieldCompare', 'includes', 'inList']),
  field: Schema.Struct({
    kind: Schema.optional(Schema.Literal('fieldRef')),
    fieldName: NonEmptyTrimmedString
  }),
  operator: Schema.Literals(['=', '!=', '<>', '<=', '>=', '<', '>', 'LIKE', 'IN', 'NOT IN', 'INCLUDES', 'EXCLUDES']),
  compareValue: Schema.optional(SoqlLiteralSchema),
  values: Schema.optional(SoqlLiteralSchema.pipe(Schema.Array))
});

export type SoqlWhereLeaf = typeof SoqlWhereLeafSchema.Type;

export type SoqlWhereNode =
  | SoqlWhereLeaf
  | {
      readonly kind: 'andOr';
      readonly andOr: 'AND' | 'OR';
      readonly left: SoqlWhereNode;
      readonly right: SoqlWhereNode;
    }
  | { readonly kind: 'nested' | 'not'; readonly condition: SoqlWhereNode };

export type SoqlStructuredWhere = SoqlWhereNode | { readonly kind: 'unsupported'; readonly source: string };

const ScopeKinds = [
  'query',
  'fieldList',
  'selectItem',
  'from',
  'conjunctionGroup',
  'condition',
  'orderBy',
  'limit',
  'subquery',
  'passthrough'
] as const;

const SoqlScopeSegmentSchema = Schema.Union([
  Schema.Struct({ clause: Schema.Literals(['select', 'from', 'where', 'orderBy', 'limit']) }),
  Schema.Struct({ selectItem: NonNegativeInt }),
  Schema.Struct({ member: NonNegativeInt }),
  Schema.Struct({ subquery: Schema.Literal(true) })
]);

export type SoqlScopeSegment = typeof SoqlScopeSegmentSchema.Type;

const SoqlScopeAddressSchema = Schema.Array(SoqlScopeSegmentSchema);

export type SoqlScopeAddress = typeof SoqlScopeAddressSchema.Type;

const SoqlScopeSchema = Schema.Struct({
  address: SoqlScopeAddressSchema,
  conjunction: Schema.optional(Schema.Literals(['AND', 'OR'])),
  kind: Schema.Literals(ScopeKinds),
  negated: Schema.optional(Schema.Boolean),
  parenthesized: Schema.optional(Schema.Boolean),
  source: Schema.optional(Schema.String)
});

export type SoqlScope = typeof SoqlScopeSchema.Type;

const SoqlScopeSpanSchema = Schema.Struct({
  address: SoqlScopeAddressSchema,
  kind: Schema.Literals(ScopeKinds),
  range: Schema.Struct({ end: NonNegativeInt, start: NonNegativeInt })
});

const SoqlEditableScopeSchema = Schema.Struct({
  address: SoqlScopeAddressSchema,
  fields: Schema.Array(NonEmptyTrimmedString).pipe(Schema.optional),
  kind: Schema.Literals(ScopeKinds),
  parentSObject: Schema.optional(NonEmptyTrimmedString),
  sObject: Schema.optional(NonEmptyTrimmedString),
  queryAddress: SoqlScopeAddressSchema
});

export type SoqlEditableScope = typeof SoqlEditableScopeSchema.Type;

export const SoqlWhereNodeSchema: Schema.Schema<SoqlWhereNode> = Schema.suspend(() =>
  Schema.Union([
    SoqlWhereLeafSchema,
    Schema.Struct({
      kind: Schema.Literal('andOr'),
      andOr: Schema.Literals(['AND', 'OR']),
      left: SoqlWhereNodeSchema,
      right: SoqlWhereNodeSchema
    }),
    Schema.Struct({ kind: Schema.Literals(['nested', 'not']), condition: SoqlWhereNodeSchema })
  ])
);

const SoqlStructuredWhereSchema: Schema.Schema<SoqlStructuredWhere> = Schema.Union([
  SoqlWhereNodeSchema,
  Schema.Struct({ kind: Schema.Literal('unsupported'), source: NonEmptyTrimmedString })
]);

const SoqlParseErrorSchema = Schema.Struct({
  type: Schema.String,
  message: Schema.String,
  lineNumber: Schema.Number,
  charInLine: Schema.Number,
  grammarRule: Schema.optional(Schema.String)
});

const SoqlUnsupportedSyntaxSchema = Schema.Struct({
  unmodeledSyntax: Schema.String,
  reason: Schema.Struct({
    reasonCode: Schema.String,
    message: Schema.String
  })
});

export const SoqlLimitSchema = Schema.Union([
  Schema.TaggedStruct('Empty', {}),
  Schema.TaggedStruct('Valid', {
    value: NonNegativeInt
  }),
  Schema.TaggedStruct('Invalid', {
    input: Schema.String.check(Schema.isMinLength(1))
  })
]);

export type SoqlLimit = typeof SoqlLimitSchema.Type;

export type SoqlStructuredQuery = {
  readonly address: SoqlScopeAddress;
  readonly fields: readonly (
    | { readonly address: SoqlScopeAddress; readonly kind: 'field'; readonly name: string }
    | { readonly kind: 'subquery'; readonly query: SoqlStructuredQuery }
  )[];
  readonly from?: string;
  readonly parentFrom?: string;
  readonly limit?: number;
  readonly orderBy: readonly {
    readonly field: string;
    readonly order?: 'ASC' | 'DESC';
    readonly nulls?: 'NULLS FIRST' | 'NULLS LAST';
  }[];
  readonly where?: SoqlStructuredWhere;
};

export const SoqlStructuredQuerySchema: Schema.Schema<SoqlStructuredQuery> = Schema.suspend(() =>
  Schema.Struct({
    address: SoqlScopeAddressSchema,
    fields: Schema.Array(
      Schema.Union([
        Schema.Struct({ address: SoqlScopeAddressSchema, kind: Schema.Literal('field'), name: NonEmptyTrimmedString }),
        Schema.Struct({ kind: Schema.Literal('subquery'), query: SoqlStructuredQuerySchema })
      ])
    ),
    from: Schema.optional(NonEmptyTrimmedString),
    parentFrom: Schema.optional(NonEmptyTrimmedString),
    limit: Schema.optional(NonNegativeInt),
    orderBy: Schema.Array(SoqlOrderBySchema),
    where: Schema.optional(SoqlStructuredWhereSchema)
  })
);

const SoqlQueryWorkspaceSchema = Schema.Struct({
  canAddSubquery: Schema.Boolean,
  canRemoveSubquery: Schema.Boolean,
  canRemoveWhere: Schema.Boolean,
  hasChildSubqueries: Schema.Boolean,
  fields: Schema.Array(NonEmptyTrimmedString),
  limit: SoqlLimitSchema,
  parentSObject: Schema.optional(NonEmptyTrimmedString),
  queryAddress: SoqlScopeAddressSchema,
  sObject: Schema.optional(NonEmptyTrimmedString),
  where: Schema.Struct({
    root: Schema.optional(SoqlWhereNodeSchema),
    andOr: Schema.optional(Schema.Literals(['AND', 'OR'])),
    conditions: Schema.Array(SoqlWhereConditionSchema)
  })
});

const SoqlScopeNavigationSchema = Schema.Struct({
  editableScope: Schema.optional(SoqlEditableScopeSchema),
  queryWorkspace: Schema.optional(SoqlQueryWorkspaceSchema),
  focusedAddress: Schema.optional(SoqlScopeAddressSchema),
  scopes: Schema.Array(SoqlScopeSchema),
  text: Schema.optional(Schema.String),
  spans: Schema.Array(SoqlScopeSpanSchema).pipe(Schema.optional)
});

export type SoqlScopeNavigation = typeof SoqlScopeNavigationSchema.Type;

export const soqlLimitFromInput = (input: string): SoqlLimit => {
  if (input.length === 0) return { _tag: 'Empty' };
  if (!/^\d+$/u.test(input)) return { _tag: 'Invalid', input };

  const value = Number(input);
  return Number.isSafeInteger(value) ? { _tag: 'Valid', value } : { _tag: 'Invalid', input };
};

const SoqlBuilderQuerySchema = Schema.Struct({
  headerComments: Schema.optional(Schema.String),
  allRows: Schema.Boolean,
  fields: Schema.Array(NonEmptyTrimmedString),
  limit: SoqlLimitSchema,
  orderBy: Schema.Array(SoqlOrderBySchema),
  originalSoqlStatement: Schema.optional(Schema.String),
  parseErrors: Schema.Array(SoqlParseErrorSchema),
  scopeNavigation: SoqlScopeNavigationSchema,
  sObject: Schema.optional(Schema.String),
  structured: SoqlStructuredQuerySchema,
  unsupportedSyntax: Schema.Array(SoqlUnsupportedSyntaxSchema),
  where: Schema.Struct({
    root: Schema.optional(SoqlWhereNodeSchema),
    andOr: Schema.optional(Schema.Literals(['AND', 'OR'])),
    conditions: Schema.Array(SoqlWhereConditionSchema)
  })
});

const SoqlSubqueryValidationSchema = Schema.Struct({
  childSObject: NonEmptyTrimmedString,
  parentSObject: NonEmptyTrimmedString
});

export type SoqlBuilderQuery = typeof SoqlBuilderQuerySchema.Type;

export const SoqlBuilderStateSchema = Schema.Struct({
  metadata: SoqlBuilderMetadataSchema,
  errorMessage: Schema.optional(Schema.String),
  hasNoDefaultOrg: Schema.Boolean,
  isFieldsLoading: Schema.Boolean,
  isObjectsLoading: Schema.Boolean,
  isQueryPlanRunning: Schema.Boolean,
  isQueryRunning: Schema.Boolean,
  notificationsDismissed: Schema.Boolean,
  query: SoqlBuilderQuerySchema,
  subqueryValidation: Schema.optional(SoqlSubqueryValidationSchema)
});

export type SoqlBuilderState = typeof SoqlBuilderStateSchema.Type;

export const SoqlBuilderActionSchema = Schema.Union([
  Schema.TaggedStruct('ObjectSelected', {
    objectName: NonEmptyTrimmedString,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('FieldsSelected', {
    fieldNames: Schema.Array(NonEmptyTrimmedString),
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('AllFieldsSelected', { scopeAddress: Schema.optional(SoqlScopeAddressSchema) }),
  Schema.TaggedStruct('AllFieldsCleared', { scopeAddress: Schema.optional(SoqlScopeAddressSchema) }),
  Schema.TaggedStruct('SubqueryAdded', {
    childSObject: NonEmptyTrimmedString,
    parentSObject: NonEmptyTrimmedString,
    scopeAddress: SoqlScopeAddressSchema
  }),
  Schema.TaggedStruct('SubqueryRemoved', {
    scopeAddress: SoqlScopeAddressSchema
  }),
  Schema.TaggedStruct('WhereConditionUpserted', {
    condition: SoqlWhereConditionSchema,
    andOr: Schema.optional(Schema.Literals(['AND', 'OR'])),
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('WhereDraftDiagnostic', {
    index: NonNegativeInt,
    stage: Schema.Literals(['input-received', 'validation-incomplete', 'validation-invalid', 'validation-valid']),
    valueLength: NonNegativeInt
  }),
  Schema.TaggedStruct('WhereConditionRemoved', {
    index: NonNegativeInt,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('WhereRemoved', {
    scopeAddress: SoqlScopeAddressSchema
  }),
  Schema.TaggedStruct('WhereConjunctionChanged', {
    andOr: Schema.Literals(['AND', 'OR']),
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('WhereRootChanged', {
    root: Schema.optional(SoqlWhereNodeSchema),
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('ScopeFocused', {
    address: SoqlScopeAddressSchema
  }),
  Schema.TaggedStruct('ScopeFocusCleared', {}),
  Schema.TaggedStruct('OrderByUpserted', {
    orderBy: SoqlOrderBySchema,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema),
    scopeOrderBy: SoqlOrderBySchema.pipe(Schema.Array, Schema.optional)
  }),
  Schema.TaggedStruct('OrderByRemoved', {
    fieldName: NonEmptyTrimmedString,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema),
    scopeOrderBy: SoqlOrderBySchema.pipe(Schema.Array, Schema.optional)
  }),
  Schema.TaggedStruct('OrderByCleared', {
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('OrderByReplaced', {
    orderBy: SoqlOrderBySchema,
    previousFieldName: NonEmptyTrimmedString,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema),
    scopeOrderBy: SoqlOrderBySchema.pipe(Schema.Array, Schema.optional)
  }),
  Schema.TaggedStruct('OrderByMoved', {
    fieldName: NonEmptyTrimmedString,
    direction: Schema.Literals(['up', 'down'])
  }),
  Schema.TaggedStruct('LimitChanged', {
    limit: SoqlLimitSchema,
    scopeAddress: Schema.optional(SoqlScopeAddressSchema)
  }),
  Schema.TaggedStruct('AllRowsChanged', {
    allRows: Schema.Boolean
  }),
  Schema.TaggedStruct('NotificationsDismissed', {}),
  Schema.TaggedStruct('SetDefaultOrgRequested', {}),
  Schema.TaggedStruct('RunQueryRequested', { tooling: Schema.Boolean }),
  Schema.TaggedStruct('QueryPlanRequested', {})
]);

export type SoqlBuilderAction = typeof SoqlBuilderActionSchema.Type;

export const SOQL_BUILDER_ACTION_EVENT = 'soql-builder-action';

export class InvalidSoqlBuilderMetadataError extends Schema.TaggedError<InvalidSoqlBuilderMetadataError>()(
  'InvalidSoqlBuilderMetadataError',
  {
    details: Schema.String
  }
) {
  public override get message(): string {
    return this.details;
  }
}

export class SoqlBuilderMessageChannelError extends Schema.TaggedError<SoqlBuilderMessageChannelError>()(
  'SoqlBuilderMessageChannelError',
  {
    details: Schema.String
  }
) {
  public override get message(): string {
    return this.details;
  }
}

export class SoqlBuilderQueryError extends Schema.TaggedError<SoqlBuilderQueryError>()('SoqlBuilderQueryError', {
  details: Schema.String
}) {
  public override get message(): string {
    return this.details;
  }
}

/** The error channel shared by every `SoqlBuilderService` implementation: host-transport breakdowns, malformed SOQL, and invalid metadata. */
export type SoqlBuilderServiceError =
  | SoqlBuilderMessageChannelError
  | SoqlBuilderQueryError
  | InvalidSoqlBuilderMetadataError;

export const decodeSoqlBuilderMetadata = (input: unknown) =>
  Schema.is(SoqlBuilderMetadataSchema)(input)
    ? Effect.succeed({ byObjectName: {}, ...input })
    : Effect.fail(new InvalidSoqlBuilderMetadataError({ details: 'Invalid SOQL builder metadata' }));

export const createInitialSoqlBuilderQuery = (): SoqlBuilderQuery => ({
  allRows: false,
  fields: [],
  limit: { _tag: 'Empty' },
  orderBy: [],
  parseErrors: [],
  scopeNavigation: { scopes: [] },
  structured: { address: [], fields: [], orderBy: [] },
  unsupportedSyntax: [],
  where: { conditions: [] }
});

export const createInitialSoqlBuilderState = (): SoqlBuilderState => ({
  metadata: {
    byObjectName: {},
    childRelationships: [],
    fields: [],
    objects: []
  },
  hasNoDefaultOrg: false,
  isFieldsLoading: false,
  isObjectsLoading: false,
  isQueryPlanRunning: false,
  isQueryRunning: false,
  notificationsDismissed: false,
  subqueryValidation: undefined,
  query: createInitialSoqlBuilderQuery()
});
