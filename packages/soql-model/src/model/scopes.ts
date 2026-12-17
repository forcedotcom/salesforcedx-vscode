/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AndOrConditionImpl } from './impl/andOrConditionImpl';
import { FieldRefImpl } from './impl/fieldRefImpl';
import { FieldSelectionImpl } from './impl/fieldSelectionImpl';
import { FromImpl } from './impl/fromImpl';
import { QueryImpl } from './impl/queryImpl';
import { SelectExprsImpl } from './impl/selectExprsImpl';
import { SubquerySelectionImpl } from './impl/subquerySelectionImpl';
import {
  type AndOr,
  type AndOrCondition,
  type Condition,
  type From,
  type InSubqueryCondition,
  type Limit,
  type NestedCondition,
  type NotCondition,
  type OrderBy,
  type Query,
  type Select,
  type SelectExprs,
  type SelectExpression,
  type SubquerySelection,
  type UnmodeledSyntax,
  type Where
} from './model';

/**
 * A scope is a contiguous, model-identified region of a query with a single editing
 * contract (ADR 0024). Scope support here is purely structural: it is a read-only
 * projection of the typed {@link Query} tree. Addresses are logical paths, not text
 * ranges — ranges belong to a later span-emitting serializer and are keyed by these
 * same addresses so focus survives re-serialization.
 */

/** A single segment of a {@link ScopeAddress}. Segments are typed, never stringly-keyed. */
export type ScopeSegment =
  | { readonly clause: 'select' | 'from' | 'where' | 'orderBy' | 'limit' }
  | { readonly selectItem: number }
  | { readonly member: number }
  | { readonly subquery: true };

/** A logical path into the {@link Query} tree identifying one scope. */
export type ScopeAddress = readonly ScopeSegment[];

export type ScopeKind =
  | 'query'
  | 'fieldList'
  | 'selectItem'
  | 'from'
  | 'conjunctionGroup'
  | 'condition'
  | 'orderBy'
  | 'limit'
  | 'passthrough';

export type Scope = {
  readonly address: ScopeAddress;
  readonly kind: ScopeKind;
  /** Set on `conjunctionGroup`: the shared operator all members use. */
  readonly conjunction?: AndOr;
  /** The condition/group was wrapped in `NOT`. */
  readonly negated?: boolean;
  /** The condition/group was wrapped in explicit parentheses. */
  readonly parenthesized?: boolean;
  /** Set on `passthrough`: the preserved source text of an unmodeled region. */
  readonly source?: string;
};

/** The typed model node addressed by a scope. */
export type ScopeTarget = Query | SelectExprs | SelectExpression | From | Condition | OrderBy | Limit;

/** A scope paired with its containing query and model-owned typed target. */
export type ScopeResolution = {
  readonly query: Query;
  readonly scope: Scope;
  readonly target: ScopeTarget;
};

const isAndOr = (condition: Condition): condition is AndOrCondition => condition.kind === 'andOr';
const isNested = (condition: Condition): condition is NestedCondition => condition.kind === 'nested';
const isNot = (condition: Condition): condition is NotCondition => condition.kind === 'not';
const isInSubquery = (condition: Condition): condition is InSubqueryCondition => condition.kind === 'inSubquery';
const isUnmodeledCondition = (condition: Condition): condition is UnmodeledSyntax => condition.kind === 'unmodeled';

const isSelectExprs = (select: Select): select is SelectExprs => select.kind === 'selectExprs';
const isSubquerySelection = (expression: SelectExpression): expression is SubquerySelection =>
  expression.kind === 'subquery';

/** Flatten an AndOr chain joined by the same operator into its ordered members.
 * Operands wrapped in parentheses or NOT, or joined by a different operator, are
 * single members (SOQL requires parentheses to mix operators). */
const flattenMembers = (condition: Condition, operator: AndOr, acc: Condition[]): Condition[] => {
  if (isAndOr(condition) && condition.andOr === operator) {
    flattenMembers(condition.leftCondition, operator, acc);
    flattenMembers(condition.rightCondition, operator, acc);
  } else {
    acc.push(condition);
  }
  return acc;
};

