/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type ErrorType } from '../../../src/model/model';
import {
  REASON_UNMODELED_ALIAS,
  REASON_UNMODELED_BIND,
  REASON_UNMODELED_FUNCTIONREFERENCE,
  REASON_UNMODELED_GROUPBY,
  REASON_UNMODELED_OFFSET,
  REASON_UNMODELED_RECORDTRACKING,
  REASON_UNMODELED_SEMIJOIN,
  REASON_UNMODELED_TYPEOF,
  REASON_UNMODELED_UPDATE,
  REASON_UNMODELED_USING,
  REASON_UNMODELED_WITH,
  REASON_UNMODELED_AS,
  REASON_UNMODELED_CALCULATEDCONDITION,
  REASON_UNMODELED_COMPLEXGROUP,
  REASON_UNMODELED_DISTANCECONDITION,
  REASON_UNMODELED_INSEMIJOINCONDITION
} from '../../../src/model/unmodeled';
import { deserialize } from '../../../src/serialization/deserializer';
import { ModelSerializer } from '../../../src/serialization/serializer';

const testQueryModel = {
  select: {
    kind: 'selectExprs',
    selectExpressions: [
      { kind: 'fieldSelection', field: { kind: 'fieldRef', fieldName: 'field1' } },
      { kind: 'fieldSelection', field: { kind: 'fieldRef', fieldName: 'field2' } },
      {
        kind: 'fieldSelection',
        field: { kind: 'fieldRef', fieldName: 'field3' },
        alias: { kind: 'unmodeled', unmodeledSyntax: 'alias3', reason: REASON_UNMODELED_ALIAS }
      },
      { kind: 'unmodeled', unmodeledSyntax: 'COUNT(fieldZ)', reason: REASON_UNMODELED_FUNCTIONREFERENCE },
      { kind: 'unmodeled', unmodeledSyntax: '(SELECT fieldA FROM objectA)', reason: REASON_UNMODELED_SEMIJOIN },
      {
        kind: 'unmodeled',
        unmodeledSyntax: 'TYPEOF obj WHEN typeX THEN fieldX ELSE fieldY END',
        reason: REASON_UNMODELED_TYPEOF
      }
    ]
  },
  from: { sobjectName: 'object1' },
  where: {
    condition: {
      kind: 'fieldCompare',
      field: { kind: 'fieldRef', fieldName: 'field1' },
      operator: '=',
      compareValue: { kind: 'literal', type: 'NUMBER', value: '5' }
    }
  },
  with: { unmodeledSyntax: 'WITH DATA CATEGORY cat__c AT val__c', reason: REASON_UNMODELED_WITH },
  groupBy: { unmodeledSyntax: 'GROUP BY field1', reason: REASON_UNMODELED_GROUPBY },
  orderBy: {
    orderByExpressions: [
      {
        field: { kind: 'fieldRef', fieldName: 'field2' },
        order: 'DESC',
        nullsOrder: 'NULLS LAST'
      },
      { field: { kind: 'fieldRef', fieldName: 'field1' } }
    ]
  },
  limit: { limit: 20 },
  offset: { unmodeledSyntax: 'OFFSET 2', reason: REASON_UNMODELED_OFFSET },
  bind: { unmodeledSyntax: 'BIND field1 = 5', reason: REASON_UNMODELED_BIND },
  recordTrackingType: { unmodeledSyntax: 'FOR VIEW', reason: REASON_UNMODELED_RECORDTRACKING },
  update: { unmodeledSyntax: 'UPDATE TRACKING', reason: REASON_UNMODELED_UPDATE },
  errors: []
};

const fromWithUnmodeledSyntax = {
  sobjectName: 'object1',
  as: { kind: 'unmodeled', unmodeledSyntax: 'AS objectAs', reason: REASON_UNMODELED_AS },
  using: { kind: 'unmodeled', unmodeledSyntax: 'USING SCOPE everything', reason: REASON_UNMODELED_USING }
};

const selectCount = { kind: 'selectCount' };

const limitZero = { limit: 0 };

const literalTrue = { kind: 'literal', type: 'BOOLEAN', value: 'TRUE' };
const literalFalse = { kind: 'literal', type: 'BOOLEAN', value: 'FALSE' };
const literalCurrency = { kind: 'literal', type: 'CURRENCY', value: 'USD1000' };
const literalDate = { kind: 'literal', type: 'DATE', value: '2020-11-11' };
const literalNull = { kind: 'literal', type: 'NULL', value: 'null' };
const literalNumber = { kind: 'literal', type: 'NUMBER', value: '5' };
const literalString = { kind: 'literal', type: 'STRING', value: "'HelloWorld'" };

