/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  SoqlBuilderQuery,
  SoqlLiteral,
  SoqlStructuredQuery,
  SoqlStructuredWhere,
  SoqlScope,
  SoqlWhereCondition,
  SoqlWhereNode
} from '@salesforce/soql-builder-ui/domain';
import {
  AndOr,
  AndOrConditionImpl,
  ConditionOperator,
  deserialize,
  FieldCompareConditionImpl,
  FieldRefImpl,
  FieldSelectionImpl,
  FromImpl,
  HeaderCommentsImpl,
  IncludesConditionImpl,
  InListConditionImpl,
  InSubqueryConditionImpl,
  LimitImpl,
  LiteralImpl,
  ModelSerializer,
  NullsOrder,
  NestedConditionImpl,
  NotConditionImpl,
  Order,
  OrderByExpressionImpl,
  OrderByImpl,
  QueryImpl,
  SelectExprsImpl,
  SubquerySelectionImpl,
  SoqlScopes,
  serializeScopeFormattedQuery,
  SoqlModelUtils,
  WhereImpl,
  type Condition,
  type Query,
  type Scope,
  type ScopeAddress
} from '@salesforce/soql-model';
import * as Match from 'effect/Match';
import * as Predicate from 'effect/Predicate';

const literalFromModel = (literal: unknown): SoqlLiteral | undefined =>
  literal instanceof LiteralImpl
    ? { kind: 'literal', type: literal.type, value: literal.value }
    : undefined;

const conditionFromModel = (condition: Condition, index: number): SoqlWhereCondition | undefined => {
  if (condition instanceof FieldCompareConditionImpl) {
    if (!(condition.field instanceof FieldRefImpl)) return undefined;
    const compareValue = literalFromModel(condition.compareValue);
    return compareValue
      ? {
          condition: {
            compareValue,
            field: { fieldName: condition.field.fieldName, kind: 'fieldRef' },
            kind: 'fieldCompare',
            operator: condition.operator
          },
          index
        }
      : undefined;
  }

  if (condition instanceof InListConditionImpl || condition instanceof IncludesConditionImpl) {
    if (!(condition.field instanceof FieldRefImpl)) return undefined;
    const values = condition.values.map(literalFromModel);
    if (values.includes(undefined)) return undefined;
    return {
      condition: {
        field: { fieldName: condition.field.fieldName, kind: 'fieldRef' },
        kind: condition.kind,
        operator: condition.operator,
        values: values.filter(Predicate.isNotUndefined)
      },
      index
    };
  }

  return undefined;
};

const whereNodeFromModel = (condition: Condition): SoqlWhereNode | undefined => {
  if (condition instanceof AndOrConditionImpl) {
    const left = whereNodeFromModel(condition.leftCondition);
    const right = whereNodeFromModel(condition.rightCondition);
    return left && right ? { kind: 'andOr', andOr: condition.andOr, left, right } : undefined;
  }
  if (condition instanceof NestedConditionImpl || condition instanceof NotConditionImpl) {
    const nested = whereNodeFromModel(condition.condition);
    return nested ? { kind: condition.kind, condition: nested } : undefined;
  }
  const leaf = conditionFromModel(condition, 0)?.condition;
  if (!leaf) return undefined;
  if (leaf.compareValue) return { ...leaf, kind: 'fieldCompare' };
  if (leaf.values) return { ...leaf, kind: leaf.operator === 'INCLUDES' || leaf.operator === 'EXCLUDES' ? 'includes' : 'inList' };
  return undefined;
};

const structuredWhereFromModel = (condition: Condition): SoqlStructuredWhere =>
  whereNodeFromModel(condition) ?? { kind: 'unsupported', source: condition.toSoqlSyntax() };

const conditionOperators: Readonly<Record<SoqlWhereCondition['condition']['operator'], ConditionOperator>> = {
  '=': ConditionOperator.Equals,
  '!=': ConditionOperator.NotEquals,
  '<>': ConditionOperator.AlternateNotEquals,
  '<=': ConditionOperator.LessThanOrEqual,
  '>=': ConditionOperator.GreaterThanOrEqual,
  '<': ConditionOperator.LessThan,
  '>': ConditionOperator.GreaterThan,
  LIKE: ConditionOperator.Like,
  IN: ConditionOperator.In,
  'NOT IN': ConditionOperator.NotIn,
  INCLUDES: ConditionOperator.Includes,
  EXCLUDES: ConditionOperator.Excludes
};