const scopesForCondition = (condition: Condition, address: ScopeAddress): Scope[] => {
  let core = condition;
  let negated = false;
  let parenthesized = false;
  while (isNested(core) || isNot(core)) {
    if (isNot(core)) negated = true;
    else parenthesized = true;
    core = core.condition;
  }

  if (isAndOr(core)) {
    const group: Scope = {
      address,
      kind: 'conjunctionGroup',
      conjunction: core.andOr,
      ...(negated ? { negated } : {}),
      ...(parenthesized ? { parenthesized } : {})
    };
    const members = flattenMembers(core, core.andOr, []);
    return members.reduce<Scope[]>(
      (scopes, member, index) => scopes.concat(scopesForCondition(member, [...address, { member: index }])),
      [group]
    );
  }

  const flags = { ...(negated ? { negated } : {}), ...(parenthesized ? { parenthesized } : {}) };

  if (isInSubquery(core)) {
    const conditionScope: Scope = { address, kind: 'condition', ...flags };
    return [conditionScope, ...scopesForSubquery(core.query, [...address, { subquery: true }])];
  }

  const leafScope: Scope = isUnmodeledCondition(core)
    ? { address, kind: 'passthrough', source: core.toSoqlSyntax(), ...flags }
    : { address, kind: 'condition', ...flags };
  return [leafScope];
};

const scopesForSelectItem = (expression: SelectExprs['selectExpressions'][number], address: ScopeAddress): Scope[] => {
  if (expression.kind === 'unmodeled') {
    return [{ address, kind: 'passthrough', source: expression.toSoqlSyntax() }];
  }
  if (isSubquerySelection(expression)) {
    return [{ address, kind: 'selectItem' }, ...scopesForSubquery(expression.query, [...address, { subquery: true }])];
  }
  return [{ address, kind: 'selectItem' }];
};

const scopesForQuery = (query: Query, base: ScopeAddress): Scope[] => {
  const scopes: Scope[] = [{ address: base, kind: 'query' }];

  if (query.select && isSelectExprs(query.select)) {
    const selectAddress: ScopeAddress = [...base, { clause: 'select' }];
    scopes.push({ address: selectAddress, kind: 'fieldList' });
    query.select.selectExpressions.forEach((expression, index) => {
      scopes.push(...scopesForSelectItem(expression, [...selectAddress, { selectItem: index }]));
    });
  }

  if (query.from) {
    scopes.push({ address: [...base, { clause: 'from' }], kind: 'from' });
  }

  if (query.where) {
    scopes.push(...scopesForCondition(query.where.condition, [...base, { clause: 'where' }]));
  }

  if (query.orderBy) {
    scopes.push({ address: [...base, { clause: 'orderBy' }], kind: 'orderBy' });
  }

  if (query.limit) {
    scopes.push({ address: [...base, { clause: 'limit' }], kind: 'limit' });
  }

  return scopes;
};

const scopesForSubquery = (query: Query, address: ScopeAddress): Scope[] => scopesForQuery(query, address);

const unwrapCondition = (condition: Condition): Condition => {
  let current = condition;
  while (isNested(current) || isNot(current)) {
    current = current.condition;
  }
  return current;
};

const conditionAt = (condition: Condition, segments: ScopeAddress): Condition | undefined => {
  const [segment, ...remaining] = segments;
  if (segment === undefined) return condition;
  const core = unwrapCondition(condition);
  if (!('member' in segment) || !isAndOr(core)) return undefined;
  const member = flattenMembers(core, core.andOr, [])[segment.member];
  return member === undefined ? undefined : conditionAt(member, remaining);
};

const andOrFromMembers = (members: readonly Condition[], operator: AndOr): Condition | undefined =>
  members.reduce<Condition | undefined>(
    (left, right) => (left === undefined ? right : new AndOrConditionImpl(left, operator, right)),
    undefined
  );

const replaceWrappedCore = (condition: Condition, core: Condition, replacement: Condition): Condition => {
  if (condition === core) return replacement;
  if (isNested(condition) || isNot(condition)) {
    return cloneWith(condition, { condition: replaceWrappedCore(condition.condition, core, replacement) });
  }
  return condition;
};

