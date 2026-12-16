/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  AndOrCondition,
  Condition,
  InSubqueryCondition,
  NestedCondition,
  NotCondition,
  Query,
  Select,
  SelectExprs,
  SelectExpression,
  SubquerySelection
} from '../model/model';
import type { ScopeAddress } from '../model/scopes';

export type ScopeRange = { readonly start: number; readonly end: number };
export type ScopeSpan = { readonly address: ScopeAddress; readonly range: ScopeRange };
export type ScopeFormattedQuery = { readonly text: string; readonly spans: readonly ScopeSpan[] };

type Writer = {
  text: string;
  readonly spans: ScopeSpan[];
  write: (text: string) => void;
  scoped: (address: ScopeAddress, write: () => void) => void;
};

const makeWriter = (): Writer => {
  const writer: Writer = {
    text: '',
    spans: [],
    write: text => {
      writer.text += text;
    },
    scoped: (address, write) => {
      const start = writer.text.length;
      write();
      if (!writer.spans.some(span => JSON.stringify(span.address) === JSON.stringify(address))) {
        writer.spans.push({ address, range: { start, end: writer.text.length } });
      }
    }
  };
  return writer;
};

const isAndOr = (condition: Condition): condition is AndOrCondition => condition.kind === 'andOr';
const isNested = (condition: Condition): condition is NestedCondition => condition.kind === 'nested';
const isNot = (condition: Condition): condition is NotCondition => condition.kind === 'not';
const isInSubquery = (condition: Condition): condition is InSubqueryCondition => condition.kind === 'inSubquery';
const isSelectExprs = (select: Select): select is SelectExprs => select.kind === 'selectExprs';
const isSubquerySelection = (expression: SelectExpression): expression is SubquerySelection =>
  expression.kind === 'subquery';

const flattenMembers = (condition: Condition, operator: AndOrCondition['andOr'], members: Condition[]): Condition[] => {
  if (isAndOr(condition) && condition.andOr === operator) {
    flattenMembers(condition.leftCondition, operator, members);
    flattenMembers(condition.rightCondition, operator, members);
  } else {
    members.push(condition);
  }
  return members;
};

const writeCondition = (
  writer: Writer,
  condition: Condition,
  address: ScopeAddress,
  indent: number,
  emitSpan = true
): void => {
  if (isNested(condition)) {
    const writeNested = () => {
      writer.write('(');
      writeCondition(writer, condition.condition, address, indent + 2, false);
      writer.write(')');
    };
    if (emitSpan) writer.scoped(address, writeNested);
    else writeNested();
    return;
  }
  if (isNot(condition)) {
    const writeNot = () => {
      writer.write('NOT ');
      writeCondition(writer, condition.condition, address, indent, false);
    };
    if (emitSpan) writer.scoped(address, writeNot);
    else writeNot();
    return;
  }
  if (isAndOr(condition)) {
    const writeAndOr = () => {
      const members = flattenMembers(condition, condition.andOr, []);
      members.forEach((member, index) => {
        if (index > 0) writer.write(`\n${' '.repeat(indent)}${condition.andOr} `);
        writeCondition(writer, member, [...address, { member: index }], indent);
      });
    };
    if (emitSpan) writer.scoped(address, writeAndOr);
    else writeAndOr();
    return;
  }
  const writeLeaf = () => {
    if (!isInSubquery(condition)) {
      writer.write(condition.toSoqlSyntax());
      return;
    }
    writer.write(`${condition.field.toSoqlSyntax()} ${condition.operator} ( `);
    writer.scoped([...address, { subquery: true }], () =>
      writeQuery(writer, condition.query, [...address, { subquery: true }], indent + 2)
    );
    writer.write(' )');
  };
  if (emitSpan) writer.scoped(address, writeLeaf);
  else writeLeaf();
};