const limitToModel = Match.type<SoqlBuilderQuery['limit']>().pipe(
  Match.tagsExhaustive({
    Empty: () => undefined,
    Invalid: () => undefined,
    Valid: ({ value }) => new LimitImpl(value)
  })
);

const limitToTelemetry = Match.type<SoqlBuilderQuery['limit']>().pipe(
  Match.tagsExhaustive({
    Empty: () => undefined,
    Invalid: () => undefined,
    Valid: ({ value }) => value
  })
);

const scopeFromModel = (scope: Scope): SoqlScope => ({
  address: scope.address.map(segment => ({ ...segment })),
  ...(scope.conjunction ? { conjunction: scope.conjunction } : {}),
  kind: scope.kind,
  ...(scope.negated ? { negated: true } : {}),
  ...(scope.parenthesized ? { parenthesized: true } : {}),
  ...(scope.source ? { source: scope.source } : {})
});

const fieldsFromSelect = (select: Query['select']): readonly string[] | undefined =>
  select instanceof SelectExprsImpl
    ? select.selectExpressions.flatMap(expression =>
        expression instanceof FieldSelectionImpl && expression.field instanceof FieldRefImpl
          ? [expression.field.fieldName]
          : []
      )
    : undefined;

const containsInSubquery = (condition: Condition | undefined): boolean => {
  if (!condition) return false;
  if (condition instanceof InSubqueryConditionImpl) return true;
  if (condition instanceof AndOrConditionImpl) return containsInSubquery(condition.leftCondition) || containsInSubquery(condition.rightCondition);
  return (condition instanceof NestedConditionImpl || condition instanceof NotConditionImpl) && containsInSubquery(condition.condition);
};

const structuredQueryFromModel = (
  query: Query,
  address: ScopeAddress = [],
  parentFrom?: string
): SoqlStructuredQuery => ({
  address: address.map(segment => ({ ...segment })),
  fields:
    query.select instanceof SelectExprsImpl
      ? query.select.selectExpressions.flatMap<SoqlStructuredQuery['fields'][number]>((expression, index) => {
          if (expression instanceof FieldSelectionImpl && expression.field instanceof FieldRefImpl)
            return [
              {
                address: [...address, { clause: 'select' }, { selectItem: index }],
                kind: 'field' as const,
                name: expression.field.fieldName
              }
            ];
          if (expression instanceof SubquerySelectionImpl)
            return [
              {
                kind: 'subquery' as const,
                query: structuredQueryFromModel(
                  expression.query,
                  [...address, { clause: 'select' }, { selectItem: index }, { subquery: true }],
                  query.from?.sobjectName
                )
              }
            ];
          return [];
        })
      : [],
  ...(query.from ? { from: query.from.sobjectName } : {}),
  ...(parentFrom ? { parentFrom } : {}),
  ...(query.limit ? { limit: query.limit.limit } : {}),
  orderBy: (query.orderBy?.orderByExpressions ?? []).flatMap(expression =>
    expression.field instanceof FieldRefImpl
      ? [
          {
            field: expression.field.fieldName,
            ...(expression.order ? { order: expression.order } : {}),
            ...(expression.nullsOrder ? { nulls: expression.nullsOrder } : {})
          }
        ]
      : []
  ),
  ...(query.where?.condition ? { where: structuredWhereFromModel(query.where.condition) } : {})
});

const orderByToModel = (orderBy: readonly SoqlBuilderQuery['orderBy'][number][]) =>
  orderBy.map(
    item =>
      new OrderByExpressionImpl(
        new FieldRefImpl(item.field),
        item.order === 'ASC' ? Order.Ascending : item.order === 'DESC' ? Order.Descending : undefined,
        item.nulls === 'NULLS FIRST' ? NullsOrder.First : item.nulls === 'NULLS LAST' ? NullsOrder.Last : undefined
      )
  );

const cloneWith = <A extends object>(value: A, properties: Partial<A>): A =>
  Object.assign(Object.create(Object.getPrototypeOf(value)), value, properties);

/** Changes ALL ROWS on a parsed statement without rebuilding its nested clauses. */
export const replaceAllRows = (statement: string, allRows: boolean): SoqlBuilderQuery => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  return parseSoqlBuilderQuery(new ModelSerializer(cloneWith(model, { allRows })).serialize());
};