const replaceConditionAt = (
  condition: Condition,
  segments: ScopeAddress,
  replacement: Condition
): Condition | undefined => {
  const [segment, ...remaining] = segments;
  if (segment === undefined) return replacement;
  const core = unwrapCondition(condition);
  if (!('member' in segment) || !isAndOr(core)) return undefined;
  const members = flattenMembers(core, core.andOr, []);
  const member = members[segment.member];
  if (member === undefined) return undefined;
  const updated = replaceConditionAt(member, remaining, replacement);
  if (updated === undefined) return undefined;
  const rebuilt = andOrFromMembers(
    members.map((candidate, index) => (index === segment.member ? updated : candidate)),
    core.andOr
  );
  if (rebuilt === undefined) return undefined;
  return replaceWrappedCore(condition, core, rebuilt);
};

type ResolvedTarget = { readonly query: Query; readonly target: ScopeTarget };

const cloneWith = <A extends object>(value: A, properties: Partial<A>): A =>
  Object.assign(Object.create(Object.getPrototypeOf(value)), value, properties);

const replaceNestedQuery = (query: Query, address: ScopeAddress, replacement: Query): Query | undefined => {
  if (address.length === 0) return replacement;
  const [clause, ...remaining] = address;
  if (!clause || !('clause' in clause)) return undefined;
  if (clause.clause === 'select') {
    const [selectItem, subquery, ...nestedAddress] = remaining;
    if (
      !selectItem ||
      !('selectItem' in selectItem) ||
      !subquery ||
      !('subquery' in subquery) ||
      !query.select ||
      !isSelectExprs(query.select)
    )
      return undefined;
    const expression = query.select.selectExpressions[selectItem.selectItem];
    if (!expression || !isSubquerySelection(expression)) return undefined;
    const nested = replaceNestedQuery(expression.query, nestedAddress, replacement);
    if (!nested) return undefined;
    const selectExpressions = query.select.selectExpressions.map((candidate, index) =>
      index === selectItem.selectItem ? cloneWith(expression, { query: nested }) : candidate
    );
    return cloneWith(query, { select: cloneWith(query.select, { selectExpressions }) });
  }
  if (clause.clause !== 'where' || !query.where) return undefined;
  const replaceInSubquery = (candidate: Condition, segments: ScopeAddress): Condition | undefined => {
    const [segment, ...afterSegment] = segments;
    if (segment === undefined) return undefined;
    if ('member' in segment && isAndOr(candidate)) {
      const members = flattenMembers(candidate, candidate.andOr, []);
      const member = members[segment.member];
      if (!member) return undefined;
      const updated = replaceInSubquery(member, afterSegment);
      return updated
        ? andOrFromMembers(
            members.map((existing, index) => (index === segment.member ? updated : existing)),
            candidate.andOr
          )
        : undefined;
    }
    if ('subquery' in segment && isInSubquery(candidate)) {
      const nested = replaceNestedQuery(candidate.query, afterSegment, replacement);
      return nested ? cloneWith(candidate, { query: nested }) : undefined;
    }
    if (isNested(candidate) || isNot(candidate)) {
      const updated = replaceInSubquery(candidate.condition, segments);
      return updated ? cloneWith(candidate, { condition: updated }) : undefined;
    }
    return undefined;
  };
  const condition = replaceInSubquery(query.where.condition, remaining);
  return condition ? cloneWith(query, { where: cloneWith(query.where, { condition }) }) : undefined;
};

const resolveConditionTarget = (
  query: Query,
  condition: Condition,
  segments: ScopeAddress
): ResolvedTarget | undefined => {
  const core = unwrapCondition(condition);
  const [segment, ...remaining] = segments;
  if (segment === undefined) return { query, target: core };
  if ('member' in segment && isAndOr(core)) {
    const member = flattenMembers(core, core.andOr, [])[segment.member];
    return member === undefined ? undefined : resolveConditionTarget(query, member, remaining);
  }
  if ('subquery' in segment && isInSubquery(core)) {
    return resolveQueryTarget(core.query, remaining);
  }
  return undefined;
};