const field = { kind: 'fieldRef', fieldName: 'field' };

const conditionFieldCompare = {
  kind: 'fieldCompare',
  field,
  operator: '=',
  compareValue: literalNumber
};
const conditionLike = { kind: 'fieldCompare', field, operator: 'LIKE', compareValue: literalString };
const conditionInList = {
  kind: 'inList',
  field,
  operator: 'IN',
  values: [literalString, { ...literalString, value: "'other value'" }]
};
const conditionIncludes = {
  kind: 'includes',
  field,
  operator: 'INCLUDES',
  values: [literalString, { ...literalString, value: "'other value'" }]
};
const conditionAndOr = {
  kind: 'andOr',
  leftCondition: conditionFieldCompare,
  andOr: 'AND',
  rightCondition: conditionLike
};
const conditionNested = { kind: 'nested', condition: conditionFieldCompare };
const conditionNot = { kind: 'unmodeled', unmodeledSyntax: 'NOT field = 5', reason: REASON_UNMODELED_COMPLEXGROUP };
const conditionComplex = {
  kind: 'unmodeled',
  unmodeledSyntax: "field = 5 AND (field like 'A%' OR field like 'B%')",
  reason: REASON_UNMODELED_COMPLEXGROUP
};
const conditionCalculated = {
  kind: 'unmodeled',
  unmodeledSyntax: 'A + B > 10',
  reason: REASON_UNMODELED_CALCULATEDCONDITION
};
const conditionDistance = {
  kind: 'unmodeled',
  unmodeledSyntax: "DISTANCE(field,GEOLOCATION(37,122),'mi') < 100",
  reason: REASON_UNMODELED_DISTANCECONDITION
};
const conditionSemiJoin = {
  kind: 'unmodeled',
  unmodeledSyntax: 'field IN (SELECT A FROM B)',
  reason: REASON_UNMODELED_INSEMIJOINCONDITION
};