export const replaceScopedOrderBy = (
  statement: string,
  queryAddress: ScopeAddress,
  orderBy: readonly SoqlBuilderQuery['orderBy'][number][]
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const resolution = SoqlScopes.resolve(model, queryAddress);
  if (!resolution || resolution.target !== resolution.query) return undefined;
  const replacements = new Map(orderBy.map(item => [item.field, item]));
  const expressions = (resolution.query.orderBy?.orderByExpressions ?? []).flatMap(expression => {
    if (!(expression.field instanceof FieldRefImpl)) return [expression];
    const replacement = replacements.get(expression.field.fieldName);
    replacements.delete(expression.field.fieldName);
    return replacement ? orderByToModel([replacement]) : [];
  });
  expressions.push(...orderByToModel([...replacements.values()]));
  const updated = SoqlScopes.replaceQuery(
    model,
    queryAddress,
    cloneWith(resolution.query, { orderBy: expressions.length > 0 ? new OrderByImpl(expressions) : undefined })
  );
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

const editableScopeFromModel = (model: Query, focusedAddress: ScopeAddress | undefined) => {
  if (!focusedAddress) return undefined;
  const container = SoqlScopes.editableContainer(model, focusedAddress);
  if (!container) return undefined;
  const resolution = SoqlScopes.resolve(model, container.address);
  if (!resolution) return undefined;
  const queryScope = SoqlScopes.collectScopes(model).find(
    scope => scope.kind === 'query' && SoqlScopes.resolve(model, scope.address)?.target === resolution.query
  );
  if (!queryScope) return undefined;
  const parent = queryScope.address.length >= 3 ? SoqlScopes.resolve(model, queryScope.address.slice(0, -3))?.query.from?.sobjectName : undefined;
  return {
    address: container.address.map(segment => ({ ...segment })),
    ...(container.kind === 'fieldList' ? { fields: fieldsFromSelect(resolution.query.select) } : {}),
    kind: container.kind,
    ...(parent ? { parentSObject: parent } : {}),
    queryAddress: queryScope.address.map(segment => ({ ...segment })),
    ...(container.kind === 'from' && resolution.query.from ? { sObject: resolution.query.from.sobjectName } : {})
  };
};

const whereFromCondition = (condition: Condition | undefined): SoqlBuilderQuery['where'] => {
  const root =
    condition && !SoqlModelUtils.containsUnmodeledSyntax(condition)
      ? SoqlModelUtils.isSimpleGroup(condition)
        ? undefined
        : whereNodeFromModel(condition)
      : undefined;
  const group = condition ? SoqlModelUtils.tryToSimpleGroup(condition) : undefined;
  return {
    ...(root ? { root } : {}),
    ...(group?.andOr ? { andOr: group.andOr } : {}),
    conditions: (group?.conditions ?? []).flatMap((groupCondition, index) => {
      const mapped = conditionFromModel(groupCondition, index);
      return mapped ? [mapped] : [];
    })
  };
};

const whereFromQuery = (query: Query): SoqlBuilderQuery['where'] => whereFromCondition(query.where?.condition);

const queryWorkspaceFromModel = (model: Query, focusedAddress: ScopeAddress | undefined) => {
  if (!focusedAddress) return undefined;
  const resolution = SoqlScopes.resolve(model, focusedAddress);
  if (!resolution) return undefined;
  const { query } = resolution;
  const queryScope = SoqlScopes.collectScopes(model).find(
    scope => scope.kind === 'query' && SoqlScopes.resolve(model, scope.address)?.target === query
  );
  if (!queryScope) return undefined;
  const parent = queryScope.address.length >= 3 ? SoqlScopes.resolve(model, queryScope.address.slice(0, -3))?.query.from?.sobjectName : undefined;
  const selectedCondition =
    resolution.scope.kind === 'condition' || resolution.scope.kind === 'conjunctionGroup'
      ? SoqlScopes.conditionAtAddress(model, focusedAddress)
      : undefined;
  return {
    canAddSubquery: SoqlScopes.canAppendSubquery(model, queryScope.address),
    canRemoveSubquery: SoqlScopes.canRemoveSubquery(model, queryScope.address),
    canRemoveWhere: SoqlScopes.canRemoveWhere(model, queryScope.address),
    hasChildSubqueries: SoqlScopes.hasChildSubqueries(model, queryScope.address),
    fields: fieldsFromSelect(query.select) ?? [],
    limit: query.limit ? { _tag: 'Valid' as const, value: query.limit.limit } : { _tag: 'Empty' as const },
    ...(parent ? { parentSObject: parent } : {}),
    queryAddress: queryScope.address.map(segment => ({ ...segment })),
    ...(query.from ? { sObject: query.from.sobjectName } : {}),
    where: selectedCondition ? whereFromCondition(selectedCondition) : whereFromQuery(query)
  };
};

export const parseSoqlBuilderQuery = (statement: string, focusedAddress?: ScopeAddress): SoqlBuilderQuery => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const scopeFormatted = serializeScopeFormattedQuery(model);
  const fields =
    model.select instanceof SelectExprsImpl
      ? model.select.selectExpressions.flatMap(expression =>
          expression instanceof FieldSelectionImpl && expression.field instanceof FieldRefImpl
            ? [expression.field.fieldName]
            : []
        )
      : [];
  const where = whereFromQuery(model);
  const unsupportedSyntax = [
    ...SoqlModelUtils.getUnmodeledSyntax(model).map(unsupported => ({
      reason: {
        message: unsupported.reason.message,
        reasonCode: unsupported.reason.reasonCode
      },
      unmodeledSyntax: unsupported.unmodeledSyntax
    })),
    ...(model.select?.kind === 'selectCount'
      ? [
          {
            reason: { message: 'Function expression', reasonCode: 'unmodeled:function-reference' },
            unmodeledSyntax: 'COUNT()'
          }
        ]
       : []),
    ...(containsInSubquery(model.where?.condition)
      ? [
          {
            reason: { message: 'Semi-join subquery', reasonCode: 'unmodeled:in-semi-join' },
            unmodeledSyntax: 'IN (SELECT ...)'
          }
        ]
      : [])
  ];

  return {
    ...(model.headerComments ? { headerComments: model.headerComments.text } : {}),
    allRows: model.allRows ?? false,
    fields,
    limit: model.limit ? { _tag: 'Valid', value: model.limit.limit } : { _tag: 'Empty' },
    orderBy: (model.orderBy?.orderByExpressions ?? []).flatMap(expression =>
      expression.field instanceof FieldRefImpl && !SoqlModelUtils.containsUnmodeledSyntax(expression)
        ? [
            {
              field: expression.field.fieldName,
              ...(expression.order ? { order: expression.order } : {}),
              ...(expression.nullsOrder ? { nulls: expression.nullsOrder } : {})
            }
          ]
        : []
    ),
    structured: structuredQueryFromModel(model),
    originalSoqlStatement: statement,
    parseErrors: (model.errors ?? []).filter(error => !error.isSecondaryRecovery).map(error => ({ ...error })),
    scopeNavigation: {
      ...(focusedAddress ? { focusedAddress: focusedAddress.map(segment => ({ ...segment })) } : {}),
      ...(editableScopeFromModel(model, focusedAddress) ? { editableScope: editableScopeFromModel(model, focusedAddress) } : {}),
      ...(queryWorkspaceFromModel(model, focusedAddress) ? { queryWorkspace: queryWorkspaceFromModel(model, focusedAddress) } : {}),
      scopes: SoqlScopes.collectScopes(model).map(scopeFromModel),
      spans: scopeFormatted.spans.flatMap(span => {
        const scope = SoqlScopes.scopeAt(model, span.address);
        return scope ? [{ address: span.address.map(segment => ({ ...segment })), kind: scope.kind, range: span.range }] : [];
      }),
      text: scopeFormatted.text
    },
    ...(model.from?.sobjectName ? { sObject: model.from.sobjectName } : {}),
    unsupportedSyntax,
    where
  };
};

