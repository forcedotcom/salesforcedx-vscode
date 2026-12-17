/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  ConditionOperator,
  FieldCompareConditionImpl,
  FieldRefImpl,
  FieldSelectionImpl,
  FromImpl,
  LiteralImpl,
  SelectExprsImpl,
  SoqlScopes,
  type Scope
} from '../../../src';
import { deserialize } from '../../../src/serialization/deserializer';

const kindsAt = (scopes: readonly Scope[]): string[] => scopes.map(scope => scope.kind);

describe('SoqlScopes', () => {
  it('addresses a subquery in the middle of the field list without shifting sibling indexes', () => {
    const query = deserialize('SELECT Id, (SELECT Id FROM Case), Name FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const scopes = SoqlScopes.collectScopes(query);

    expect(scopes[0]).toEqual({ address: [], kind: 'query' });

    const selectItems = SoqlScopes.childScopes(query, [{ clause: 'select' }]).filter(
      scope => scope.kind === 'selectItem'
    );
    expect(selectItems).toHaveLength(3);

    const subquery = scopes.find(scope => scope.kind === 'query' && scope.address.length === 3);
    expect(subquery?.address).toEqual([{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]);

    const nameItem = selectItems[2];
    expect(nameItem.address).toEqual([{ clause: 'select' }, { selectItem: 2 }]);

    const innerFrom = scopes.find(
      scope => scope.kind === 'from' && scope.address.length === 4 && 'subquery' in scope.address[2]
    );
    expect(innerFrom).toBeDefined();

    expect(SoqlScopes.parentAddress(subquery!.address)).toEqual([{ clause: 'select' }, { selectItem: 1 }]);

    const resolution = SoqlScopes.resolve(query, subquery!.address);
    expect(resolution?.scope).toEqual(subquery);
    expect(resolution?.target).toBe(resolution?.query);
    expect(resolution?.query.from?.sobjectName).toBe('Case');
    expect(SoqlScopes.resolve(query, [])?.target).toBe(query);
  });

  it('models a flat conjunction group with its members', () => {
    const query = deserialize("SELECT Id FROM Account WHERE Name = 'A' AND Industry = 'Tech'", {
      preserveComplexWhereGroups: true
    });
    const where = SoqlScopes.collectScopes(query).filter(scope => {
      const firstSegment = scope.address[0];
      return firstSegment !== undefined && 'clause' in firstSegment && firstSegment.clause === 'where';
    });
    expect(kindsAt(where)).toEqual(['conjunctionGroup', 'condition', 'condition']);
    expect(where[0].conjunction).toBe('AND');
  });

  it('marks an explicit parenthesized OR group nested under an AND group', () => {
    const query = deserialize("SELECT Id FROM Account WHERE Name = 'A' AND (Industry = 'Tech' OR Industry = 'Media')", {
      preserveComplexWhereGroups: true
    });
    const scopes = SoqlScopes.collectScopes(query);
    const groups = scopes.filter(scope => scope.kind === 'conjunctionGroup');
    expect(groups).toHaveLength(2);
    expect(groups[0].conjunction).toBe('AND');
    expect(groups[1].conjunction).toBe('OR');
    expect(groups[1].parenthesized).toBe(true);

    const nestedGroup = SoqlScopes.resolve(query, groups[1].address);
    expect(nestedGroup?.target.kind).toBe('andOr');
    expect(nestedGroup?.scope.conjunction).toBe('OR');
  });

  it('finds the nearest structured editor container for focused scopes', () => {
    const query = deserialize(
      "SELECT Id, (SELECT Id FROM Case) FROM Account WHERE Name = 'A' AND (Industry = 'Tech' OR Industry = 'Media')",
      { preserveComplexWhereGroups: true, preserveNestedSelectExpressions: true }
    );

    expect(SoqlScopes.editableContainer(query, [{ clause: 'select' }, { selectItem: 0 }])).toMatchObject({
      address: [{ clause: 'select' }],
      kind: 'fieldList'
    });
    expect(
      SoqlScopes.editableContainer(query, [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }])
    ).toMatchObject({
      address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'select' }],
      kind: 'fieldList'
    });
    expect(SoqlScopes.editableContainer(query, [{ clause: 'where' }, { member: 1 }, { member: 0 }])).toMatchObject({
      address: [{ clause: 'where' }, { member: 1 }],
      kind: 'conjunctionGroup'
    });
    expect(SoqlScopes.editableContainer(query, [{ clause: 'from' }])).toMatchObject({
      address: [{ clause: 'from' }],
      kind: 'from'
    });
  });

  it('uses a lone condition as its own editable container', () => {
    const query = deserialize("SELECT Id FROM Account WHERE Name = 'A'", { preserveComplexWhereGroups: true });
    expect(SoqlScopes.editableContainer(query, [{ clause: 'where' }])).toMatchObject({
      address: [{ clause: 'where' }],
      kind: 'condition'
    });
  });

  it('replaces a nested query without changing its parent query', () => {
    const query = deserialize('SELECT Id, (SELECT Subject FROM Case) FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const replacement = deserialize('SELECT Id, Status FROM Case');
    const updated = SoqlScopes.replaceQuery(
      query,
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      replacement
    );

    expect(updated?.toSoqlSyntax()).toContain('SELECT Id, ( SELECT Id, Status');
    expect(updated?.toSoqlSyntax()).toContain('FROM Case )');
    expect(updated?.toSoqlSyntax()).toContain('FROM Account');
    expect(query.toSoqlSyntax()).toContain('SELECT Id, ( SELECT Subject');
    expect(query.toSoqlSyntax()).not.toContain('Status');
  });

  it('replaces a WHERE semi-join query without changing its outer condition', () => {
    const query = deserialize('SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact)', {
      preserveNestedSelectExpressions: true
    });
    const updated = SoqlScopes.replaceQuery(
      query,
      [{ clause: 'where' }, { subquery: true }],
      deserialize('SELECT AccountId FROM Contact WHERE IsDeleted = false')
    );

    expect(updated?.toSoqlSyntax()).toContain('Id IN ( SELECT AccountId');
    expect(updated?.toSoqlSyntax()).toContain('WHERE IsDeleted = false');
  });

  it('replaces fields at a nested query scope without changing its other clauses', () => {
    const query = deserialize("SELECT Id, (SELECT Subject FROM Case WHERE Status = 'New') FROM Account", {
      preserveNestedSelectExpressions: true
    });
    const updated = SoqlScopes.replaceSelect(
      query,
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      new SelectExprsImpl([
        new FieldSelectionImpl(new FieldRefImpl('Id')),
        new FieldSelectionImpl(new FieldRefImpl('Status'))
      ])
    );

    expect(updated?.toSoqlSyntax()).toContain('SELECT Id, ( SELECT Id, Status');
    expect(updated?.toSoqlSyntax()).toContain('FROM Case');
    expect(updated?.toSoqlSyntax()).toContain("WHERE Status = 'New' )");
    expect(updated?.toSoqlSyntax()).toContain('FROM Account');
  });

  it('retains direct subquery selections when replacing fields', () => {
    const query = deserialize('SELECT Id, (SELECT Subject FROM Cases), Name FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const fields = [new FieldSelectionImpl(new FieldRefImpl('AccountNumber'))];
    const updated = SoqlScopes.replaceFieldSelections(query, [], fields);

    expect(updated?.toSoqlSyntax()).toContain('SELECT AccountNumber, ( SELECT Subject');
    expect(updated?.toSoqlSyntax()).toContain('FROM Cases )');
    expect(updated?.toSoqlSyntax()).toContain('FROM Account');
  });

  it('retains subquery positions when fields before and after them change', () => {
    const query = deserialize('SELECT Id, (SELECT Subject FROM Cases), Name FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const fields = [
      new FieldSelectionImpl(new FieldRefImpl('AccountNumber')),
      new FieldSelectionImpl(new FieldRefImpl('Industry'))
    ];
    const updated = SoqlScopes.replaceFieldSelections(query, [], fields);

    expect(updated?.toSoqlSyntax()).toContain('SELECT AccountNumber, ( SELECT Subject');
    expect(updated?.toSoqlSyntax()).toContain('FROM Cases ), Industry');
  });

  it('appends a child subquery with Id as its initial field', () => {
    const query = deserialize('SELECT Id FROM Account');
    const updated = SoqlScopes.appendSubquery(query, [], 'Cases');

    expect(updated?.toSoqlSyntax()).toContain('SELECT Id, ( SELECT Id');
    expect(updated?.toSoqlSyntax()).toContain('FROM Cases )');
    expect(SoqlScopes.collectScopes(updated!).some(scope => scope.kind === 'query' && scope.address.length === 3)).toBe(
      true
    );
  });

  it('does not append a child subquery to a semi-join query scope', () => {
    const query = deserialize('SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact)', {
      preserveNestedSelectExpressions: true
    });
    const semiJoinAddress = [{ clause: 'where' as const }, { subquery: true }];

    expect(SoqlScopes.canAppendSubquery(query, semiJoinAddress)).toBe(false);
    expect(SoqlScopes.appendSubquery(query, semiJoinAddress, 'Cases')).toBeUndefined();
  });

  it('removes a selected subquery while retaining the parent query and its other selections', () => {
    const query = deserialize('SELECT Id, (SELECT Subject FROM Cases), Name FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const address = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const updated = SoqlScopes.removeSubquery(query, address);

    expect(SoqlScopes.canRemoveSubquery(query, address)).toBe(true);
    expect(updated?.toSoqlSyntax()).toMatch(/SELECT Id, Name\s+FROM Account/u);
    expect(updated?.toSoqlSyntax()).not.toContain('FROM Cases');
    expect(SoqlScopes.removeSubquery(query, [])).toBeUndefined();
  });

  it('identifies a selected subquery with nested child subqueries', () => {
    const query = deserialize('SELECT Id, (SELECT Id, (SELECT Subject FROM Cases) FROM Contacts) FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const parentAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const childAddress = [...parentAddress, { clause: 'select' as const }, { selectItem: 1 }, { subquery: true }];

    expect(SoqlScopes.hasChildSubqueries(query, parentAddress)).toBe(true);
    expect(SoqlScopes.hasChildSubqueries(query, childAddress)).toBe(false);
  });

  it('removes a WHERE clause only from its selected query scope', () => {
    const query = deserialize(
      "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account WHERE Name = 'Acme'",
      {
        preserveNestedSelectExpressions: true
      }
    );
    const address = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const updated = SoqlScopes.removeWhere(query, address);

    expect(SoqlScopes.canRemoveWhere(query, address)).toBe(true);
    expect(updated?.toSoqlSyntax()).toContain('FROM Cases )');
    expect(updated?.toSoqlSyntax()).not.toContain('IsClosed');
    expect(updated?.toSoqlSyntax()).toContain("WHERE Name = 'Acme'");
  });

  it('allows four nested subqueries below the root but not a fifth', () => {
    const query = deserialize(
      'SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id FROM Cases) FROM Contacts) FROM Accounts) FROM Account',
      {
        preserveNestedSelectExpressions: true
      }
    );
    const thirdNestedAddress = [
      { clause: 'select' as const },
      { selectItem: 1 },
      { subquery: true },
      { clause: 'select' as const },
      { selectItem: 1 },
      { subquery: true },
      { clause: 'select' as const },
      { selectItem: 1 },
      { subquery: true }
    ];
    expect(SoqlScopes.canAppendSubquery(query, [])).toBe(true);
    expect(SoqlScopes.canAppendSubquery(query, thirdNestedAddress)).toBe(true);
    const withFourthNestedSubquery = SoqlScopes.appendSubquery(query, thirdNestedAddress, 'CaseComments');
    const fourthNestedAddress = [
      ...thirdNestedAddress,
      { clause: 'select' as const },
      { selectItem: 1 },
      { subquery: true }
    ];
    expect(SoqlScopes.canAppendSubquery(withFourthNestedSubquery!, fourthNestedAddress)).toBe(false);
    expect(SoqlScopes.appendSubquery(withFourthNestedSubquery!, fourthNestedAddress, 'FeedComments')).toBeUndefined();
  });

  it('resets a nested query scope when replacing FROM', () => {
    const query = deserialize(
      'SELECT Id, (SELECT Subject, (SELECT Id FROM CaseComments) FROM Cases WHERE IsClosed = false ORDER BY Subject DESC LIMIT 10) FROM Account',
      { preserveNestedSelectExpressions: true }
    );
    const updated = SoqlScopes.replaceFrom(
      query,
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      new FromImpl('Opportunities')
    );

    expect(updated?.toSoqlSyntax()).toContain('SELECT Id, ( SELECT');
    expect(updated?.toSoqlSyntax()).toContain('FROM Opportunities');
    expect(updated?.toSoqlSyntax()).not.toContain('Subject');
    expect(updated?.toSoqlSyntax()).not.toContain('WHERE IsClosed = false');
    expect(updated?.toSoqlSyntax()).not.toContain('ORDER BY');
    expect(updated?.toSoqlSyntax()).not.toContain('LIMIT');
    expect(updated?.toSoqlSyntax()).not.toContain('CaseComments');
    expect(updated?.toSoqlSyntax()).toContain('FROM Account');
  });

  it('replaces WHERE and LIMIT at a nested query scope without changing its other clauses', () => {
    const query = deserialize('SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false LIMIT 10) FROM Account', {
      preserveNestedSelectExpressions: true
    });
    const replacement = deserialize("SELECT Id FROM Case WHERE Status = 'New' LIMIT 20");
    const address = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const withWhere = SoqlScopes.replaceWhere(query, address, replacement.where);
    const updated = withWhere ? SoqlScopes.replaceLimit(withWhere, address, replacement.limit) : undefined;

    expect(updated?.toSoqlSyntax()).toContain("WHERE Status = 'New'");
    expect(updated?.toSoqlSyntax()).toContain('LIMIT 20');
    expect(updated?.toSoqlSyntax()).toContain('FROM Cases');
    expect(updated?.toSoqlSyntax()).toContain('FROM Account');
  });

  it('replaces a selected conjunction group without changing its WHERE siblings', () => {
    const query = deserialize("SELECT Id FROM Account WHERE Name = 'A' AND (Industry = 'Tech' OR Industry = 'Media')", {
      preserveComplexWhereGroups: true
    });
    const address = [{ clause: 'where' }, { member: 1 }] as const;
    const selected = SoqlScopes.conditionAtAddress(query, address);
    const replacement = new FieldCompareConditionImpl(
      new FieldRefImpl('Type'),
      ConditionOperator.Equals,
      new LiteralImpl('STRING', "'Customer'")
    );
    const updated = SoqlScopes.replaceCondition(query, address, replacement);

    expect(selected?.toSoqlSyntax()).toContain("Industry = 'Tech' OR Industry = 'Media'");
    expect(updated?.toSoqlSyntax()).toContain("Name = 'A' AND Type = 'Customer'");
  });
});