describe('deserialize should', () => {
  it('model supported syntax as query objects', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0], testQueryModel.select.selectExpressions[1]]
      },
      from: testQueryModel.from,
      errors: testQueryModel.errors
    };
    const actual = deserialize('SELECT field1, field2 FROM object1');
    expect(actual).toEqual(expected);
  });

  it('model AS and USING FROM syntax as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0], testQueryModel.select.selectExpressions[1]]
      },
      from: fromWithUnmodeledSyntax,
      errors: testQueryModel.errors
    };
    const actual = deserialize('SELECT field1, field2 FROM object1 AS objectAs USING SCOPE everything');
    expect(actual).toEqual(expected);
  });

  it('model functions, inner queries, TYPEOF, and aliases in SELECT clause as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [
          testQueryModel.select.selectExpressions[0],
          testQueryModel.select.selectExpressions[1],
          testQueryModel.select.selectExpressions[2],
          testQueryModel.select.selectExpressions[3],
          testQueryModel.select.selectExpressions[4],
          testQueryModel.select.selectExpressions[5]
        ]
      },
      from: testQueryModel.from,
      errors: testQueryModel.errors
    };
    const actual = deserialize(
      'SELECT field1, field2, field3 alias3, COUNT(fieldZ), (SELECT fieldA FROM objectA), TYPEOF obj WHEN typeX THEN fieldX ELSE fieldY END FROM object1'
    );
    expect(actual).toEqual(expected);
  });

  it('identify SELECT COUNT() clause', () => {
    const expected = {
      select: selectCount,
      from: testQueryModel.from,
      errors: testQueryModel.errors
    };
    const actual = deserialize('SELECT COUNT() FROM object1');
    expect(actual).toEqual(expected);
  });

  it('model all unmodeled clauses as unmodeled syntax', () => {
    const expected = testQueryModel;
    const actual = deserialize(
      'SELECT field1, field2, field3 alias3, COUNT(fieldZ), (SELECT fieldA FROM objectA), TYPEOF obj WHEN typeX THEN fieldX ELSE fieldY END FROM object1 ' +
        'WHERE field1 = 5 WITH DATA CATEGORY cat__c AT val__c GROUP BY field1 ORDER BY field2 DESC NULLS LAST, field1 LIMIT 20 OFFSET 2 BIND field1 = 5 FOR VIEW UPDATE TRACKING'
    );
    expect(actual).toMatchObject(expected);
  });

  it('model parse errors with partial parse results as ModelErrors within query', () => {
    const expectedErrors = 1;
    const model = deserialize('SELECT FROM object1');
    expect(model.errors).toBeDefined();
    expect(model.errors?.length).toEqual(expectedErrors);
  });

  it('identify no selections error', () => {
    expectError('SELECT FROM object1', 'NOSELECTIONS');
  });

  it('identify no SELECT clause error', () => {
    expectError('FROM object1', 'NOSELECT');
  });

  it('identify incomplete FROM clause error', () => {
    expectError('SELECT A FROM ', 'INCOMPLETEFROM');
  });

  it('identify no FROM clause error', () => {
    expectError('SELECT A', 'NOFROM');
  });

  it('identify empty statement error', () => {
    expectError('', 'EMPTY');
  });

  it('identify incomplete LIMIT clause error when number missing', () => {
    expectError('SELECT A FROM B LIMIT', 'INCOMPLETELIMIT');
  });

  it('identify incomplete LIMIT clause error when value is not a number', () => {
    expectError('SELECT A FROM B LIMIT X', 'INCOMPLETELIMIT');
  });

  it('mark follow-on parser recovery errors while preserving independent errors', () => {
    const cases = [
      ['SELECT field1 FROM object1 WHERE field IN', ['NOCOMPAREVALUE', 'UNKNOWN'], [false, true]],
      ["SELECT field1 FROM object1 WHERE field LIK 'foo'", ['UNRECOGNIZEDCOMPAREOPERATOR', 'UNKNOWN'], [false, true]],
      ['SELECT A FROM B LIMIT X', ['INCOMPLETELIMIT'], [false]],
      ['SELECT field1 FROM object1 WHERE field = foo', ['UNRECOGNIZEDCOMPAREVALUE', 'UNEXPECTEDEOF'], [false, true]]
    ] as const;

    for (const [query, types, recoveryFlags] of cases) {
      const errors = deserialize(query).errors ?? [];
      expect(errors.map(error => error.type)).toEqual(types);
      expect(errors.map(error => error.isSecondaryRecovery ?? false)).toEqual(recoveryFlags);
    }

    const independentErrors = deserialize('SELECT A FROM B LIMIT X OFFSET Y').errors ?? [];
    expect(independentErrors.map(error => error.type)).toEqual(['INCOMPLETELIMIT', 'UNKNOWN']);
    expect(independentErrors.map(error => error.isSecondaryRecovery ?? false)).toEqual([false, false]);
  });

  it('identify LIMIT 0 as valid limit clause', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      limit: limitZero,
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 LIMIT 0');
    expect(actual).toEqual(expected);
  });

  it('identify string literals in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalString }
      },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field = 'HelloWorld'");
    expect(actual).toEqual(expected);
  });

  it('identify date literals in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalDate }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = 2020-11-11');
    expect(actual).toEqual(expected);
  });

  it.each(['YESTERDAY', 'LAST_N_DAYS:7'])('identify %s date formula in condition', formula => {
    const actual = deserialize(`SELECT field1 FROM object1 WHERE field = ${formula}`);
    expect(actual.where?.condition).toMatchObject({
      ...conditionFieldCompare,
      compareValue: { kind: 'literal', type: 'DATE', value: formula }
    });
    expect(actual.errors).toEqual([]);
  });

  it('identify TRUE literal in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalTrue }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = TRUE');
    expect(actual).toEqual(expected);
  });

  it('identify FALSE literal in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalFalse }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = FALSE');
    expect(actual).toEqual(expected);
  });

  it('identify number literals in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalNumber }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = 5');
    expect(actual).toEqual(expected);
  });

  it('identify null literals in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalNull }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = null');
    expect(actual).toEqual(expected);
  });

  it('identify currency literals in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: {
        condition: { ...conditionFieldCompare, compareValue: literalCurrency }
      },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = USD1000');
    expect(actual).toEqual(expected);
  });

  it('identify = operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '=' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field = 5');
    expect(actual).toEqual(expected);
  });

  it('identify != operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '!=' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field != 5');
    expect(actual).toEqual(expected);
  });

  it('identify <> operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '<>' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field <> 5');
    expect(actual).toEqual(expected);
  });

  it('identify < operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '<' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field < 5');
    expect(actual).toEqual(expected);
  });

  it('identify > operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '>' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field > 5');
    expect(actual).toEqual(expected);
  });

  it('identify <= operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '<=' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field <= 5');
    expect(actual).toEqual(expected);
  });

  it('identify >= operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionFieldCompare, operator: '>=' } },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field >= 5');
    expect(actual).toEqual(expected);
  });

  it('identify LIKE operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionLike },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field LIKE 'HelloWorld'");
    expect(actual).toEqual(expected);
  });

  it('identify INCLUDES operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionIncludes, operator: 'INCLUDES' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field INCLUDES ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify EXCLUDES operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionIncludes, operator: 'EXCLUDES' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field EXCLUDES ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify IN operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionInList, operator: 'IN' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field IN ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify NOT IN operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionInList, operator: 'NOT IN' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field NOT IN ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify includes condition as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionIncludes },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field INCLUDES ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify in-list condition as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionInList },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field IN ( 'HelloWorld', 'other value' )");
    expect(actual).toEqual(expected);
  });

  it('identify calculated condition as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionCalculated },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE A + B > 10');
    expect(actual).toEqual(expected);
  });

  it('identify distance condition as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionDistance },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE DISTANCE(field,GEOLOCATION(37,122),'mi') < 100");
    expect(actual).toEqual(expected);
  });

  it('identify IN semi-join condition as unmodeled syntax', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionSemiJoin },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE field IN (SELECT A FROM B)');
    expect(actual).toEqual(expected);
  });

  it('identify NOT condition as unmodeled', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionNot },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE NOT field = 5');
    expect(actual).toEqual(expected);
  });

  it('identify complex condition as unmodeled', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionComplex },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field = 5 AND (field like 'A%' OR field like 'B%')");
    expect(actual).toEqual(expected);
  });

  it('identify AND operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionAndOr, andOr: 'AND' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field = 5 AND field LIKE 'HelloWorld'");
    expect(actual).toEqual(expected);
  });

  it('identify OR operator in condition', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: { ...conditionAndOr, andOr: 'OR' } },
      errors: []
    };
    const actual = deserialize("SELECT field1 FROM object1 WHERE field = 5 OR field LIKE 'HelloWorld'");
    expect(actual).toEqual(expected);
  });

  it('identify nested conditions', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      where: { condition: conditionNested },
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 WHERE ( field = 5 )');
    expect(actual).toEqual(expected);
  });

  it('identify empty WHERE', () => {
    expectError('SELECT field1 FROM object1 WHERE', 'EMPTYWHERE');
  });

  it('identify incomplete nested WHERE condition', () => {
    expectError('SELECT field1 FROM object1 WHERE ( field = 5', 'INCOMPLETENESTEDCONDITION');
  });

  it('identify incomplete AND/OR condition', () => {
    expectError('SELECT field1 FROM object1 WHERE field = 5 AND', 'INCOMPLETEANDORCONDITION');
    expectError('SELECT field1 FROM object1 WHERE OR field = 5', 'INCOMPLETEANDORCONDITION');
  });

  it('identify incomplete NOT condition', () => {
    expectError('SELECT field1 FROM object1 WHERE NOT', 'INCOMPLETENOTCONDITION');
  });

  it('identify unrecognized literal value in condition', () => {
    expectError('SELECT field1 FROM object1 WHERE field = foo', ['UNRECOGNIZEDCOMPAREVALUE', 'UNEXPECTEDEOF']);
    expectError('SELECT field1 FROM object1 WHERE field LIKE foo', ['UNRECOGNIZEDCOMPAREVALUE', 'UNEXPECTEDEOF']);
    expectError('SELECT field1 FROM object1 WHERE field IN ( foo )', 'UNRECOGNIZEDCOMPAREVALUE');
    expectError('SELECT field1 FROM object1 WHERE field INCLUDES ( foo )', 'UNRECOGNIZEDCOMPAREVALUE');
  });

  it('identify unrecognized compare operator in condition', () => {
    expectError("SELECT field1 FROM object1 WHERE field LIK 'foo'", ['UNRECOGNIZEDCOMPAREOPERATOR', 'UNKNOWN']);
  });

  it('identify unrecognized compare field in condition', () => {
    expectError('SELECT field1 FROM object1 WHERE 5 = 5', 'UNRECOGNIZEDCOMPAREFIELD');
  });

  it('identify missing compare value in condition', () => {
    expectError('SELECT field1 FROM object1 WHERE field =', 'NOCOMPAREVALUE');
    expectError('SELECT field1 FROM object1 WHERE field LIKE', 'NOCOMPAREVALUE');
    expectError('SELECT field1 FROM object1 WHERE field IN', ['NOCOMPAREVALUE', 'UNKNOWN']);
    expectError('SELECT field1 FROM object1 WHERE field INCLUDES', 'NOCOMPAREVALUE');
  });

  it('identify missing compare operator in condition', () => {
    expectError('SELECT field1 FROM object1 WHERE field', 'NOCOMPAREOPERATOR');
  });

  it('identify incomplete multi-value list', () => {
    expectError('SELECT field1 FROM object1 WHERE field IN (', ['INCOMPLETEMULTIVALUELIST', 'UNKNOWN']);
    expectError("SELECT field1 FROM object1 WHERE field IN ( 'foo'", 'INCOMPLETEMULTIVALUELIST');
    expectError("SELECT field1 FROM object1 WHERE field IN ( 'foo',", 'INCOMPLETEMULTIVALUELIST');
    expectError("SELECT field1 FROM object1 WHERE field IN ( 'foo', )", 'INCOMPLETEMULTIVALUELIST');
    expectError('SELECT field1 FROM object1 WHERE field INCLUDES (', 'INCOMPLETEMULTIVALUELIST');
    expectError("SELECT field1 FROM object1 WHERE field INCLUDES ( 'foo'", 'INCOMPLETEMULTIVALUELIST');
    expectError("SELECT field1 FROM object1 WHERE field INCLUDES ( 'foo',", 'INCOMPLETEMULTIVALUELIST');
    expectError("SELECT field1 FROM object1 WHERE field INCLUDES ( 'foo', )", 'INCOMPLETEMULTIVALUELIST');
  });

  it('Identify comments at the top of the file', () => {
    const expected = {
      headerComments: {
        text: '// This is a comment on line 1\n// This is a comment on line 2\n'
      },
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      errors: []
    };
    const actual = deserialize(
      '// This is a comment on line 1\n// This is a comment on line 2\nSELECT field1 FROM object1'
    );
    expect(actual).toEqual(expected);
  });

  it('Identify comments at the top of the file, with parse errors', () => {
    const expected = {
      headerComments: {
        text: '// This is a comment on line 1\n// This is a comment on line 2\n'
      }
    };
    const actual = deserialize('// This is a comment on line 1\n// This is a comment on line 2\nSELECT FROM object1');

    expect(actual.errors).toBeDefined();
    expect(actual.errors?.length).toBe(1);
    expect(actual.errors?.[0].lineNumber).toBe(3);
    expect(actual.headerComments).toEqual(expected.headerComments);
  });

  it('parse trailing ALL ROWS as allRows flag without parse errors', () => {
    const expected = {
      select: {
        kind: 'selectExprs',
        selectExpressions: [testQueryModel.select.selectExpressions[0]]
      },
      from: testQueryModel.from,
      allRows: true,
      errors: []
    };
    const actual = deserialize('SELECT field1 FROM object1 ALL ROWS');
    expect(actual).toEqual(expected);
  });

  it('leave allRows falsy when ALL ROWS is absent', () => {
    const actual = deserialize('SELECT field1 FROM object1');
    expect(actual.allRows).toBeFalsy();
  });

  it('identify unexpected end of file', () => {
    expectError("SELECT field1 FROM obejct1 WHERE field = '", 'UNEXPECTEDEOF');
    expectError('SELECT field1 FROM object1 GROUP BY', 'UNEXPECTEDEOF');
  });

  const expectError = (query: string, expectedTypes: ErrorType | ErrorType[]): void => {
    const model = deserialize(query);
    expect(model.errors?.map(error => error.type)).toEqual(
      Array.isArray(expectedTypes) ? expectedTypes : [expectedTypes]
    );
  };
});