/** Replaces the focused query scope's selectable fields while preserving the surrounding query tree. */
export const replaceScopedFields = (
  statement: string,
  queryAddress: ScopeAddress,
  fieldNames: readonly string[]
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.replaceFieldSelections(
    model,
    queryAddress,
    fieldNames.map(field => new FieldSelectionImpl(new FieldRefImpl(field)))
  );
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

export const appendScopedSubquery = (
  statement: string,
  queryAddress: ScopeAddress,
  relationshipName: string
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.appendSubquery(model, queryAddress, relationshipName);
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

export const removeScopedSubquery = (statement: string, queryAddress: ScopeAddress): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.removeSubquery(model, queryAddress);
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress.slice(0, -3)) : undefined;
};

/** Resets the focused query scope for a replacement FROM object while preserving its containing query tree. */
export const replaceScopedFrom = (
  statement: string,
  queryAddress: ScopeAddress,
  sObject: string
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.replaceFrom(model, queryAddress, new FromImpl(sObject));
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

export const replaceScopedLimit = (statement: string, queryAddress: ScopeAddress, limit: SoqlBuilderQuery['limit']) => {
  if (Predicate.isTagged('Invalid')(limit)) return undefined;
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.replaceLimit(model, queryAddress, limitToModel(limit));
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

export const replaceScopedWhere = (statement: string, queryAddress: ScopeAddress, root: SoqlWhereNode | undefined) => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.replaceWhere(model, queryAddress, whereFromRoot(root));
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

/** Replaces the filter selected by a condition or conjunction-group scope without changing WHERE siblings. */
export const replaceScopedWhereCondition = (
  statement: string,
  conditionAddress: ScopeAddress,
  root: SoqlWhereNode
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const condition = conditionFromWhereNode(root);
  const updated = condition ? SoqlScopes.replaceCondition(model, conditionAddress, condition) : undefined;
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), conditionAddress) : undefined;
};

