/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState, SoqlWhereCondition } from './domain.js';
import {
  SObjectFieldType,
  getFieldInputValidator,
  getFieldMultipleInputValidator,
  getOperatorValidator,
  splitMultiInputValues,
  type LiteralType,
  type UiOperatorValue
} from '@salesforce/soql-model';
import { isNotUndefined, isUndefined } from 'effect/Predicate';

export type WhereOperatorOption = {
  readonly displayValue: string;
  readonly modelValue: SoqlWhereCondition['condition']['operator'];
  readonly value: UiOperatorValue;
};

export const whereOperatorOptions: readonly WhereOperatorOption[] = [
  { displayValue: '=', modelValue: '=', value: 'EQ' },
  { displayValue: '≠', modelValue: '!=', value: 'NOT_EQ' },
  { displayValue: '<>', modelValue: '<>', value: 'NOT_EQ' },
  { displayValue: '<', modelValue: '<', value: 'LT' },
  { displayValue: '≤', modelValue: '<=', value: 'LT_EQ' },
  { displayValue: '>', modelValue: '>', value: 'GT' },
  { displayValue: '≥', modelValue: '>=', value: 'GT_EQ' },
  { displayValue: 'in', modelValue: 'IN', value: 'IN' },
  { displayValue: 'not in', modelValue: 'NOT IN', value: 'NOT_IN' },
  { displayValue: 'includes', modelValue: 'INCLUDES', value: 'INCLUDES' },
  { displayValue: 'excludes', modelValue: 'EXCLUDES', value: 'EXCLUDES' },
  { displayValue: 'like', modelValue: 'LIKE', value: 'LIKE' },
  { displayValue: 'starts with', modelValue: 'LIKE', value: 'LIKE_START' },
  { displayValue: 'ends with', modelValue: 'LIKE', value: 'LIKE_END' },
  { displayValue: 'contains', modelValue: 'LIKE', value: 'LIKE_CONTAINS' }
];

const multipleOperators = new Set<UiOperatorValue>(['IN', 'NOT_IN', 'INCLUDES', 'EXCLUDES']);
const specialLikeOperators = new Set<UiOperatorValue>(['LIKE_START', 'LIKE_END', 'LIKE_CONTAINS']);

const toFieldType = (type: string): SObjectFieldType =>
  Object.values(SObjectFieldType).find(fieldType => String(fieldType) === type.toLowerCase()) ??
  SObjectFieldType.AnyType;

const toSoqlStringLiteral = (value: string): string =>
  `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('"', '\\"')}'`;

const toDisplayString = (value: string): string =>
  value.replace(/^'/u, '').replace(/'$/u, '').replaceAll('\\"', '"').replaceAll("\\'", "'").replaceAll('\\\\', '\\');

const stripWildcards = (value: string): string => value.replace(/^%+/u, '').replace(/%+$/u, '');

const withWildcards = (operator: UiOperatorValue, value: string): string => {
  const unpadded = stripWildcards(value);
  if (operator === 'LIKE_START') return `${unpadded}%`;
  if (operator === 'LIKE_END') return `%${unpadded}`;
  return operator === 'LIKE_CONTAINS' ? `%${unpadded}%` : value;
};

const literalType = (fieldType: SObjectFieldType, value: string): LiteralType => {
  if (value.toLowerCase() === 'null') return 'NULL';
  if (fieldType === SObjectFieldType.Boolean) return 'BOOLEAN';
  if (fieldType === SObjectFieldType.Currency) return 'CURRENCY';
  if ([SObjectFieldType.Date, SObjectFieldType.DateTime, SObjectFieldType.Time].includes(fieldType)) return 'DATE';
  if (
    [SObjectFieldType.Integer, SObjectFieldType.Long, SObjectFieldType.Percent, SObjectFieldType.Double].includes(
      fieldType
    )
  )
    return 'NUMBER';
  return 'STRING';
};

const isUnquotedLiteral = (value: string): boolean =>
  value.toLowerCase() === 'true' ||
  value.toLowerCase() === 'false' ||
  value.toLowerCase() === 'null' ||
  /^-?\d+(?:\.\d+)?$/u.test(value);

const normalizeUnresolvedValue = (value: string): string =>
  value.startsWith("'") && value.endsWith("'") ? value : isUnquotedLiteral(value) ? value : toSoqlStringLiteral(value);

