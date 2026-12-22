/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  SoqlBuilderServiceError,
  SoqlBuilderStateSchema,
  type SoqlBuilderAction,
  type SoqlBuilderState
} from '@salesforce/soql-builder-ui/domain';
import { SoqlBuilderService } from '@salesforce/soql-builder-ui/service';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import {
  createSoqlBuilderTelemetry,
  appendScopedSubquery,
  parseSoqlBuilderQuery,
  removeScopedSubquery,
  removeScopedWhere,
  replaceScopedFrom,
  replaceScopedFields,
  replaceScopedOrderBy,
  replaceScopedWhere,
  removeScopedWhereCondition,
  upsertScopedWhereCondition,
  serializeSoqlBuilderQuery
} from '../../../../src/soql-builder-ui/lit/soqlBuilderModelAdapter';
import { VscodeSoqlBuilderServiceLive } from '../../../../src/soql-builder-ui/lit/vscodeSoqlBuilderService';
import {
  MessageService,
  type IMessageService
} from '../../../../src/soql-builder-ui/modules/querybuilder/services/message/iMessageService';
import {
  MessageType,
  type SoqlEditorEvent
} from '../../../../src/soql-builder-ui/modules/querybuilder/services/message/soqlEditorEvent';

const accountMetadata = {
  childRelationships: [],
  custom: false,
  fields: [
    {
      aggregatable: false,
      custom: false,
      defaultValue: null,
      extraTypeInfo: null,
      filterable: true,
      groupable: true,
      inlineHelpText: null,
      label: 'Account ID',
      name: 'Id',
      nillable: false,
      picklistValues: [],
      referenceTo: [],
      relationshipName: null,
      sortable: true,
      type: 'id'
    }
  ],
  label: 'Account',
  name: 'Account',
  queryable: true
} as const;

const makeMessageHarness = (savedState?: unknown) => {
  const messages: SoqlEditorEvent[] = [];
  const states: unknown[] = [];
  let listener: ((event: SoqlEditorEvent) => void) | undefined;
  let finalized = false;
  const service: IMessageService = {
    getState: () => savedState,
    onMessage: callback => {
      listener = callback;
      return () => {
        finalized = true;
        listener = undefined;
      };
    },
    sendMessage: message => messages.push(message),
    setState: state => states.push(state)
  };

  return {
    emit: (event: SoqlEditorEvent) => listener?.(event),
    isFinalized: () => finalized,
    layer: Layer.succeed(MessageService, service),
    messages,
    states
  };
};

const runWithService = <A>(
  messageLayer: Layer.Layer<MessageService>,
  body: (service: SoqlBuilderService) => Effect.Effect<A, SoqlBuilderServiceError>
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* SoqlBuilderService.pipe(Effect.flatMap(body));
    }).pipe(Effect.provide(VscodeSoqlBuilderServiceLive.pipe(Layer.provide(messageLayer))), Effect.scoped)
  );

const lastSavedState = (states: readonly unknown[]): SoqlBuilderState =>
  Schema.decodeUnknownSync(SoqlBuilderStateSchema)(states.at(-1));