describe('deserialize with preserveComplexWhereGroups should', () => {
  const likeA = { kind: 'fieldCompare', field, operator: 'LIKE', compareValue: { ...literalString, value: "'A%'" } };
  const likeB = { kind: 'fieldCompare', field, operator: 'LIKE', compareValue: { ...literalString, value: "'B%'" } };

  it('keep a NOT condition as a typed tree instead of unmodeled', () => {
    const actual = deserialize('SELECT field1 FROM object1 WHERE NOT field = 5', {
      preserveComplexWhereGroups: true
    });
    expect(actual.where?.condition).toEqual({ kind: 'not', condition: conditionFieldCompare });
  });

  it('keep a mixed AND/OR group with parentheses as a typed tree', () => {
    const actual = deserialize("SELECT field1 FROM object1 WHERE field = 5 AND (field like 'A%' OR field like 'B%')", {
      preserveComplexWhereGroups: true
    });
    expect(actual.where?.condition).toEqual({
      kind: 'andOr',
      leftCondition: conditionFieldCompare,
      andOr: 'AND',
      rightCondition: {
        kind: 'nested',
        condition: { kind: 'andOr', leftCondition: likeA, andOr: 'OR', rightCondition: likeB }
      }
    });
  });

  it('round-trip complex WHERE clauses without loss', () => {
    const soqlStatements = [
      'SELECT field1 FROM object1 WHERE NOT field = 5',
      "SELECT field1 FROM object1 WHERE field = 5 AND (field like 'A%' OR field like 'B%')"
    ];
    soqlStatements.forEach(soql => {
      const first = deserialize(soql, { preserveComplexWhereGroups: true });
      const serialized = new ModelSerializer(first).serialize();
      const second = deserialize(serialized, { preserveComplexWhereGroups: true });
      expect(second.where?.condition).toEqual(first.where?.condition);
    });
  });

  it('leave genuinely unsupported leaf conditions as unmodeled', () => {
    const actual = deserialize('SELECT field1 FROM object1 WHERE field IN (SELECT A FROM B)', {
      preserveComplexWhereGroups: true
    });
    expect(actual.where?.condition).toEqual(conditionSemiJoin);
  });
});