const resolveQueryTarget = (query: Query, address: ScopeAddress): ResolvedTarget | undefined => {
  const [segment, ...remaining] = address;
  if (segment === undefined) return { query, target: query };
  if (!('clause' in segment)) return undefined;

  if (segment.clause === 'select' && query.select && isSelectExprs(query.select)) {
    const [selectItem, ...afterSelectItem] = remaining;
    if (selectItem === undefined) return { query, target: query.select };
    if (!('selectItem' in selectItem)) return undefined;
    const expression = query.select.selectExpressions[selectItem.selectItem];
    if (expression === undefined) return undefined;
    const [subquery, ...afterSubquery] = afterSelectItem;
    if (subquery === undefined) return { query, target: expression };
    if (!isSubquerySelection(expression) || !('subquery' in subquery)) return undefined;
    return afterSubquery.length === 0
      ? { query: expression.query, target: expression.query }
      : resolveQueryTarget(expression.query, afterSubquery);
  }

  if (segment.clause === 'from' && query.from && remaining.length === 0) return { query, target: query.from };
  if (segment.clause === 'orderBy' && query.orderBy && remaining.length === 0) return { query, target: query.orderBy };
  if (segment.clause === 'limit' && query.limit && remaining.length === 0) return { query, target: query.limit };
  if (segment.clause === 'where' && query.where) return resolveConditionTarget(query, query.where.condition, remaining);
  return undefined;
};

const segmentsEqual = (a: ScopeSegment, b: ScopeSegment): boolean => {
  if ('clause' in a && 'clause' in b) return a.clause === b.clause;
  if ('selectItem' in a && 'selectItem' in b) return a.selectItem === b.selectItem;
  if ('member' in a && 'member' in b) return a.member === b.member;
  return 'subquery' in a && 'subquery' in b;
};

const addressesEqual = (a: ScopeAddress, b: ScopeAddress): boolean =>
  a.length === b.length && a.every((segment, index) => segmentsEqual(segment, b[index]));

const isPrefix = (prefix: ScopeAddress, address: ScopeAddress): boolean =>
  prefix.length <= address.length && prefix.every((segment, index) => segmentsEqual(segment, address[index]));

/** Collect every editable scope in a query, parents before children, in reading order. */
const collectScopes = (query: Query): readonly Scope[] => scopesForQuery(query, []);

/** The scope at an exact address, or `undefined` if none. */
const scopeAt = (query: Query, address: ScopeAddress): Scope | undefined =>
  collectScopes(query).find(scope => addressesEqual(scope.address, address));

/** Resolve a logical scope address to its containing query and typed model target. */
const resolve = (query: Query, address: ScopeAddress): ScopeResolution | undefined => {
  const scope = scopeAt(query, address);
  if (scope === undefined) return undefined;
  const target = resolveQueryTarget(query, address);
  return target ? { scope, ...target } : undefined;
};

/** Scopes exactly one level below `address` (its direct children). */
const childScopes = (query: Query, address: ScopeAddress): readonly Scope[] =>
  collectScopes(query).filter(scope => scope.address.length === address.length + 1 && isPrefix(address, scope.address));

/** The address of the parent scope, or `undefined` for a top-level scope. */
const parentAddress = (address: ScopeAddress): ScopeAddress | undefined =>
  address.length === 0 ? undefined : address.slice(0, -1);

/** The nearest scope that owns the focused scope's structured editing surface. */
const editableContainer = (query: Query, address: ScopeAddress): Scope | undefined => {
  const scopes = collectScopes(query);
  const focused = scopes.find(scope => addressesEqual(scope.address, address));
  if (focused === undefined) return undefined;
  if (focused.kind === 'selectItem') {
    return scopes
      .filter(scope => scope.kind === 'fieldList' && isPrefix(scope.address, address))
      .toSorted((left, right) => right.address.length - left.address.length)[0];
  }
  if (focused.kind === 'query' && focused.address.at(-1) && 'subquery' in focused.address.at(-1)!) {
    return scopes.find(scope => scope.kind === 'fieldList' && isPrefix(address, scope.address));
  }
  if (focused.kind === 'condition') {
    return (
      scopes
        .filter(scope => scope.kind === 'conjunctionGroup' && isPrefix(scope.address, address))
        .toSorted((left, right) => right.address.length - left.address.length)[0] ?? focused
    );
  }
  return focused;
};

