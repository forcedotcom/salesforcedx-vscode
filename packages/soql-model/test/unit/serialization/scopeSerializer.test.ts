/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { QueryImpl } from '../../../src/model/impl/queryImpl';
import { SelectExprsImpl } from '../../../src/model/impl/selectExprsImpl';
import { UnmodeledSyntaxImpl } from '../../../src/model/impl/unmodeledSyntaxImpl';
import { REASON_UNMODELED_WITH } from '../../../src/model/unmodeled';
import { deserialize, sourceScopeSpans } from '../../../src/serialization/deserializer';
import { scopeAddressAtOffset, serializeScopeFormattedQuery } from '../../../src/serialization/scopeSerializer';

const spanText = (text: string, start: number, end: number): string => text.slice(start, end);

describe('serializeScopeFormattedQuery', () => {
  it('formats an interleaved subquery and emits nested address ranges', () => {
    const query = deserialize('SELECT Id, (SELECT Id FROM Cases), Name FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const formatted = serializeScopeFormattedQuery(query);

    expect(formatted.text).toBe(`SELECT
  Id,
  (
    SELECT
      Id
    FROM Cases
  ),
  Name
FROM Account`);
    const querySpan = formatted.spans.find(span => span.address.length === 0);
    expect(querySpan).toBeDefined();
    expect(spanText(formatted.text, querySpan!.range.start, querySpan!.range.end)).toBe(formatted.text);

    const subquery = formatted.spans.find(
      span =>
        JSON.stringify(span.address) === JSON.stringify([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }])
    );
    expect(subquery).toBeDefined();
    expect(spanText(formatted.text, subquery!.range.start, subquery!.range.end)).toContain('FROM Cases');
    const subquerySpans = formatted.spans.filter(
      span =>
        JSON.stringify(span.address) === JSON.stringify([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }])
    );
    expect(subquerySpans).toHaveLength(1);
    expect(spanText(formatted.text, subquerySpans[0]!.range.start, subquerySpans[0]!.range.end).trim()).toBe(`(
    SELECT
      Id
    FROM Cases
  )`);
    expect(
      formatted.spans.some(
        span => JSON.stringify(span.address) === JSON.stringify([{ clause: 'select' }, { selectItem: 2 }])
      )
    ).toBe(true);
  });

  it('formats conjunction groups on separate lines and preserves parenthesized scope ranges', () => {
    const query = deserialize(
      "SELECT Id FROM Account WHERE Name = 'Acme' AND (Industry = 'Technology' OR Industry = 'Media')",
      {
        preserveComplexWhereGroups: true
      }
    );
    const formatted = serializeScopeFormattedQuery(query);

    expect(formatted.text).toContain(`WHERE Name = 'Acme'
  AND (Industry = 'Technology'
    OR Industry = 'Media')`);
    const nestedGroup = formatted.spans.find(
      span => JSON.stringify(span.address) === JSON.stringify([{ clause: 'where' }, { member: 1 }])
    );
    expect(nestedGroup).toBeDefined();
    expect(spanText(formatted.text, nestedGroup!.range.start, nestedGroup!.range.end)).toContain('OR Industry');
  });

  it('emits a WHERE hit span that includes the clause keyword', () => {
    const formatted = serializeScopeFormattedQuery(deserialize("SELECT Id FROM Account WHERE Name = 'Acme'"));
    const whereSpans = formatted.spans.filter(
      span => JSON.stringify(span.address) === JSON.stringify([{ clause: 'where' }])
    );

    expect(whereSpans).toHaveLength(1);
    expect(spanText(formatted.text, whereSpans[0]!.range.start, whereSpans[0]!.range.end)).toBe("WHERE Name = 'Acme'");
  });

  it('leaves SELECT to the enclosing query scope while field-list spans cover its items', () => {
    const formatted = serializeScopeFormattedQuery(deserialize('SELECT Id FROM Account'));
    const selectSpans = formatted.spans.filter(
      span => JSON.stringify(span.address) === JSON.stringify([{ clause: 'select' }])
    );

    expect(selectSpans).toHaveLength(1);
    expect(spanText(formatted.text, selectSpans[0]!.range.start, selectSpans[0]!.range.end)).toBe('  Id\n');
  });

  it('renders semi-joins directly without inspecting rendered condition text', () => {
    const formatted = serializeScopeFormattedQuery(
      deserialize("SELECT Id FROM Account WHERE Name = 'a( b' AND Id IN (SELECT AccountId FROM Contact)", {
        preserveNestedSelectExpressions: true
      })
    );

    expect(formatted.text).toContain("Name = 'a( b'");
    expect(formatted.text).toMatch(/Id IN \(\s+SELECT/u);
    expect(formatted.text).toContain('FROM Contact');
  });

  it('retains modeled clauses that do not have editable scopes', () => {
    const clause = (text: string) => new UnmodeledSyntaxImpl(text, REASON_UNMODELED_WITH);
    const formatted = serializeScopeFormattedQuery(
      new QueryImpl(
        new SelectExprsImpl([]),
        undefined,
        undefined,
        clause('WITH SECURITY_ENFORCED'),
        clause('GROUP BY Id'),
        undefined,
        undefined,
        clause('OFFSET 5'),
        clause('USING SCOPE mine'),
        clause('FOR UPDATE'),
        clause('UPDATE TRACKING')
      )
    );

    expect(formatted.text).toContain('WITH SECURITY_ENFORCED');
    expect(formatted.text).toContain('GROUP BY Id');
    expect(formatted.text).toContain('OFFSET 5');
    expect(formatted.text).toContain('USING SCOPE mine');
    expect(formatted.text).toContain('FOR UPDATE');
    expect(formatted.text).toContain('UPDATE TRACKING');
  });
});