describe('VscodeSoqlBuilderService', () => {
  it('shows primary and independent parse errors without secondary recovery errors', () => {
    expect(
      parseSoqlBuilderQuery('SELECT field1 FROM object1 WHERE field IN').parseErrors.map(error => error.type)
    ).toEqual(['NOCOMPAREVALUE']);
    expect(parseSoqlBuilderQuery('SELECT A FROM B LIMIT X OFFSET Y').parseErrors.map(error => error.type)).toEqual([
      'INCOMPLETELIMIT',
      'UNKNOWN'
    ]);
  });

  it('round-trips every supported query clause through the typed model adapter', () => {
    const statement =
      "// retained comment\nSELECT Name, Id FROM Account WHERE Name = 'Acme' AND Id != NULL ORDER BY Name DESC NULLS LAST LIMIT 10 ALL ROWS";
    const parsed = parseSoqlBuilderQuery(statement);
    const restored = parseSoqlBuilderQuery(serializeSoqlBuilderQuery(parsed));

    expect(restored.headerComments).toContain('retained comment');
    expect(restored.fields).toEqual(['Name', 'Id']);
    expect(restored.where.andOr).toBe('AND');
    expect(restored.where.conditions).toHaveLength(2);
    expect(restored.orderBy).toEqual([{ field: 'Name', order: 'DESC', nulls: 'NULLS LAST' }]);
    expect(restored.limit).toEqual({ _tag: 'Valid', value: 10 });
    expect(restored.allRows).toBe(true);
  });

  it('preserves root query metadata and unmodeled ORDER BY expressions when replacing a modeled field', () => {
    const query = replaceScopedOrderBy(
      "// retained comment\nSELECT Id FROM Account ORDER BY Name, DISTANCE(Location__c, GEOLOCATION(1, 2), 'mi') ALL ROWS",
      [],
      [{ field: 'Name', order: 'DESC' }]
    );

    expect(query?.originalSoqlStatement).toContain('// retained comment');
    expect(query?.originalSoqlStatement).toContain('ALL ROWS');
    expect(query?.originalSoqlStatement).toContain('ORDER BY Name DESC, DISTANCE');
  });

  it('blocks the Lit structured editor for COUNT() until SELECT-function support is implemented', () => {
    const query = parseSoqlBuilderQuery('SELECT COUNT() FROM Account');

    expect(query.fields).toEqual([]);
    expect(query.unsupportedSyntax).toEqual([
      {
        reason: { message: 'Function expression', reasonCode: 'unmodeled:function-reference' },
        unmodeledSyntax: 'COUNT()'
      }
    ]);
  });

  it('blocks the structured editor for a semi-join until it can preserve its predicate', () => {
    const query = parseSoqlBuilderQuery('SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact)');

    expect(query.unsupportedSyntax).toEqual(
      expect.arrayContaining([
        {
          reason: { message: 'Semi-join subquery', reasonCode: 'unmodeled:in-semi-join' },
          unmodeledSyntax: 'IN (SELECT ...)'
        }
      ])
    );
  });

  it('preserves a mixed, parenthesized WHERE tree through the model adapter', () => {
    const statement = "SELECT Id FROM Account WHERE Name = 'Acme' AND (Industry = 'Technology' OR Industry = 'Media')";
    const parsed = parseSoqlBuilderQuery(statement);

    expect(parsed.where.root).toEqual({
      kind: 'andOr',
      andOr: 'AND',
      left: {
        kind: 'fieldCompare',
        field: { fieldName: 'Name', kind: 'fieldRef' },
        operator: '=',
        compareValue: { kind: 'literal', type: 'STRING', value: "'Acme'" }
      },
      right: {
        kind: 'nested',
        condition: {
          kind: 'andOr',
          andOr: 'OR',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry', kind: 'fieldRef' },
            operator: '=',
            compareValue: { kind: 'literal', type: 'STRING', value: "'Technology'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry', kind: 'fieldRef' },
            operator: '=',
            compareValue: { kind: 'literal', type: 'STRING', value: "'Media'" }
          }
        }
      }
    });
    expect(serializeSoqlBuilderQuery(parsed)).toContain(
      "WHERE Name = 'Acme' AND ( Industry = 'Technology' OR Industry = 'Media' )"
    );
  });

  it('projects model scopes for structured-editor navigation', () => {
    const query = parseSoqlBuilderQuery(
      "SELECT Id, (SELECT Id FROM Cases), Name FROM Account WHERE Name = 'Acme' AND (Industry = 'Technology' OR IsClosed = true)"
    );

    expect(query.scopeNavigation.scopes).toEqual(
      expect.arrayContaining([
        { address: [{ clause: 'select' }], kind: 'fieldList' },
        { address: [{ clause: 'select' }, { selectItem: 1 }], kind: 'selectItem' },
        { address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }], kind: 'query' },
        { address: [{ clause: 'select' }, { selectItem: 2 }], kind: 'selectItem' }
      ])
    );
    expect(query.structured.where).toEqual({
      kind: 'andOr',
      andOr: 'AND',
      left: {
        kind: 'fieldCompare',
        field: { fieldName: 'Name', kind: 'fieldRef' },
        operator: '=',
        compareValue: { kind: 'literal', type: 'STRING', value: "'Acme'" }
      },
      right: {
        kind: 'nested',
        condition: {
          kind: 'andOr',
          andOr: 'OR',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry', kind: 'fieldRef' },
            operator: '=',
            compareValue: { kind: 'literal', type: 'STRING', value: "'Technology'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'IsClosed', kind: 'fieldRef' },
            operator: '=',
            compareValue: { kind: 'literal', type: 'BOOLEAN', value: 'true' }
          }
        }
      }
    });
    expect(parseSoqlBuilderQuery('SELECT Id FROM Account WHERE NOT IsClosed = true').structured.where).toEqual({
      kind: 'not',
      condition: {
        kind: 'fieldCompare',
        field: { fieldName: 'IsClosed', kind: 'fieldRef' },
        operator: '=',
        compareValue: { kind: 'literal', type: 'BOOLEAN', value: 'true' }
      }
    });
  });

  it('persists the focused structured-editor scope without publishing SOQL', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });
    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        const changesBefore = harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED).length;
        yield* service.dispatch({ _tag: 'ScopeFocused', address: [{ clause: 'select' }] });
        expect(harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED)).toHaveLength(
          changesBefore
        );
      })
    );

    expect(lastSavedState(harness.states).query.scopeNavigation.focusedAddress).toEqual([{ clause: 'select' }]);
  });

  it('clears scope focus without publishing SOQL', async () => {
    const statement = 'SELECT Id, (SELECT Subject FROM Cases) FROM Account';
    const harness = makeMessageHarness({ originalSoqlStatement: statement });

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({
          _tag: 'ScopeFocused',
          address: [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true }]
        });
        yield* service.dispatch({ _tag: 'ScopeFocusCleared' });
      })
    );

    const query = lastSavedState(harness.states).query;
    expect(query.scopeNavigation.focusedAddress).toBeUndefined();
    expect(query.scopeNavigation.editableScope).toBeUndefined();
    expect(query.scopeNavigation.queryWorkspace).toBeUndefined();
    expect(query.originalSoqlStatement).toBe(statement);
  });

  it('retains the edited query workspace when the host echoes a saved WHERE clause', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account'
    });
    const queryAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true }];

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ScopeFocused', address: queryAddress });
        yield* service.dispatch({
          _tag: 'WhereRootChanged',
          scopeAddress: queryAddress,
          root: {
            kind: 'fieldCompare',
            field: { fieldName: 'Subject' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Escalated'" }
          }
        });
        const statement = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
        if (typeof statement === 'string') harness.emit({ type: MessageType.TEXT_SOQL_CHANGED, payload: statement });
        yield* Effect.sleep(Duration.millis(10));
      })
    );

    const query = lastSavedState(harness.states).query;
    expect(query.scopeNavigation.queryWorkspace?.queryAddress).toEqual(queryAddress);
  });

  it('loads metadata for the SObject in a selected nested query workspace', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account'
    });
    const nestedAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true }];
    const caseMetadata = {
      ...accountMetadata,
      fields: [{ ...accountMetadata.fields[0], label: 'Case Subject', name: 'Subject' }],
      name: 'Case'
    };

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({
          type: MessageType.SOBJECT_METADATA_RESPONSE,
          payload: {
            ...accountMetadata,
            childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }],
            name: 'Account'
          }
        });
        yield* Effect.sleep(Duration.millis(10));
        yield* service.dispatch({ _tag: 'ScopeFocused', address: nestedAddress });
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: caseMetadata });
        yield* Effect.sleep(Duration.millis(10));
        return yield* service.initialState;
      })
    );

    expect(
      harness.messages.findLast(
        message => message.type === MessageType.SOBJECT_METADATA_REQUEST && message.payload === 'Case'
      )
    ).toBeDefined();
    expect(state.metadata.fields.map(field => field.name)).toEqual(['Subject']);
    expect(state.metadata.selectedObjectName).toBe('Case');
  });

  it('loads nested query metadata when selecting a nested field list directly', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account'
    });
    const nestedFieldListAddress = [
      { clause: 'select' as const },
      { selectItem: 1 },
      { subquery: true },
      { clause: 'select' as const }
    ];

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({
          type: MessageType.SOBJECT_METADATA_RESPONSE,
          payload: {
            ...accountMetadata,
            childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }]
          }
        });
        yield* Effect.sleep(Duration.millis(10));
        yield* service.dispatch({ _tag: 'ScopeFocused', address: nestedFieldListAddress });
      })
    );

    expect(
      harness.messages.findLast(
        message => message.type === MessageType.SOBJECT_METADATA_REQUEST && message.payload === 'Case'
      )
    ).toBeDefined();
  });

  it('loads metadata for existing nested queries without selecting their workspace', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account'
    });

    await runWithService(harness.layer, () =>
      Effect.gen(function* () {
        harness.emit({
          type: MessageType.SOBJECT_METADATA_RESPONSE,
          payload: {
            ...accountMetadata,
            childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }]
          }
        });
        yield* Effect.sleep(Duration.millis(10));
      })
    );

    expect(
      harness.messages.findLast(
        message => message.type === MessageType.SOBJECT_METADATA_REQUEST && message.payload === 'Case'
      )
    ).toBeDefined();
  });

  it('uses the owning nested query workspace when a nested condition is selected', async () => {
    const nestedQueryAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true }];
    const nestedConditionAddress = [...nestedQueryAddress, { clause: 'where' as const }];
    const projected = parseSoqlBuilderQuery(
      "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account WHERE Name = 'Acme'",
      nestedConditionAddress
    );

    expect(projected.scopeNavigation.queryWorkspace).toMatchObject({
      queryAddress: nestedQueryAddress,
      sObject: 'Cases',
      where: {
        conditions: [
          {
            condition: { field: { fieldName: 'IsClosed' } }
          }
        ]
      }
    });
  });

  it('replaces only a selected filter condition and retains its WHERE siblings', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: "SELECT Id FROM Account WHERE Name = 'Acme' AND Industry = 'Tech'"
    });
    const conditionAddress = [{ clause: 'where' as const }, { member: 1 }];

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ScopeFocused', address: conditionAddress });
        yield* service.dispatch({
          _tag: 'WhereRootChanged',
          root: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Media'" }
          },
          scopeAddress: conditionAddress
        });
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE Name = 'Acme' AND Industry = 'Media'"
    );
  });

  it('projects a nested field list as the editable scope', () => {
    const query = parseSoqlBuilderQuery(
      'SELECT Id, (SELECT Subject, Status FROM Cases WHERE IsClosed = false) FROM Account',
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    );

    expect(query.scopeNavigation.editableScope).toEqual({
      address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'select' }],
      fields: ['Subject', 'Status'],
      kind: 'fieldList',
      parentSObject: 'Account',
      queryAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    });
  });

  it('projects root and nested query workspaces from SELECT focus', () => {
    const statement = 'SELECT Id, (SELECT Subject FROM Cases) FROM Account';
    const root = parseSoqlBuilderQuery(statement, []);
    const nested = parseSoqlBuilderQuery(statement, [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]);

    expect(root.scopeNavigation.queryWorkspace).toMatchObject({
      fields: ['Id'],
      queryAddress: [],
      sObject: 'Account'
    });
    expect(nested.scopeNavigation.queryWorkspace).toMatchObject({
      fields: ['Subject'],
      queryAddress: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      sObject: 'Cases'
    });
  });

  it('updates nested fields without changing the outer query or nested filters', () => {
    const query = replaceScopedFields(
      'SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account',
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      ['Id', 'Status']
    );

    expect(query?.originalSoqlStatement).toContain('SELECT Id, ( SELECT Id, Status');
    expect(query?.originalSoqlStatement).toContain('FROM Cases');
    expect(query?.originalSoqlStatement).toContain('WHERE IsClosed = false');
    expect(query?.originalSoqlStatement).toContain('FROM Account');
  });

  it('retains child subqueries when changing fields in their parent query workspace', () => {
    const query = replaceScopedFields(
      'SELECT Id, (SELECT Subject FROM Cases), Name FROM Account',
      [],
      ['AccountNumber']
    );

    expect(query?.originalSoqlStatement).toContain('SELECT AccountNumber, ( SELECT Subject');
    expect(query?.originalSoqlStatement).toContain('FROM Cases )');
    expect(query?.originalSoqlStatement).toContain('FROM Account');
  });

  it('retains child subqueries when adding ORDER BY to the root query workspace', () => {
    const query = replaceScopedOrderBy(
      'SELECT Id, (SELECT Subject FROM Cases) FROM Account',
      [],
      [{ field: 'Name', order: 'ASC' }]
    );

    expect(query?.originalSoqlStatement).toContain('( SELECT Subject');
    expect(query?.originalSoqlStatement).toContain('FROM Cases )');
    expect(query?.originalSoqlStatement).toContain('FROM Account');
    expect(query?.originalSoqlStatement).toContain('ORDER BY Name ASC');
  });

  it('publishes a root ORDER BY update without removing selected subqueries', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account'
    });

    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'OrderByUpserted',
        orderBy: { field: 'Name' },
        scopeAddress: [],
        scopeOrderBy: []
      })
    );

    const statement = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(statement).toContain('( SELECT Subject');
    expect(statement).toContain('FROM Cases )');
    expect(statement).toContain('ORDER BY Name');
  });

  it('retains child subqueries when selecting all fields in a scoped workspace', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account'
    });

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ScopeFocused', address: [{ clause: 'select' as const }] });
        yield* service.dispatch({ _tag: 'AllFieldsSelected', scopeAddress: [] });
      })
    );

    const statement = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(statement).toContain('( SELECT Subject');
    expect(statement).toContain('FROM Cases');
  });

  it('retains nested clauses when changing ALL ROWS', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: 'SELECT Id, (SELECT Subject FROM Cases) FROM Account ALL ROWS'
    });

    await runWithService(harness.layer, service => service.dispatch({ _tag: 'AllRowsChanged', allRows: false }));

    const statement = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(statement).toContain('( SELECT Subject');
    expect(statement).toContain('FROM Cases');
    expect(statement).not.toContain('ALL ROWS');
  });

  it('appends a child relationship subquery with Id selected', () => {
    const query = appendScopedSubquery('SELECT Id FROM Account', [], 'Cases');

    expect(query?.originalSoqlStatement).toContain('SELECT Id, ( SELECT Id');
    expect(query?.originalSoqlStatement).toContain('FROM Cases )');
    expect(query?.scopeNavigation.scopes).toEqual(
      expect.arrayContaining([
        { address: [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }], kind: 'query' }
      ])
    );
  });

  it('removes a selected nested subquery without changing its parent query', () => {
    const query = removeScopedSubquery('SELECT Id, (SELECT Subject FROM Cases), Name FROM Account', [
      { clause: 'select' },
      { selectItem: 1 },
      { subquery: true }
    ]);

    expect(query?.originalSoqlStatement).toMatch(/SELECT Id, Name\s+FROM Account/u);
    expect(query?.originalSoqlStatement).not.toContain('FROM Cases');
  });

  it('removes a WHERE clause from the selected nested query only', () => {
    const query = removeScopedWhere(
      "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account WHERE Name = 'Acme'",
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }]
    );

    expect(query?.originalSoqlStatement).toContain('FROM Cases )');
    expect(query?.originalSoqlStatement).not.toContain('IsClosed');
    expect(query?.originalSoqlStatement).toContain("WHERE Name = 'Acme'");
  });

  it('replaces a nested WHERE expression without removing its subquery', () => {
    const nestedQueryAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const query = replaceScopedWhere(
      "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false AND ContactFax = '5551515' AND ClosedDate > 2026-01-01) FROM Account",
      nestedQueryAddress,
      {
        kind: 'andOr',
        andOr: 'AND',
        left: {
          kind: 'fieldCompare',
          field: { fieldName: 'IsClosed' },
          operator: '=',
          compareValue: { type: 'BOOLEAN', value: 'false' }
        },
        right: {
          kind: 'nested',
          condition: {
            kind: 'andOr',
            andOr: 'OR',
            left: {
              kind: 'fieldCompare',
              field: { fieldName: 'ContactFax' },
              operator: '=',
              compareValue: { type: 'STRING', value: "'5551515'" }
            },
            right: {
              kind: 'fieldCompare',
              field: { fieldName: 'ClosedDate' },
              operator: '>',
              compareValue: { type: 'DATE', value: '2026-01-01' }
            }
          }
        }
      }
    );

    expect(query?.originalSoqlStatement).toContain('FROM Cases');
    expect(query?.originalSoqlStatement).toContain(
      "IsClosed = false AND ( ContactFax = '5551515' OR ClosedDate > 2026-01-01 )"
    );
    expect(query?.originalSoqlStatement).toContain('FROM Account');
  });

  it('replaces a root WHERE expression without removing selected subqueries', () => {
    const query = replaceScopedWhere(
      "SELECT Id, (SELECT Subject FROM Cases) FROM Account WHERE Name = 'foo' AND BillingCity LIKE 'A%' OR AnnualRevenue > 1",
      [],
      {
        kind: 'andOr',
        andOr: 'AND',
        left: {
          kind: 'fieldCompare',
          field: { fieldName: 'Name' },
          operator: '=',
          compareValue: { type: 'STRING', value: "'foo'" }
        },
        right: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'BillingCity' },
            operator: 'LIKE',
            compareValue: { type: 'STRING', value: "'A%'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'AnnualRevenue' },
            operator: '>',
            compareValue: { type: 'NUMBER', value: '1' }
          }
        }
      }
    );

    expect(query?.originalSoqlStatement).toContain('SELECT Subject');
    expect(query?.originalSoqlStatement).toContain('FROM Cases');
    expect(query?.originalSoqlStatement).toContain('FROM Account');
    expect(query?.originalSoqlStatement).toContain("Name = 'foo' AND BillingCity LIKE 'A%' AND AnnualRevenue > 1");
  });

  it('publishes a root WHERE replacement with selected subqueries when given its root scope address', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement:
        "SELECT Id, (SELECT Subject FROM Cases) FROM Account WHERE Name = 'foo' AND BillingCity LIKE 'A%' OR AnnualRevenue > 1"
    });

    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'WhereRootChanged',
        scopeAddress: [],
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'foo'" }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'AnnualRevenue' },
            operator: '>',
            compareValue: { type: 'NUMBER', value: '1' }
          }
        }
      })
    );

    const updated = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(updated).toContain('SELECT Subject');
    expect(updated).toContain('FROM Cases');
    expect(updated).toContain("FROM Account\n  WHERE Name = 'foo' AND AnnualRevenue > 1");
  });

  it('replaces a nested WHERE expression as a whole even when a predicate is focused', async () => {
    const nestedQueryAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }] as const;
    const nestedConditionAddress = [...nestedQueryAddress, { clause: 'where' as const }, { member: 1 }] as const;
    const harness = makeMessageHarness({
      originalSoqlStatement:
        "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false AND ContactFax = '5551515' AND ClosedDate > 2026-01-01) FROM Account"
    });

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ScopeFocused', address: nestedConditionAddress });
        yield* service.dispatch({
          _tag: 'WhereRootChanged',
          scopeAddress: nestedQueryAddress,
          root: {
            kind: 'andOr',
            andOr: 'AND',
            left: {
              kind: 'fieldCompare',
              field: { fieldName: 'IsClosed' },
              operator: '=',
              compareValue: { type: 'BOOLEAN', value: 'false' }
            },
            right: {
              kind: 'nested',
              condition: {
                kind: 'andOr',
                andOr: 'OR',
                left: {
                  kind: 'fieldCompare',
                  field: { fieldName: 'ContactFax' },
                  operator: '=',
                  compareValue: { type: 'STRING', value: "'5551515'" }
                },
                right: {
                  kind: 'fieldCompare',
                  field: { fieldName: 'ClosedDate' },
                  operator: '>',
                  compareValue: { type: 'DATE', value: '2026-01-01' }
                }
              }
            }
          }
        });
      })
    );

    const updated = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(updated).toContain('FROM Cases');
    expect(updated).toContain("IsClosed = false AND ( ContactFax = '5551515' OR ClosedDate > 2026-01-01 )");
    expect(updated).toContain('FROM Account');
  });

  it('inserts a selected self-child SObject without waiting for relationship metadata', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });
    const selfRelatedAccount = {
      ...accountMetadata,
      childRelationships: [{ childSObject: 'Account', field: 'ParentId', relationshipName: 'ChildAccounts' }]
    };

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({
          _tag: 'SubqueryAdded',
          childSObject: 'Account',
          parentSObject: 'Account',
          scopeAddress: []
        });
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: selfRelatedAccount });
        yield* Effect.sleep(Duration.millis(10));
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      'FROM Account )'
    );
  });

  it('uses the selected SObject when adding to a nested query workspace', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id, (SELECT Id FROM cases) FROM Account' });
    const accountWithCases = {
      ...accountMetadata,
      childRelationships: [{ childSObject: 'Case', field: 'AccountId', relationshipName: 'Cases' }]
    };
    const nestedCaseAddress = [{ clause: 'select' as const }, { selectItem: 1 }, { subquery: true }];

    expect(
      appendScopedSubquery('SELECT Id, (SELECT Id FROM cases) FROM Account', nestedCaseAddress, 'AccountFeed')
        ?.originalSoqlStatement
    ).toContain('FROM AccountFeed )');

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: accountWithCases });
        yield* Effect.sleep(Duration.millis(10));
        yield* service.dispatch({
          _tag: 'SubqueryAdded',
          childSObject: 'AccountFeed',
          parentSObject: 'cases',
          scopeAddress: nestedCaseAddress
        });
        return yield* service.initialState;
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      'FROM AccountFeed )'
    );
  });

  it('reports a selected SObject when no relationship exists for the query scope', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: accountMetadata });
        yield* Effect.sleep(Duration.millis(10));
        yield* service.dispatch({
          _tag: 'SubqueryAdded',
          childSObject: 'AccountFeed',
          parentSObject: 'Account',
          scopeAddress: []
        });
        return yield* service.initialState;
      })
    );

    expect(state.subqueryValidation).toEqual({ childSObject: 'AccountFeed', parentSObject: 'Account' });
    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      'FROM AccountFeed )'
    );
  });

  it('creates a WHERE clause in the selected nested query workspace', () => {
    const query = upsertScopedWhereCondition(
      "SELECT Id, (SELECT Subject FROM Cases) FROM Account WHERE Name = 'Acme'",
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      {
        condition: {
          compareValue: { type: 'BOOLEAN', value: 'false' },
          field: { fieldName: 'IsClosed' },
          operator: '='
        },
        index: 0
      },
      undefined
    );

    expect(query?.originalSoqlStatement).toContain('FROM Cases');
    expect(query?.originalSoqlStatement).toContain('WHERE IsClosed = false');
    expect(query?.originalSoqlStatement).toContain("FROM Account\n  WHERE Name = 'Acme'");
  });

  it('removes the final WHERE condition from a nested query without removing its subquery', () => {
    const query = removeScopedWhereCondition(
      "SELECT Id, (SELECT Subject FROM Cases WHERE IsClosed = false) FROM Account WHERE Name = 'Acme'",
      [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }],
      0
    );

    expect(query?.originalSoqlStatement).toContain('SELECT Subject\n  FROM Cases )');
    expect(query?.originalSoqlStatement).toContain("FROM Account\n  WHERE Name = 'Acme'");
  });

  it('resets a nested query when changing its FROM without changing the outer query', () => {
    const focusedAddress = [{ clause: 'select' }, { selectItem: 1 }, { subquery: true }, { clause: 'from' }] as const;
    const projected = parseSoqlBuilderQuery('SELECT Id, (SELECT Subject FROM Cases) FROM Account', focusedAddress);
    const updated = replaceScopedFrom(
      'SELECT Id, (SELECT Subject, (SELECT Id FROM CaseComments) FROM Cases WHERE IsClosed = false ORDER BY Subject DESC LIMIT 10) FROM Account',
      focusedAddress.slice(0, -1),
      'Opportunities'
    );

    expect(projected.scopeNavigation.editableScope).toMatchObject({ kind: 'from', sObject: 'Cases' });
    expect(updated?.originalSoqlStatement).toContain('FROM Opportunities');
    expect(updated?.originalSoqlStatement).toContain('FROM Account');
    expect(updated?.originalSoqlStatement).not.toContain('Subject');
    expect(updated?.originalSoqlStatement).not.toContain('WHERE IsClosed = false');
    expect(updated?.originalSoqlStatement).not.toContain('ORDER BY');
    expect(updated?.originalSoqlStatement).not.toContain('LIMIT');
    expect(updated?.originalSoqlStatement).not.toContain('CaseComments');
  });

  it('publishes a recursive WHERE root without flattening its conjunctions', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });
    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'WhereRootChanged',
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'nested',
            condition: {
              kind: 'andOr',
              andOr: 'OR',
              left: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Technology'" }
              },
              right: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Media'" }
              }
            }
          }
        }
      })
    );
    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE Name = 'Acme' AND ( Industry = 'Technology' OR Industry = 'Media' )"
    );
  });

  it('refreshes the structured query after publishing a root WHERE', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({
          _tag: 'WhereRootChanged',
          root: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          }
        });
        return yield* service.initialState;
      })
    );

    expect(state.query.structured.where).toEqual({
      kind: 'fieldCompare',
      field: { fieldName: 'Name', kind: 'fieldRef' },
      operator: '=',
      compareValue: { kind: 'literal', type: 'STRING', value: "'Acme'" }
    });
  });

  it('preserves sibling predicates when negating the first WHERE predicate', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: "SELECT Id FROM Account WHERE Name = 'Acme' AND Industry = 'Technology'"
    });
    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'WhereRootChanged',
        scopeAddress: [],
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'not',
            condition: {
              kind: 'fieldCompare',
              field: { fieldName: 'Name' },
              operator: '=',
              compareValue: { type: 'STRING', value: "'Acme'" }
            }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'Industry' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Technology'" }
          }
        }
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE NOT Name = 'Acme' AND Industry = 'Technology'"
    );
  });

  it('publishes a condition appended to a negated parenthesized conjunction', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: "SELECT Id FROM Account WHERE NOT (Name = 'foo' AND AnnualRevenue > 1)"
    });
    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'WhereRootChanged',
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'not',
            condition: {
              kind: 'nested',
              condition: {
                kind: 'andOr',
                andOr: 'AND',
                left: {
                  kind: 'fieldCompare',
                  field: { fieldName: 'Name' },
                  operator: '=',
                  compareValue: { type: 'STRING', value: "'foo'" }
                },
                right: {
                  kind: 'fieldCompare',
                  field: { fieldName: 'AnnualRevenue' },
                  operator: '>',
                  compareValue: { type: 'NUMBER', value: '1' }
                }
              }
            }
          },
          right: {
            kind: 'fieldCompare',
            field: { fieldName: 'BillingAddress' },
            operator: 'LIKE',
            compareValue: { type: 'STRING', value: "'A%'" }
          }
        }
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE NOT ( Name = 'foo' AND AnnualRevenue > 1 ) AND BillingAddress LIKE 'A%'"
    );
    expect(() =>
      parseSoqlBuilderQuery(
        "SELECT Id FROM Account WHERE NOT ( Name = 'foo' AND AnnualRevenue > 1 ) AND BillingAddress LIKE 'A%'"
      )
    ).not.toThrow();
  });

  it('publishes and saves Limit and All Rows changes without altering other clauses', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement: "SELECT Name FROM Account WHERE Name = 'Acme' ORDER BY Name DESC LIMIT 10"
    });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Valid', value: 25 } });
        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Valid', value: 25 } });
        yield* service.dispatch({ _tag: 'AllRowsChanged', allRows: true });

        const withAllRows = yield* service.initialState;
        expect(withAllRows.query.originalSoqlStatement?.replace(/\s+/gu, ' ').trim()).toBe(
          "SELECT Name FROM Account WHERE Name = 'Acme' ORDER BY Name DESC LIMIT 25 ALL ROWS"
        );

        yield* service.dispatch({ _tag: 'AllRowsChanged', allRows: false });
        return yield* service.initialState;
      })
    );

    expect(state.query.originalSoqlStatement?.replace(/\s+/gu, ' ').trim()).toBe(
      "SELECT Name FROM Account WHERE Name = 'Acme' ORDER BY Name DESC LIMIT 25"
    );
    expect(state.query.limit).toEqual({ _tag: 'Valid', value: 25 });
    expect(state.query.allRows).toBe(false);
    expect(createSoqlBuilderTelemetry(state.query).limit).toBe(25);
    expect(lastSavedState(harness.states)).toEqual(state);
    expect(harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED)).toHaveLength(3);
  });

  it('defers publishing other clause changes while Limit input is invalid', async () => {
    const originalSoqlStatement = 'SELECT Id FROM Account LIMIT 10';
    const harness = makeMessageHarness({ originalSoqlStatement });

    const invalidState = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Invalid', input: '-1' } });
        yield* service.dispatch({ _tag: 'AllRowsChanged', allRows: true });

        const invalid = yield* service.initialState;
        expect(harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED)).toHaveLength(0);

        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Valid', value: 25 } });
        return invalid;
      })
    );

    expect(invalidState.query.limit).toEqual({ _tag: 'Invalid', input: '-1' });
    expect(invalidState.query.allRows).toBe(true);
    expect(invalidState.query.originalSoqlStatement).toBe(originalSoqlStatement);
    expect(lastSavedState(harness.states).query.originalSoqlStatement?.replace(/\s+/gu, ' ').trim()).toBe(
      'SELECT Id FROM Account LIMIT 25 ALL ROWS'
    );
  });

  it('maps every public action to immutable state and the existing host messages', async () => {
    const harness = makeMessageHarness();

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        const actions: SoqlBuilderAction[] = [
          { _tag: 'ObjectSelected', objectName: 'Account' },
          { _tag: 'FieldsSelected', fieldNames: ['Id', 'Name'] },
          { _tag: 'AllFieldsSelected' },
          { _tag: 'AllFieldsCleared' },
          {
            _tag: 'WhereConditionUpserted',
            andOr: 'AND',
            condition: {
              condition: {
                compareValue: { type: 'STRING', value: "'Acme'" },
                field: { fieldName: 'Name' },
                operator: '='
              },
              index: 0
            }
          },
          { _tag: 'WhereConjunctionChanged', andOr: 'OR' },
          { _tag: 'WhereConditionRemoved', index: 0 },
          {
            _tag: 'OrderByUpserted',
            orderBy: { field: 'Name', nulls: 'NULLS LAST', order: 'ASC' }
          },
          { _tag: 'OrderByRemoved', fieldName: 'Name' },
          { _tag: 'LimitChanged', limit: { _tag: 'Valid', value: 25 } },
          { _tag: 'AllRowsChanged', allRows: true },
          { _tag: 'NotificationsDismissed' },
          { _tag: 'SetDefaultOrgRequested' },
          { _tag: 'RunQueryRequested' },
          { _tag: 'QueryPlanRequested' }
        ];

        for (const action of actions) yield* service.dispatch(action);
      })
    );

    const messageTypes = harness.messages.map(message => message.type);
    expect(messageTypes[0]).toBe(MessageType.SOBJECTS_REQUEST);
    expect(messageTypes).toContain(MessageType.SOBJECT_METADATA_REQUEST);
    expect(messageTypes).toContain(MessageType.UI_SOQL_CHANGED);
    expect(messageTypes).toContain(MessageType.SET_DEFAULT_ORG);
    expect(messageTypes).toContain(MessageType.RUN_SOQL_QUERY);
    expect(messageTypes).toContain(MessageType.GET_QUERY_PLAN);

    const state = lastSavedState(harness.states);
    expect(state.query.sObject).toBe('Account');
    expect(state.query.limit).toEqual({ _tag: 'Valid', value: 25 });
    expect(state.query.allRows).toBe(true);
    expect(state.notificationsDismissed).toBe(true);
  });

  it('publishes bulk field-selection actions through the host contract', async () => {
    const harness = makeMessageHarness();
    const metadata = {
      ...accountMetadata,
      fields: [
        ...accountMetadata.fields,
        {
          ...accountMetadata.fields[0],
          label: 'Account Name',
          name: 'Name',
          type: 'string'
        }
      ]
    } as const;

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Account' });
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: metadata });
        yield* Effect.sleep(Duration.millis(10));

        yield* service.dispatch({ _tag: 'AllFieldsSelected' });
        const allFieldsState = yield* service.initialState;
        expect(allFieldsState.query.fields).toEqual(['Id', 'Name']);
        const allFieldsQuery = harness.messages.findLast(
          message => message.type === MessageType.UI_SOQL_CHANGED
        )?.payload;
        expect(allFieldsQuery?.replace(/\s+/gu, ' ').trim()).toBe('SELECT Id, Name FROM Account');

        yield* service.dispatch({ _tag: 'AllFieldsCleared' });
        const clearedState = yield* service.initialState;
        expect(clearedState.query.fields).toEqual([]);
      })
    );
  });

  it('resets dependent clauses and requests metadata once when From changes', async () => {
    const harness = makeMessageHarness({
      originalSoqlStatement:
        "SELECT Id FROM Account WHERE Name = 'Acme' ORDER BY Name DESC NULLS LAST LIMIT 10 ALL ROWS"
    });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Contact' });
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Contact' });
        return yield* service.initialState;
      })
    );

    expect(state.query).toMatchObject({
      allRows: false,
      fields: [],
      limit: { _tag: 'Empty' },
      orderBy: [],
      sObject: 'Contact',
      where: { conditions: [] }
    });
    expect(
      harness.messages.filter(
        message => message.type === MessageType.SOBJECT_METADATA_REQUEST && message.payload === 'Contact'
      )
    ).toHaveLength(1);
    const publishedQuery = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(publishedQuery).toContain('FROM Contact');
    expect(publishedQuery).not.toMatch(/WHERE|ORDER BY|LIMIT|ALL ROWS/u);
  });

  it('clears object metadata for a missing org and ignores a late object-list response', async () => {
    const harness = makeMessageHarness();

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.SOBJECTS_RESPONSE, payload: ['Account'] });
        yield* Effect.sleep(Duration.millis(10));
        harness.emit({ type: MessageType.NO_DEFAULT_ORG });
        harness.emit({ type: MessageType.SOBJECTS_RESPONSE, payload: ['PreviousOrgObject__c'] });
        yield* Effect.sleep(Duration.millis(10));
        return yield* service.initialState;
      })
    );

    expect(state.hasNoDefaultOrg).toBe(true);
    expect(state.metadata.objects).toEqual([]);
    expect(state.isObjectsLoading).toBe(false);
  });

  it('clears metadata and reloads a restored selection after the default org changes', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.SOBJECTS_RESPONSE, payload: ['Account', 'Contact'] });
        yield* Effect.sleep(Duration.millis(10));
        harness.emit({ type: MessageType.CONNECTION_CHANGED });
        yield* Effect.sleep(Duration.millis(10));
        return yield* service.initialState;
      })
    );

    expect(state.hasNoDefaultOrg).toBe(false);
    expect(state.metadata.objects).toEqual([]);
    expect(state.isObjectsLoading).toBe(true);
    expect(state.isFieldsLoading).toBe(true);
    expect(harness.messages.filter(message => message.type === MessageType.SOBJECTS_REQUEST)).toHaveLength(2);
    expect(
      harness.messages.filter(
        message => message.type === MessageType.SOBJECT_METADATA_REQUEST && message.payload === 'Account'
      )
    ).toHaveLength(2);
  });

  it('restores the complete query and does not echo external text changes', async () => {
    const harness = makeMessageHarness();
    const statement =
      "// retained comment\nSELECT Name FROM Account WHERE Name = 'Acme' ORDER BY Name DESC NULLS LAST LIMIT 10 ALL ROWS";

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        const stateFiber = yield* service.stateChanges.pipe(Stream.runHead, Effect.forkChild);
        yield* Effect.sleep(Duration.millis(10));
        harness.emit({ type: MessageType.TEXT_SOQL_CHANGED, payload: statement });
        return Option.getOrThrow(yield* Fiber.join(stateFiber));
      })
    );

    expect(state.query.headerComments).toContain('retained comment');
    expect(state.query.fields).toEqual(['Name']);
    expect(state.query.where.conditions).toHaveLength(1);
    expect(state.query.orderBy).toEqual([{ field: 'Name', order: 'DESC', nulls: 'NULLS LAST' }]);
    expect(state.query.limit).toEqual({ _tag: 'Valid', value: 10 });
    expect(state.query.allRows).toBe(true);
    expect(harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED)).toHaveLength(0);
  });

  it('starts an empty document by publishing the selected root object', async () => {
    const harness = makeMessageHarness();

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.TEXT_SOQL_CHANGED, payload: '' });
        yield* Effect.sleep(Duration.millis(10));
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Account', scopeAddress: [] });
      })
    );

    const published = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload;
    expect(published?.replace(/\s+/gu, ' ').trim()).toBe('SELECT FROM Account');
    expect(lastSavedState(harness.states).query.sObject).toBe('Account');
  });

  it('restores a legacy string limit as a valid numeric limit', async () => {
    const harness = makeMessageHarness({
      limit: '10',
      originalSoqlStatement: 'SELECT Id FROM Account LIMIT 10'
    });

    const state = await runWithService(harness.layer, service => service.initialState);

    expect(state.query.limit).toEqual({ _tag: 'Valid', value: 10 });
  });

  it('retains invalid limit input without publishing malformed SOQL', async () => {
    const harness = makeMessageHarness();

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Account' });
        const publishedBeforeInvalid = harness.messages.filter(
          message => message.type === MessageType.UI_SOQL_CHANGED
        ).length;

        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Invalid', input: '-1' } });
        const invalidState = yield* service.initialState;
        expect(invalidState.query.limit).toEqual({ _tag: 'Invalid', input: '-1' });
        expect(harness.messages.filter(message => message.type === MessageType.UI_SOQL_CHANGED)).toHaveLength(
          publishedBeforeInvalid
        );

        yield* service.dispatch({ _tag: 'LimitChanged', limit: { _tag: 'Empty' } });
        return yield* service.initialState;
      })
    );

    expect(state.query.limit).toEqual({ _tag: 'Empty' });
    const lastQueryMessage = harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED);
    expect(lastQueryMessage?.payload).not.toContain('LIMIT');
  });

  it('publishes a valid ID WHERE condition through the existing host query message', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });

    await runWithService(harness.layer, service =>
      service.dispatch({
        _tag: 'WhereConditionUpserted',
        condition: {
          condition: {
            compareValue: { type: 'STRING', value: "'001Ec00002zNPbHIAW'" },
            field: { fieldName: 'Id' },
            operator: '='
          },
          index: 0
        }
      })
    );

    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE Id = '001Ec00002zNPbHIAW'"
    );
  });

  it('defaults a second WHERE condition to AND when no conjunction is explicitly selected', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM Account' });
    const firstCondition = {
      condition: {
        compareValue: { type: 'STRING' as const, value: "'001Ec00002zNPbHIAW'" },
        field: { fieldName: 'Id' },
        operator: '=' as const
      },
      index: 0
    };
    const secondCondition = {
      condition: {
        compareValue: { type: 'STRING' as const, value: "'A%'" },
        field: { fieldName: 'Name' },
        operator: 'LIKE' as const
      },
      index: 1
    };

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'WhereConditionUpserted', condition: firstCondition });
        yield* service.dispatch({ _tag: 'WhereConditionUpserted', condition: secondCondition });
        return yield* service.initialState;
      })
    );

    expect(state.query.where.andOr).toBe('AND');
    expect(harness.messages.findLast(message => message.type === MessageType.UI_SOQL_CHANGED)?.payload).toContain(
      "WHERE Id = '001Ec00002zNPbHIAW' AND Name LIKE 'A%'"
    );
  });

  it('ignores metadata responses for an object that is no longer selected', async () => {
    const harness = makeMessageHarness();

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Account' });
        yield* service.dispatch({ _tag: 'ObjectSelected', objectName: 'Contact' });

        const stateFiber = yield* service.stateChanges.pipe(Stream.runHead, Effect.forkChild);
        yield* Effect.sleep(Duration.millis(10));
        harness.emit({
          type: MessageType.SOBJECT_METADATA_RESPONSE,
          payload: accountMetadata
        });
        harness.emit({
          type: MessageType.SOBJECT_METADATA_RESPONSE,
          payload: { ...accountMetadata, label: 'Contact', name: 'Contact' }
        });
        return Option.getOrThrow(yield* Fiber.join(stateFiber));
      })
    );

    expect(state.metadata.selectedObjectName).toBe('Contact');
    expect(state.isFieldsLoading).toBe(false);
  });

  it('accepts canonical metadata for a case-insensitive parsed object name', async () => {
    const harness = makeMessageHarness({ originalSoqlStatement: 'SELECT Id FROM account' });

    const state = await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        harness.emit({ type: MessageType.SOBJECT_METADATA_RESPONSE, payload: accountMetadata });
        yield* Effect.sleep(Duration.millis(10));
        return yield* service.initialState;
      })
    );

    expect(state.query.sObject).toBe('account');
    expect(state.metadata.selectedObjectName).toBe('Account');
    expect(state.isFieldsLoading).toBe(false);
  });

  it('tracks query and query-plan progress until the host reports completion', async () => {
    const harness = makeMessageHarness();

    await runWithService(harness.layer, service =>
      Effect.gen(function* () {
        yield* service.dispatch({ _tag: 'RunQueryRequested' });
        yield* service.dispatch({ _tag: 'RunQueryRequested' });
        yield* service.dispatch({ _tag: 'QueryPlanRequested' });
        yield* service.dispatch({ _tag: 'QueryPlanRequested' });

        const running = yield* service.initialState;
        expect(running.isQueryRunning).toBe(true);
        expect(running.isQueryPlanRunning).toBe(true);

        harness.emit({ type: MessageType.RUN_SOQL_QUERY_DONE });
        harness.emit({ type: MessageType.GET_QUERY_PLAN_DONE });
        yield* Effect.sleep(Duration.millis(10));

        const completed = yield* service.initialState;
        expect(completed.isQueryRunning).toBe(false);
        expect(completed.isQueryPlanRunning).toBe(false);
      })
    );

    expect(harness.messages.filter(message => message.type === MessageType.RUN_SOQL_QUERY)).toHaveLength(1);
    expect(harness.messages.filter(message => message.type === MessageType.GET_QUERY_PLAN)).toHaveLength(1);
  });

  it('runs the message-listener finalizer when its scoped layer closes', async () => {
    const harness = makeMessageHarness();
    await runWithService(harness.layer, () => Effect.void);
    expect(harness.isFinalized()).toBe(true);
  });
});
