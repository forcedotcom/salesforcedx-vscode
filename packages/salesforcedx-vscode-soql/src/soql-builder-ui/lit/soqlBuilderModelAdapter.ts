/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  SoqlBuilderQuery,
  SoqlLiteral,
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
  SelectCountImpl,
  SelectExprsImpl,
  SoqlScopes,
  serializeScopeFormattedQuery,
  SoqlModelUtils,
  WhereImpl,
  type Condition,
  type Query,
  type Scope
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

export const parseSoqlBuilderQuery = (statement: string): SoqlBuilderQuery => {
  const model = deserialize(statement, { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true });
  const scopeFormatted = serializeScopeFormattedQuery(model);
  const fields =
    model.select instanceof SelectExprsImpl
      ? model.select.selectExpressions.flatMap(expression =>
          expression instanceof FieldSelectionImpl && expression.field instanceof FieldRefImpl
            ? [expression.field.fieldName]
            : []
        )
      : model.select?.kind === 'selectCount'
        ? ['COUNT()']
        : [];
  const whereRoot =
    model.where?.condition && !SoqlModelUtils.containsUnmodeledSyntax(model.where.condition)
      ? SoqlModelUtils.isSimpleGroup(model.where.condition)
        ? undefined
        : whereNodeFromModel(model.where.condition)
      : undefined;
  const whereGroup = model.where?.condition ? SoqlModelUtils.tryToSimpleGroup(model.where.condition) : undefined;
  const conditions = (whereGroup?.conditions ?? []).flatMap((condition, index) => {
    const mapped = conditionFromModel(condition, index);
    return mapped ? [mapped] : [];
  });
  const unsupportedSyntax = SoqlModelUtils.getUnmodeledSyntax(model).map(unsupported => ({
    reason: {
      message: unsupported.reason.message,
      reasonCode: unsupported.reason.reasonCode
    },
    unmodeledSyntax: unsupported.unmodeledSyntax
  }));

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
    originalSoqlStatement: statement,
    parseErrors: (model.errors ?? []).filter(error => !error.isSecondaryRecovery).map(error => ({ ...error })),
    scopeNavigation: {
      scopes: SoqlScopes.collectScopes(model).map(scopeFromModel),
      spans: scopeFormatted.spans.flatMap(span => {
        const scope = SoqlScopes.scopeAt(model, span.address);
        return scope ? [{ address: span.address.map(segment => ({ ...segment })), kind: scope.kind, range: span.range }] : [];
      }),
      text: scopeFormatted.text
    },
    ...(model.from?.sobjectName ? { sObject: model.from.sobjectName } : {}),
    unsupportedSyntax,
    where: {
      ...(whereRoot ? { root: whereRoot } : {}),
      ...(whereGroup?.andOr ? { andOr: whereGroup.andOr } : {}),
      conditions
    }
  };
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
  if (root === undefined) return undefined;
  const condition = conditionFromWhereNode(root);
  return condition ? new WhereImpl(condition) : undefined;
};

const buildQueryModel = (query: SoqlBuilderQuery): Query => {
  const isCount = query.fields.length === 1 && query.fields[0].toUpperCase() === 'COUNT()';
  const select = isCount
    ? new SelectCountImpl()
    : new SelectExprsImpl(query.fields.map(field => new FieldSelectionImpl(new FieldRefImpl(field))));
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