export const isMultipleWhereOperator = (operator: UiOperatorValue): boolean => multipleOperators.has(operator);

export const isWhereOperatorValue = (value: string): value is UiOperatorValue =>
  whereOperatorOptions.some(option => option.value === value);

export const operatorForCondition = (condition: SoqlWhereCondition['condition']): UiOperatorValue => {
  const rawValue = condition.compareValue?.value;
  if (condition.operator !== 'LIKE' || isUndefined(rawValue)) {
    return whereOperatorOptions.find(option => option.modelValue === condition.operator)?.value ?? 'EQ';
  }
  const value = toDisplayString(rawValue);
  if (value.startsWith('%') && value.endsWith('%')) return 'LIKE_CONTAINS';
  if (value.startsWith('%')) return 'LIKE_END';
  return value.endsWith('%') ? 'LIKE_START' : 'LIKE';
};

export const displayWhereValue = (condition: SoqlWhereCondition['condition']): string => {
  if (condition.values) return condition.values.map(literal => literal.value).join(', ');
  const rawValue = condition.compareValue?.value;
  if (isUndefined(rawValue)) return '';
  const display = condition.compareValue?.type === 'STRING' ? toDisplayString(rawValue) : rawValue;
  return specialLikeOperators.has(operatorForCondition(condition)) ? stripWildcards(display) : display;
};

export type WhereConditionValidation =
  | { readonly _tag: 'Incomplete' }
  | { readonly _tag: 'Invalid'; readonly criteriaError: string | undefined; readonly operatorError: string | undefined }
  | { readonly _tag: 'Valid'; readonly condition: SoqlWhereCondition['condition'] };

/** Builds a model-backed WHERE condition from one browser row. */
export const validateWhereCondition = (
  fields: SoqlBuilderState['metadata']['fields'],
  fieldName: string,
  operator: UiOperatorValue,
  value: string
): WhereConditionValidation => {
  if (!fieldName || !operator || !value) return { _tag: 'Incomplete' };
  const field = fields.find(
    candidate => candidate.name.localeCompare(fieldName, undefined, { sensitivity: 'accent' }) === 0
  );
  const fieldType = toFieldType(field?.type ?? '');
  const displayValue = toDisplayString(value);
  const hasResolvedField = isNotUndefined(field);
  const normalized = isMultipleWhereOperator(operator)
    ? value
    : !hasResolvedField
      ? normalizeUnresolvedValue(value)
      : fieldType === SObjectFieldType.Boolean ||
          fieldType === SObjectFieldType.Integer ||
          fieldType === SObjectFieldType.Long ||
          fieldType === SObjectFieldType.Double ||
          fieldType === SObjectFieldType.Currency ||
          fieldType === SObjectFieldType.Percent ||
          fieldType === SObjectFieldType.Date ||
          fieldType === SObjectFieldType.DateTime ||
          fieldType === SObjectFieldType.Time ||
          value.toLowerCase().trim() === 'null'
        ? value
        : toSoqlStringLiteral(withWildcards(operator, displayValue));
  const options = {
    nillable: field?.nillable,
    picklistValues: field?.picklistValues.map(item => `'${item.value}'`) ?? [],
    type: fieldType
  };
  const criteria = (
    isMultipleWhereOperator(operator) ? getFieldMultipleInputValidator(options) : getFieldInputValidator(options)
  ).validate(normalized);
  if (!criteria.isValid) return { _tag: 'Invalid', criteriaError: criteria.message, operatorError: undefined };
  const validOperator = getOperatorValidator(options).validate(operator);
  if (!validOperator.isValid)
    return { _tag: 'Invalid', criteriaError: undefined, operatorError: validOperator.message };
  const modelValue = whereOperatorOptions.find(option => option.value === operator)?.modelValue;
  if (isUndefined(modelValue)) return { _tag: 'Invalid', criteriaError: undefined, operatorError: undefined };
  const type = literalType(fieldType, normalized);
  return isMultipleWhereOperator(operator)
    ? {
        _tag: 'Valid',
        condition: {
          field: { fieldName },
          operator: modelValue,
          values: splitMultiInputValues(normalized).map(item => ({ type, value: item }))
        }
      }
    : {
        _tag: 'Valid',
        condition: { compareValue: { type, value: normalized }, field: { fieldName }, operator: modelValue }
      };
};