/** Replaces a query at its root or subquery address without mutating the surrounding model tree. */
const replaceQuery = (query: Query, address: ScopeAddress, replacement: Query): Query | undefined =>
  replaceNestedQuery(query, address, replacement);

/** Replaces the select clause at a query scope without changing its other clauses. */
const replaceSelect = (query: Query, address: ScopeAddress, select: Select): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  if (!target || target.target !== target.query) return undefined;
  return replaceQuery(query, address, cloneWith(target.query, { select }));
};

/** Replaces direct field selections in place while retaining the position of subqueries and other expressions. */
const replaceFieldSelections = (
  query: Query,
  address: ScopeAddress,
  fields: readonly SelectExpression[]
): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  const select = target?.query.select;
  if (!target || target.target !== target.query || !select || !isSelectExprs(select)) return undefined;
  const fieldSelections = select.selectExpressions.filter(expression => expression.kind === 'fieldSelection');
  const selectExpressions = select.selectExpressions.flatMap(expression =>
    expression.kind === 'fieldSelection'
      ? fields[fieldSelections.indexOf(expression)]
        ? [fields[fieldSelections.indexOf(expression)]!]
        : []
      : [expression]
  );
  return replaceSelect(
    query,
    address,
    cloneWith(select, { selectExpressions: [...selectExpressions, ...fields.slice(fieldSelections.length)] })
  );
};

/** SOQL permits four nested parent-to-child subqueries below the root (five levels total). */
const MAX_SUBQUERY_DEPTH = 4;

const canAppendSubquery = (query: Query, address: ScopeAddress): boolean => {
  const target = resolveQueryTarget(query, address);
  return Boolean(
    target &&
    target.target === target.query &&
    !address.some(segment => 'clause' in segment && segment.clause === 'where') &&
    target.query.select &&
    isSelectExprs(target.query.select) &&
    address.filter(segment => 'subquery' in segment).length < MAX_SUBQUERY_DEPTH
  );
};

/** Appends a valid child relationship subquery, initially selecting Id. */
const appendSubquery = (query: Query, address: ScopeAddress, relationshipName: string): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  const select = target?.query.select;
  if (!canAppendSubquery(query, address) || !target || !select || !isSelectExprs(select)) return undefined;
  const childQuery = new QueryImpl(
    new SelectExprsImpl([new FieldSelectionImpl(new FieldRefImpl('Id'))]),
    new FromImpl(relationshipName)
  );
  const subquery = new SubquerySelectionImpl(childQuery);
  return replaceSelect(
    query,
    address,
    cloneWith(select, { selectExpressions: [...select.selectExpressions, subquery] })
  );
};

const subqueryParentAddress = (address: ScopeAddress): ScopeAddress | undefined => {
  const segments = address.slice(-3);
  const [clause, selectItem, subquery] = segments;
  return clause &&
    'clause' in clause &&
    clause.clause === 'select' &&
    selectItem &&
    'selectItem' in selectItem &&
    subquery &&
    'subquery' in subquery
    ? address.slice(0, -3)
    : undefined;
};

/** Removes a selected parent-to-child subquery without changing its parent query's remaining clauses. */
const removeSubquery = (query: Query, address: ScopeAddress): Query | undefined => {
  const parentQueryAddress = subqueryParentAddress(address);
  const target = parentQueryAddress ? resolveQueryTarget(query, parentQueryAddress) : undefined;
  const select = target?.query.select;
  const selectItem = address.at(-2);
  if (
    !target ||
    target.target !== target.query ||
    !select ||
    !isSelectExprs(select) ||
    !selectItem ||
    !('selectItem' in selectItem) ||
    !isSubquerySelection(select.selectExpressions[selectItem.selectItem]!)
  )
    return undefined;
  return replaceSelect(
    query,
    parentQueryAddress!,
    cloneWith(select, {
      selectExpressions: select.selectExpressions.filter((_, index) => index !== selectItem.selectItem)
    })
  );
};