describe('deserialize with preserveNestedSelectExpressions should', () => {
  it('keep a SELECT subquery as a typed nested query', () => {
    const actual = deserialize("SELECT Id, (SELECT Name FROM Contacts WHERE LastName = 'Hale') FROM Account", {
      preserveNestedSelectExpressions: true
    });
    expect(actual.select).toEqual({
      kind: 'selectExprs',
      selectExpressions: [
        { kind: 'fieldSelection', field: { kind: 'fieldRef', fieldName: 'Id' } },
        {
          kind: 'subquery',
          query: {
            select: {
              kind: 'selectExprs',
              selectExpressions: [{ kind: 'fieldSelection', field: { kind: 'fieldRef', fieldName: 'Name' } }]
            },
            from: { sobjectName: 'Contacts' },
            where: {
              condition: {
                kind: 'fieldCompare',
                field: { kind: 'fieldRef', fieldName: 'LastName' },
                operator: '=',
                compareValue: { kind: 'literal', type: 'STRING', value: "'Hale'" }
              }
            }
          }
        }
      ]
    });
  });

  it('keep a WHERE IN subquery as a typed nested query', () => {
    const actual = deserialize(
      "SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact WHERE Email LIKE '%@example.com')",
      {
        preserveNestedSelectExpressions: true
      }
    );
    expect(actual.where?.condition).toEqual({
      kind: 'inSubquery',
      field: { kind: 'fieldRef', fieldName: 'Id' },
      operator: 'IN',
      query: {
        select: {
          kind: 'selectExprs',
          selectExpressions: [{ kind: 'fieldSelection', field: { kind: 'fieldRef', fieldName: 'AccountId' } }]
        },
        from: { sobjectName: 'Contact' },
        where: {
          condition: {
            kind: 'fieldCompare',
            field: { kind: 'fieldRef', fieldName: 'Email' },
            operator: 'LIKE',
            compareValue: { kind: 'literal', type: 'STRING', value: "'%@example.com'" }
          }
        }
      }
    });
  });

  it('round-trip nested queries without loss', () => {
    const soql = 'SELECT Id, (SELECT Name FROM Contacts) FROM Account WHERE Id IN (SELECT AccountId FROM Contact)';
    const first = deserialize(soql, { preserveNestedSelectExpressions: true });
    const second = deserialize(new ModelSerializer(first).serialize(), { preserveNestedSelectExpressions: true });
    expect(second).toEqual(first);
  });

  it('keep TYPEOF branches as a typed selection and round-trip them without loss', () => {
    const soql = 'SELECT TYPEOF What WHEN Account THEN Name, Phone WHEN Opportunity THEN Amount ELSE Id END FROM Event';
    const first = deserialize(soql, { preserveNestedSelectExpressions: true });
    expect(first.select).toEqual({
      kind: 'selectExprs',
      selectExpressions: [
        {
          kind: 'typeof',
          operand: 'What',
          whens: [
            { typeName: 'Account', fields: ['Name', 'Phone'] },
            { typeName: 'Opportunity', fields: ['Amount'] }
          ],
          elseFields: ['Id']
        }
      ]
    });
    const second = deserialize(new ModelSerializer(first).serialize(), { preserveNestedSelectExpressions: true });
    expect(second).toEqual(first);
  });
});