const writeSelectExpression = (
  writer: Writer,
  expression: SelectExpression,
  address: ScopeAddress,
  indent: number
): void => {
  writer.scoped(address, () => {
    if (!isSubquerySelection(expression)) {
      writer.write(expression.toSoqlSyntax());
      return;
    }
    writer.scoped([...address, { subquery: true }], () => {
      writer.write('(\n');
      writeQuery(writer, expression.query, [...address, { subquery: true }], indent + 2);
      if (writer.text.endsWith('\n')) writer.text = writer.text.slice(0, -1);
      writer.write(`\n${' '.repeat(indent)})`);
    });
  });
};

const writeQuery = (writer: Writer, query: Query, base: ScopeAddress, indent: number): void => {
  const padding = ' '.repeat(indent);
  const select = query.select;
  if (select && isSelectExprs(select)) {
    const address = [...base, { clause: 'select' }] as const;
    writer.write(`${padding}SELECT\n`);
    writer.scoped(address, () => {
      select.selectExpressions.forEach((expression, index) => {
        writer.write(`${' '.repeat(indent + 2)}`);
        writeSelectExpression(writer, expression, [...address, { selectItem: index }], indent + 2);
        writer.write(index === select.selectExpressions.length - 1 ? '' : ',');
        writer.write('\n');
      });
    });
  } else if (query.select) {
    writer.write(`${padding}${query.select.toSoqlSyntax()}\n`);
  }
  if (query.from)
    writer.scoped([...base, { clause: 'from' }], () => writer.write(`${padding}${query.from!.toSoqlSyntax()}\n`));
  if (query.where) {
    const where = query.where;
    const address = [...base, { clause: 'where' }] as const;
    writer.scoped(address, () => {
      writer.write(`${padding}WHERE `);
      writeCondition(writer, where.condition, address, indent + 2, false);
      writer.write('\n');
    });
  }
  if (query.with) writer.write(`${padding}${query.with.toSoqlSyntax()}\n`);
  if (query.groupBy) writer.write(`${padding}${query.groupBy.toSoqlSyntax()}\n`);
  if (query.orderBy)
    writer.scoped([...base, { clause: 'orderBy' }], () => writer.write(`${padding}${query.orderBy!.toSoqlSyntax()}\n`));
  if (query.limit)
    writer.scoped([...base, { clause: 'limit' }], () => writer.write(`${padding}${query.limit!.toSoqlSyntax()}\n`));
  if (query.offset) writer.write(`${padding}${query.offset.toSoqlSyntax()}\n`);
  if (query.bind) writer.write(`${padding}${query.bind.toSoqlSyntax()}\n`);
  if (query.recordTrackingType) writer.write(`${padding}${query.recordTrackingType.toSoqlSyntax()}\n`);
  if (query.update) writer.write(`${padding}${query.update.toSoqlSyntax()}\n`);
  if (query.allRows) writer.write(`${padding}ALL ROWS\n`);
};

/** Canonical, scope-aligned SOQL text plus model-owned address ranges for navigation. */
export const serializeScopeFormattedQuery = (query: Query): ScopeFormattedQuery => {
  const writer = makeWriter();
  writer.scoped([], () => writeQuery(writer, query, [], 0));
  return { text: writer.text.trimEnd(), spans: writer.spans };
};

/**
 * The address of the smallest scope span whose range contains `offset`, or `undefined`
 * when no span contains it. The UI resolves a click's character offset through this so
 * it never classifies SOQL itself. Ties on size prefer the more deeply nested scope.
 */
export const scopeAddressAtOffset = (spans: readonly ScopeSpan[], offset: number): ScopeAddress | undefined =>
  spans
    .filter(span => span.range.start <= offset && offset <= span.range.end)
    .reduce<
      ScopeSpan | undefined
    >((smallest, span) => (smallest === undefined || span.range.end - span.range.start < smallest.range.end - smallest.range.start || (span.range.end - span.range.start === smallest.range.end - smallest.range.start && span.address.length > smallest.address.length) ? span : smallest), undefined)
    ?.address;
