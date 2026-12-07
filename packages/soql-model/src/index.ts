/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export { AndOr, ConditionOperator, NullsOrder, Order, SObjectFieldType } from './model/model';
export type {
  Condition,
  ErrorType,
  InSubqueryCondition,
  LiteralType,
  Query,
  Select,
  SelectExprs,
  SelectExpression,
  SubquerySelection,
  TypeofSelection,
  TypeofWhen,
  UiOperatorValue
} from './model/model';
export {
  REASON_UNMODELED_COMPLEXGROUP,
  REASON_UNMODELED_FUNCTIONREFERENCE,
  REASON_UNMODELED_GROUPBY
} from './model/unmodeled';
export { SoqlModelUtils } from './model/util';
export { SoqlScopes } from './model/scopes';
export type { Scope, ScopeAddress, ScopeKind, ScopeResolution, ScopeSegment, ScopeTarget } from './model/scopes';

export { FieldCompareConditionImpl } from './model/impl/fieldCompareConditionImpl';
export { AndOrConditionImpl } from './model/impl/andOrConditionImpl';
export { FieldRefImpl } from './model/impl/fieldRefImpl';
export { FieldSelectionImpl } from './model/impl/fieldSelectionImpl';
export { FromImpl } from './model/impl/fromImpl';
export { HeaderCommentsImpl } from './model/impl/headerCommentsImpl';
export { IncludesConditionImpl } from './model/impl/includesConditionImpl';
export { InSubqueryConditionImpl } from './model/impl/inSubqueryConditionImpl';
export { InListConditionImpl } from './model/impl/inListConditionImpl';
export { LimitImpl } from './model/impl/limitImpl';
export { LiteralImpl } from './model/impl/literalImpl';
export { OrderByExpressionImpl } from './model/impl/orderByExpressionImpl';
export { OrderByImpl } from './model/impl/orderByImpl';
export { NestedConditionImpl } from './model/impl/nestedConditionImpl';
export { NotConditionImpl } from './model/impl/notConditionImpl';
export { QueryImpl } from './model/impl/queryImpl';
export { SelectCountImpl } from './model/impl/selectCountImpl';
export { SelectExprsImpl } from './model/impl/selectExprsImpl';
export { SubquerySelectionImpl } from './model/impl/subquerySelectionImpl';
export { TypeofSelectionImpl } from './model/impl/typeofSelectionImpl';
export { WhereImpl } from './model/impl/whereImpl';

export { SelectAnalyzer } from './analyzers/selectAnalyzer';
export type { ColumnData } from './analyzers/selectAnalyzer';

export { ModelSerializer } from './serialization/serializer';
export { scopeAddressAtOffset, serializeScopeFormattedQuery } from './serialization/scopeSerializer';
export type { ScopeFormattedQuery, ScopeRange, ScopeSpan } from './serialization/scopeSerializer';
export { deserialize, sourceScopeSpans } from './serialization/deserializer';
export type { DeserializeOptions } from './serialization/deserializer';
export { stripAllRows } from './serialization/allRows';

export {
  getFieldInputValidator,
  getFieldMultipleInputValidator,
  getOperatorValidator
} from './validators/validatorFactory';
export { splitMultiInputValues } from './validators/inputUtils';