describe('scopeAddressAtOffset', () => {
  const formatted = serializeScopeFormattedQuery(
    deserialize('SELECT Id, (SELECT Id FROM Cases), Name FROM Account', {
      preserveNestedSelectExpressions: true
    })
  );
  const offsetOf = (fragment: string): number => formatted.text.indexOf(fragment) + 1;

  it('resolves the smallest scope containing an offset', () => {
    const address = scopeAddressAtOffset(formatted.spans, offsetOf('FROM Cases'));
    expect(JSON.stringify(address)).toBe(
      JSON.stringify([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'from' }])
    );
  });

  it('prefers the more deeply nested scope when spans have equal ranges', () => {
    const address = scopeAddressAtOffset(formatted.spans, formatted.text.indexOf('('));
    expect(JSON.stringify(address)).toBe(JSON.stringify([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]));
  });

  it('resolves SELECT keywords to their enclosing query scopes', () => {
    const root = scopeAddressAtOffset(formatted.spans, formatted.text.indexOf('SELECT'));
    const nested = scopeAddressAtOffset(formatted.spans, formatted.text.indexOf('SELECT', 1));

    expect(root).toEqual([]);
    expect(nested).toEqual([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]);
  });

  it('resolves a top-level field item offset to that item', () => {
    const address = scopeAddressAtOffset(formatted.spans, offsetOf('Name'));
    expect(JSON.stringify(address)).toBe(JSON.stringify([{ clause: 'select' }, { selectItem: 2 }]));
  });

  it('returns undefined when no span contains the offset', () => {
    expect(scopeAddressAtOffset(formatted.spans, formatted.text.length + 10)).toBeUndefined();
    expect(scopeAddressAtOffset([], 0)).toBeUndefined();
  });
});

describe('sourceScopeSpans', () => {
  it('uses original source offsets instead of normalized serialization offsets', () => {
    const source = 'SELECT  Id, ( SELECT Id FROM Cases )  FROM Account';
    const spans = sourceScopeSpans(source);
    const subquery = spans.find(
      span =>
        JSON.stringify(span.address) === JSON.stringify([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }])
    );

    expect(subquery).toBeDefined();
    expect(spanText(source, subquery!.range.start, subquery!.range.end)).toBe('SELECT Id FROM Cases');
    expect(scopeAddressAtOffset(spans, source.indexOf('Cases'))).toEqual([
      { clause: 'select' },
      { selectItem: 1 },
      { subquery: true },
      { clause: 'from' }
    ]);
  });
});