export const removeScopedWhere = (statement: string, queryAddress: ScopeAddress): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const updated = SoqlScopes.removeWhere(model, queryAddress);
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

const conditionToModel = (whereCondition: SoqlWhereCondition): Condition | undefined => {
  const field = new FieldRefImpl(whereCondition.condition.field.fieldName);
  if (whereCondition.condition.compareValue) {
    const value = whereCondition.condition.compareValue;
    return new FieldCompareConditionImpl(
      field,
      conditionOperators[whereCondition.condition.operator],
      new LiteralImpl(value.type, value.value)
    );
  }
  if (whereCondition.condition.values) {
    const values = whereCondition.condition.values.map(value => new LiteralImpl(value.type, value.value));
    return whereCondition.condition.kind === 'includes'
      ? new IncludesConditionImpl(field, conditionOperators[whereCondition.condition.operator], values)
      : new InListConditionImpl(field, conditionOperators[whereCondition.condition.operator], values);
  }
  return undefined;
};

const conditionFromWhereNode = (node: SoqlWhereNode): Condition | undefined => {
  if (node.kind === 'andOr') {
    const left = conditionFromWhereNode(node.left);
    const right = conditionFromWhereNode(node.right);
    return left && right ? new AndOrConditionImpl(left, node.andOr === 'AND' ? AndOr.And : AndOr.Or, right) : undefined;
  }
  if (node.kind === 'nested') {
    const condition = conditionFromWhereNode(node.condition);
    return condition ? new NestedConditionImpl(condition) : undefined;
  }
  if (node.kind === 'not') {
    const condition = conditionFromWhereNode(node.condition);
    return condition ? new NotConditionImpl(condition) : undefined;
  }
  if (node.kind !== 'fieldCompare' && node.kind !== 'includes' && node.kind !== 'inList') return undefined;
  const field = new FieldRefImpl(node.field.fieldName);
  if (node.kind === 'fieldCompare' && node.compareValue) {
    return new FieldCompareConditionImpl(
      field,
      conditionOperators[node.operator],
      new LiteralImpl(node.compareValue.type, node.compareValue.value)
    );
  }
  if ((node.kind === 'includes' || node.kind === 'inList') && node.values) {
    const values = node.values.map(value => new LiteralImpl(value.type, value.value));
    return node.kind === 'includes'
      ? new IncludesConditionImpl(field, conditionOperators[node.operator], values)
      : new InListConditionImpl(field, conditionOperators[node.operator], values);
  }
  return undefined;
};

const whereFromRoot = (root: SoqlWhereNode | undefined): WhereImpl | undefined => {
  if (Predicate.isUndefined(root)) return undefined;
  const condition = conditionFromWhereNode(root);
  return condition ? new WhereImpl(condition) : undefined;
};