const canRemoveSubquery = (query: Query, address: ScopeAddress): boolean =>
  removeSubquery(query, address) !== undefined;

/** Whether a selected subquery contains descendant parent-to-child subqueries. */
const hasChildSubqueries = (query: Query, address: ScopeAddress): boolean => {
  const target = resolveQueryTarget(query, address);
  return Boolean(
    target &&
    target.target === target.query &&
    target.query.select &&
    isSelectExprs(target.query.select) &&
    target.query.select.selectExpressions.some(isSubquerySelection)
  );
};

/** Resets a query scope to an empty SELECT and replacement FROM, discarding all scope-owned clauses and descendants. */
const replaceFrom = (query: Query, address: ScopeAddress, from: From): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  if (!target || target.target !== target.query) return undefined;
  const replacement = new QueryImpl(new SelectExprsImpl([]), from);
  replacement.headerComments = target.query.headerComments;
  return replaceQuery(query, address, replacement);
};

/** Replaces the WHERE clause at a query scope without changing its other clauses. */
const replaceWhere = (query: Query, address: ScopeAddress, where: Where | undefined): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  if (!target || target.target !== target.query) return undefined;
  return replaceQuery(query, address, cloneWith(target.query, { where }));
};

/** Returns the complete condition—including explicit grouping and negation—at a WHERE scope address. */
const conditionAtAddress = (query: Query, address: ScopeAddress): Condition | undefined => {
  const resolution = resolve(query, address);
  const queryScope = resolution
    ? collectScopes(query).find(
        scope => scope.kind === 'query' && resolve(query, scope.address)?.query === resolution.query
      )
    : undefined;
  if (!resolution || !queryScope || !resolution.query.where) return undefined;
  const relative = address.slice(queryScope.address.length);
  const [where, ...segments] = relative;
  return where && 'clause' in where && where.clause === 'where'
    ? conditionAt(resolution.query.where.condition, segments)
    : undefined;
};

/** Replaces a condition or conjunction group at its structural WHERE scope without changing its siblings. */
const replaceCondition = (query: Query, address: ScopeAddress, replacement: Condition): Query | undefined => {
  const resolution = resolve(query, address);
  const queryScope = resolution
    ? collectScopes(query).find(
        scope => scope.kind === 'query' && resolve(query, scope.address)?.query === resolution.query
      )
    : undefined;
  if (!resolution || !queryScope || !resolution.query.where) return undefined;
  const relative = address.slice(queryScope.address.length);
  const [where, ...segments] = relative;
  if (!where || !('clause' in where) || where.clause !== 'where') return undefined;
  const condition = replaceConditionAt(resolution.query.where.condition, segments, replacement);
  return condition
    ? replaceQuery(
        query,
        queryScope.address,
        cloneWith(resolution.query, { where: cloneWith(resolution.query.where, { condition }) })
      )
    : undefined;
};
/** Removes the WHERE clause from a selected query scope. */
const removeWhere = (query: Query, address: ScopeAddress): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  if (!target || target.target !== target.query || !target.query.where) return undefined;
  return replaceWhere(query, address, undefined);
};

const canRemoveWhere = (query: Query, address: ScopeAddress): boolean => removeWhere(query, address) !== undefined;

/** Replaces the LIMIT clause at a query scope without changing its other clauses. */
const replaceLimit = (query: Query, address: ScopeAddress, limit: Limit | undefined): Query | undefined => {
  const target = resolveQueryTarget(query, address);
  if (!target || target.target !== target.query) return undefined;
  return replaceQuery(query, address, cloneWith(target.query, { limit }));
};

export const SoqlScopes = {
  collectScopes,
  scopeAt,
  resolve,
  childScopes,
  editableContainer,
  replaceQuery,
  replaceSelect,
  replaceFieldSelections,
  canAppendSubquery,
  appendSubquery,
  canRemoveSubquery,
  hasChildSubqueries,
  removeSubquery,
  replaceFrom,
  replaceWhere,
  conditionAtAddress,
  replaceCondition,
  canRemoveWhere,
  removeWhere,
  replaceLimit,
  parentAddress,
  addressesEqual
} as const;