export const upsertScopedWhereCondition = (
  statement: string,
  queryAddress: ScopeAddress,
  whereCondition: SoqlWhereCondition,
  andOr: 'AND' | 'OR' | undefined
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const resolution = SoqlScopes.resolve(model, queryAddress);
  const condition = conditionToModel(whereCondition);
  if (!resolution || resolution.target !== resolution.query || !condition) return undefined;
  const current = resolution.query.where?.condition
    ? SoqlModelUtils.tryToSimpleGroup(resolution.query.where.condition)
    : undefined;
  if (resolution.query.where?.condition && !current) return undefined;
  const conditions = current
    ? current.conditions.map((existing, index) => (index === whereCondition.index ? condition : existing))
    : [condition];
  const conjunction = andOr ?? current?.andOr;
  const where = new WhereImpl(
    SoqlModelUtils.arrayToSimpleGroup(
      conditions,
      conjunction === 'AND' ? AndOr.And : conjunction === 'OR' ? AndOr.Or : undefined
    )
  );
  const updated = SoqlScopes.replaceWhere(model, queryAddress, where);
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

export const removeScopedWhereCondition = (
  statement: string,
  queryAddress: ScopeAddress,
  index: number
): SoqlBuilderQuery | undefined => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const resolution = SoqlScopes.resolve(model, queryAddress);
  const current = resolution?.query.where?.condition ? SoqlModelUtils.tryToSimpleGroup(resolution.query.where.condition) : undefined;
  if (!resolution || resolution.target !== resolution.query || !current) return undefined;
  const conditions = current.conditions.filter((_, conditionIndex) => conditionIndex !== index);
  const where =
    conditions.length === 0
      ? undefined
      : new WhereImpl(
          SoqlModelUtils.arrayToSimpleGroup(
            conditions,
            current.andOr === AndOr.And ? AndOr.And : current.andOr === AndOr.Or ? AndOr.Or : undefined
          )
        );
  const updated = SoqlScopes.replaceWhere(model, queryAddress, where);
  return updated ? parseSoqlBuilderQuery(new ModelSerializer(updated).serialize(), queryAddress) : undefined;
};

const buildQueryModel = (query: SoqlBuilderQuery): Query => {
  const select = new SelectExprsImpl(query.fields.map(field => new FieldSelectionImpl(new FieldRefImpl(field))));
  const conditions = query.where.conditions.flatMap(condition => {
    const mapped = conditionToModel(condition);
    return mapped ? [mapped] : [];
  });
  const where =
    query.where.root
      ? whereFromRoot(query.where.root)
      : conditions.length > 0
      ? new WhereImpl(
          SoqlModelUtils.arrayToSimpleGroup(
            conditions,
            query.where.andOr === 'AND' ? AndOr.And : query.where.andOr === 'OR' ? AndOr.Or : undefined
          )
        )
      : undefined;
  const orderByExpressions = query.orderBy.map(
    item =>
      new OrderByExpressionImpl(
        new FieldRefImpl(item.field),
        item.order === 'ASC' ? Order.Ascending : item.order === 'DESC' ? Order.Descending : undefined,
        item.nulls === 'NULLS FIRST'
          ? NullsOrder.First
          : item.nulls === 'NULLS LAST'
            ? NullsOrder.Last
            : undefined
      )
  );
  const model = new QueryImpl(
    select,
    new FromImpl(query.sObject ?? ''),
    where,
    undefined,
    undefined,
    orderByExpressions.length > 0 ? new OrderByImpl(orderByExpressions) : undefined,
    limitToModel(query.limit)
  );
  if (query.headerComments) model.headerComments = new HeaderCommentsImpl(query.headerComments);
  model.allRows = query.allRows;
  return model;
};

export const serializeSoqlBuilderQuery = (query: SoqlBuilderQuery): string =>
  new ModelSerializer(buildQueryModel(query)).serialize();

export const createSoqlBuilderTelemetry = (query: SoqlBuilderQuery) => ({
  errors: query.parseErrors.map(error =>
    Predicate.isUndefined(error.grammarRule) ? error.type : `${error.type}:${error.grammarRule}`
  ),
  fields: query.fields.length,
  limit: limitToTelemetry(query.limit),
  orderBy: query.orderBy.length,
  sObject: query.sObject?.includes('__c') ? 'custom' : 'standard',
  unsupported: query.unsupportedSyntax.map(unsupported => unsupported.reason.reasonCode)
});
