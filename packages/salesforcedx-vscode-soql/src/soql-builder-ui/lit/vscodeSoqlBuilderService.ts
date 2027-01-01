/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  SoqlBuilderMessageChannelError,
  SoqlBuilderQueryError,
  SoqlLimitSchema,
  SoqlBuilderStateSchema,
  createInitialSoqlBuilderQuery,
  createInitialSoqlBuilderState,
  decodeSoqlBuilderMetadata,
  type SoqlBuilderAction,
  type SoqlBuilderQuery,
  type SoqlBuilderServiceError as ServiceError,
  type SoqlBuilderState,
  type SoqlStructuredQuery
} from '@salesforce/soql-builder-ui/domain';
import { SoqlBuilderService } from '@salesforce/soql-builder-ui/service';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Predicate from 'effect/Predicate';
import * as PubSub from 'effect/PubSub';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import {
  MessageService,
  type IMessageService
} from '../modules/querybuilder/services/message/iMessageService';
import {
  MessageType,
  type HostToUiSoqlEditorEvent
} from '../modules/querybuilder/services/message/soqlEditorEvent';
import {
  createSoqlBuilderTelemetry,
  appendScopedSubquery,
  parseSoqlBuilderQuery,
  removeScopedSubquery,
  removeScopedWhere,
  replaceScopedFrom,
  replaceScopedFields,
  replaceScopedLimit,
  replaceScopedOrderBy,
  replaceScopedWhere,
  replaceScopedWhereCondition,
  removeScopedWhereCondition,
  replaceAllRows,
  upsertScopedWhereCondition,
  serializeSoqlBuilderQuery
} from './soqlBuilderModelAdapter';

const trySendMessage = <A>(evaluate: () => A) =>
  Effect.try({
    try: evaluate,
    catch: error => new SoqlBuilderMessageChannelError({ details: String(error) })
  });

const tryQueryOperation = <A>(evaluate: () => A) =>
  Effect.try({
    try: evaluate,
    catch: error => new SoqlBuilderQueryError({ details: String(error) })
  });

const toObjectMetadata = (names: readonly string[]) =>
  names.map(name => ({ label: name, name, queryable: true }));

const validateMetadata = (metadata: unknown) => decodeSoqlBuilderMetadata(metadata);

const isSameSObject = (left: string | undefined, right: string): boolean =>
  left?.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;

const sObjectKey = (name: string): string => name.toLocaleLowerCase();

const resolveRelationshipSObject = (
  metadata: SoqlBuilderState['metadata'],
  relationshipOrSObject: string,
  parentSObject?: string
): string =>
  (parentSObject ? metadata.byObjectName?.[sObjectKey(parentSObject)]?.childRelationships : undefined)
    ?.find(relationship => isSameSObject(relationship.relationshipName ?? undefined, relationshipOrSObject))?.childSObject ??
  relationshipOrSObject;

const nestedQueries = (query: SoqlStructuredQuery): readonly SoqlStructuredQuery[] =>
  query.fields.flatMap(field => (field.kind === 'subquery' ? [field.query, ...nestedQueries(field.query)] : []));

const nextUnloadedNestedSObject = (
  query: SoqlStructuredQuery,
  metadata: SoqlBuilderState['metadata']
): string | undefined =>
  nestedQueries(query)
    .flatMap(nested =>
      nested.from ? [resolveRelationshipSObject(metadata, nested.from, nested.parentFrom)] : []
    )
    .find(sObject => Predicate.isUndefined(metadata.byObjectName?.[sObjectKey(sObject)]));

const isNestedQuerySObject = (
  query: SoqlStructuredQuery,
  metadata: SoqlBuilderState['metadata'],
  sObject: string
): boolean =>
  nestedQueries(query).some(
    nested =>
      Predicate.isNotUndefined(nested.from) &&
      isSameSObject(resolveRelationshipSObject(metadata, nested.from, nested.parentFrom), sObject)
  );

const clearedMetadata = (objects: SoqlBuilderState['metadata']['objects']): SoqlBuilderState['metadata'] => ({
  byObjectName: {},
  childRelationships: [],
  fields: [],
  objects
});

const parseExternalQuery = (statement: string) => tryQueryOperation(() => parseSoqlBuilderQuery(statement));

const serializeQuery = (query: SoqlBuilderQuery) => tryQueryOperation(() => serializeSoqlBuilderQuery(query));

const LegacySavedStateSchema = Schema.Struct({
  originalSoqlStatement: Schema.String
});

const limitsEqual = Schema.toEquivalence(SoqlLimitSchema);

const decodeSavedState: (input: unknown) => Effect.Effect<SoqlBuilderState, ServiceError> = input => {
  if (Schema.is(SoqlBuilderStateSchema)(input)) return Effect.succeed(input);
  if (Schema.is(LegacySavedStateSchema)(input)) {
    return parseExternalQuery(input.originalSoqlStatement).pipe(
      Effect.map(query => ({ ...createInitialSoqlBuilderState(), query }))
    );
  }
  return Effect.fail(new SoqlBuilderQueryError({ details: 'Invalid SOQL builder state' }));
};

const saveViewState = (messageService: IMessageService, state: SoqlBuilderState) =>
  trySendMessage(() => messageService.setState(state));

const makeVscodeSoqlBuilderService = Effect.gen(function* () {
  const messageService = yield* MessageService;
  const savedState = yield* decodeSavedState(messageService.getState()).pipe(
    Effect.orElseSucceed(createInitialSoqlBuilderState)
  );
  const state = yield* SubscriptionRef.make(savedState);
  const messages = yield* Queue.unbounded<HostToUiSoqlEditorEvent>();
  const errors = yield* PubSub.unbounded<ServiceError>();

  const removeMessageListener = messageService.onMessage(event => {
    Queue.offerUnsafe(messages, event);
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(removeMessageListener).pipe(
      Effect.andThen(Queue.shutdown(messages)),
      Effect.andThen(PubSub.shutdown(errors))
    )
  );

  const publishError = (error: ServiceError) => PubSub.publish(errors, error).pipe(Effect.asVoid);
  const reportMessageError = <A>(handler: Effect.Effect<A, ServiceError>) =>
    handler.pipe(Effect.catch(publishError));

  const requestObjects = Effect.fn('VscodeSoqlBuilderService.requestObjects')(() =>
    trySendMessage(() => messageService.sendMessage({ type: MessageType.SOBJECTS_REQUEST }))
  );

  const requestMetadata = Effect.fn('VscodeSoqlBuilderService.requestMetadata')((objectName: string) =>
    trySendMessage(() =>
      messageService.sendMessage({
        payload: objectName,
        type: MessageType.SOBJECT_METADATA_REQUEST
      })
    )
  );

  const loadMetadata = Effect.fn('VscodeSoqlBuilderService.loadMetadata')(function* (objectName: string) {
    yield* SubscriptionRef.update(state, current => ({
      ...current,
      isFieldsLoading: true,
      metadata: { ...current.metadata, fields: [], selectedObjectName: objectName }
    }));
    yield* requestMetadata(objectName);
  });

  const publishQuery = (current: SoqlBuilderState, query: SoqlBuilderQuery) =>
    Effect.fn('VscodeSoqlBuilderService.publishQuery')(function* () {
      const originalSoqlStatement = yield* serializeQuery(query);
      const refreshed = parseSoqlBuilderQuery(originalSoqlStatement, current.query.scopeNavigation.focusedAddress);
      const scopeNavigation = {
        ...refreshed.scopeNavigation
      };
      const nextState: SoqlBuilderState = {
        ...current,
        errorMessage: undefined,
        notificationsDismissed: false,
        subqueryValidation: undefined,
        query: {
          ...query,
          ...refreshed,
          originalSoqlStatement,
          scopeNavigation
        }
      };
      yield* SubscriptionRef.set(state, nextState);
      yield* trySendMessage(() =>
        messageService.sendMessage({
          payload: originalSoqlStatement,
          type: MessageType.UI_SOQL_CHANGED
        })
      );
      yield* saveViewState(messageService, nextState);
      return nextState;
    })().pipe(
      Effect.withSpan('VscodeSoqlBuilderService.publishQuery', {
        attributes: { fields: query.fields.length, whereConditions: query.where.conditions.length }
      })
    );

  const publishScopedQuery = (current: SoqlBuilderState, query: SoqlBuilderQuery) =>
    Effect.fn('VscodeSoqlBuilderService.publishScopedQuery')(function* () {
      const originalSoqlStatement = query.originalSoqlStatement;
      if (Predicate.isUndefined(originalSoqlStatement)) return;
      const nextState: SoqlBuilderState = {
        ...current,
        errorMessage: undefined,
        notificationsDismissed: false,
        subqueryValidation: undefined,
        query
      };
      yield* SubscriptionRef.set(state, nextState);
      yield* trySendMessage(() =>
        messageService.sendMessage({ payload: originalSoqlStatement, type: MessageType.UI_SOQL_CHANGED })
      );
      yield* saveViewState(messageService, nextState);
    })();

  const saveQueryState = (query: SoqlBuilderQuery) =>
    SubscriptionRef.updateAndGet(state, current => ({ ...current, query })).pipe(
      Effect.flatMap(nextState => saveViewState(messageService, nextState))
    );

  const modifyQuery = (update: (current: SoqlBuilderState) => SoqlBuilderQuery) =>
    SubscriptionRef.get(state).pipe(
      Effect.flatMap(current => {
        const query = update(current);
        if (query === current.query) return Effect.void;
        return Match.value(query.limit).pipe(
          Match.tag('Invalid', () => saveQueryState(query)),
          Match.orElse(() => publishQuery(current, query).pipe(Effect.asVoid))
        );
      })
    );

  const handleMessage = (event: HostToUiSoqlEditorEvent) =>
    Match.type<HostToUiSoqlEditorEvent>().pipe(
    Match.discriminatorsExhaustive('type')({
      [MessageType.SOBJECTS_RESPONSE]: Effect.fn('VscodeSoqlBuilderService.handleSObjectsResponse')(
        function* (response) {
          const current = yield* SubscriptionRef.get(state);
          if (current.hasNoDefaultOrg) return;
          const metadata = yield* validateMetadata({
            ...current.metadata,
            objects: toObjectMetadata(response.payload)
          });
          yield* SubscriptionRef.set(state, { ...current, isObjectsLoading: false, metadata });
        }
      ),
      [MessageType.SOBJECT_METADATA_RESPONSE]: Effect.fn(
        'VscodeSoqlBuilderService.handleSObjectMetadataResponse'
      )(function* (response) {
        const current = yield* SubscriptionRef.get(state);
        const isSelectedObject = isSameSObject(current.metadata.selectedObjectName, response.payload.name);
        const isNestedObject = isNestedQuerySObject(current.query.structured, current.metadata, response.payload.name);
        const objectKey = sObjectKey(response.payload.name);
        if (!isSelectedObject && !isNestedObject) return;
        const byObjectName = {
          ...current.metadata.byObjectName,
          [objectKey]: { childRelationships: response.payload.childRelationships, fields: response.payload.fields }
        };
        const metadata = isSelectedObject
          ? yield* validateMetadata({
              childRelationships: response.payload.childRelationships,
              byObjectName,
              fields: response.payload.fields,
              objects: current.metadata.objects,
              selectedObjectName: response.payload.name
            })
          : { ...current.metadata, byObjectName };
        const nextState: SoqlBuilderState = {
          ...current,
          isFieldsLoading: isSelectedObject ? false : current.isFieldsLoading,
          metadata
        };
        yield* SubscriptionRef.set(state, nextState);
        const nestedSObject = nextUnloadedNestedSObject(current.query.structured, metadata);
        if (nestedSObject) yield* requestMetadata(nestedSObject);
      }),
      [MessageType.TEXT_SOQL_CHANGED]: Effect.fn('VscodeSoqlBuilderService.handleTextSoqlChanged')(
        function* (response) {
          const current = yield* SubscriptionRef.get(state);
          if (response.payload === current.query.originalSoqlStatement) return;

          const focusedAddress =
            current.query.scopeNavigation.queryWorkspace?.queryAddress ?? current.query.scopeNavigation.focusedAddress;
          const query = yield* tryQueryOperation(() => parseSoqlBuilderQuery(response.payload, focusedAddress));
          const objectChanged = query.sObject !== current.query.sObject;
          const nextState: SoqlBuilderState = {
            ...current,
            isFieldsLoading: Predicate.isNotUndefined(query.sObject) && objectChanged,
            metadata: objectChanged
              ? { ...clearedMetadata(current.metadata.objects), selectedObjectName: query.sObject }
              : current.metadata,
            notificationsDismissed: false,
            query
          };
          yield* SubscriptionRef.set(state, nextState);
          yield* saveViewState(messageService, nextState);

          if (query.parseErrors.length > 0 || query.unsupportedSyntax.length > 0) {
            yield* trySendMessage(() =>
              messageService.sendMessage({
                payload: createSoqlBuilderTelemetry(query),
                type: MessageType.UI_TELEMETRY
              })
            );
          }
          if (Predicate.isNotUndefined(query.sObject) && objectChanged) {
            yield* requestMetadata(query.sObject);
          }
          const nestedSObject = nextUnloadedNestedSObject(query.structured, nextState.metadata);
          if (nestedSObject) yield* requestMetadata(nestedSObject);
        }
      ),
      [MessageType.NO_DEFAULT_ORG]: Effect.fn('VscodeSoqlBuilderService.handleNoDefaultOrg')(function* () {
        yield* SubscriptionRef.update(state, current => {
          const nextState = {
            ...current,
            errorMessage: undefined,
            hasNoDefaultOrg: true,
            isFieldsLoading: false,
            isObjectsLoading: false,
            metadata: clearedMetadata([])
          };
          return nextState;
        });
      }),
      [MessageType.CONNECTION_CHANGED]: Effect.fn('VscodeSoqlBuilderService.handleConnectionChanged')(
        function* () {
          const current = yield* SubscriptionRef.get(state);
          const nextState: SoqlBuilderState = {
            ...current,
            errorMessage: undefined,
            hasNoDefaultOrg: false,
            isFieldsLoading: Predicate.isNotUndefined(current.query.sObject),
            isObjectsLoading: true,
            metadata: clearedMetadata([])
          };
          yield* SubscriptionRef.set(state, nextState);
          yield* requestObjects();
          if (Predicate.isNotUndefined(current.query.sObject)) {
            yield* loadMetadata(current.query.sObject);
          }
        }
      ),
      [MessageType.RUN_SOQL_QUERY_DONE]: Effect.fn('VscodeSoqlBuilderService.handleRunSoqlQueryDone')(
        function* () {
          yield* SubscriptionRef.update(state, current => ({ ...current, isQueryRunning: false }));
        }
      ),
      [MessageType.GET_QUERY_PLAN_DONE]: Effect.fn('VscodeSoqlBuilderService.handleGetQueryPlanDone')(
        function* () {
          yield* SubscriptionRef.update(state, current => ({ ...current, isQueryPlanRunning: false }));
        }
      )
    }))(event).pipe(
      Effect.withSpan('VscodeSoqlBuilderService.handleHostMessage', { attributes: { messageType: event.type } })
    );

  yield* Stream.fromQueue(messages).pipe(
    Stream.runForEach(event => reportMessageError(handleMessage(event))),
    Effect.forkScoped
  );

    yield* SubscriptionRef.update(state, current => ({ ...current, isObjectsLoading: true }));
  yield* requestObjects();
  if (Predicate.isNotUndefined(savedState.query.sObject)) {
    yield* loadMetadata(savedState.query.sObject);
  }

  const dispatchAction = Match.type<SoqlBuilderAction>().pipe(
    Match.tagsExhaustive({
      ObjectSelected: Effect.fn('VscodeSoqlBuilderService.dispatchObjectSelected')(function* (action) {
        const current = yield* SubscriptionRef.get(state);
        if (action.scopeAddress && current.query.originalSoqlStatement) {
          const scoped = replaceScopedFrom(current.query.originalSoqlStatement, action.scopeAddress, action.objectName);
          if (scoped) {
            yield* publishScopedQuery(current, scoped);
            yield* loadMetadata(
              resolveRelationshipSObject(current.metadata, action.objectName, current.query.scopeNavigation.queryWorkspace?.parentSObject)
            );
            return;
          }
        }
        if (current.query.sObject === action.objectName) return;
        const query = {
          ...createInitialSoqlBuilderQuery(),
          ...(Predicate.isUndefined(current.query.headerComments)
            ? {}
            : { headerComments: current.query.headerComments }),
          sObject: action.objectName
        };
        yield* publishQuery(
          {
            ...current,
            isFieldsLoading: true,
            metadata: { ...clearedMetadata(current.metadata.objects), selectedObjectName: action.objectName }
          },
          query
        );
        yield* requestMetadata(action.objectName);
      }),
      FieldsSelected: Effect.fn('VscodeSoqlBuilderService.dispatchFieldsSelected')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const { query } = current;
            const queryAddress = action.scopeAddress;
            const statement = query.originalSoqlStatement;
            const scoped = queryAddress && statement ? replaceScopedFields(statement, queryAddress, action.fieldNames) : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            return queryAddress ? Effect.void : modifyQuery(() => ({ ...query, fields: [...action.fieldNames] }));
          })
        )
      ),
      AllFieldsSelected: Effect.fn('VscodeSoqlBuilderService.dispatchAllFieldsSelected')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const fieldNames = current.metadata.fields.map(field => field.name);
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? replaceScopedFields(current.query.originalSoqlStatement, action.scopeAddress, fieldNames)
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            return action.scopeAddress ? Effect.void : modifyQuery(({ query }) => ({ ...query, fields: fieldNames }));
          })
        )
      ),
      AllFieldsCleared: Effect.fn('VscodeSoqlBuilderService.dispatchAllFieldsCleared')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? replaceScopedFields(current.query.originalSoqlStatement, action.scopeAddress, [])
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            return action.scopeAddress ? Effect.void : modifyQuery(({ query }) => ({ ...query, fields: [] }));
          })
        )
      ),
      SubqueryAdded: Effect.fn('VscodeSoqlBuilderService.dispatchSubqueryAdded')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const statement = current.query.originalSoqlStatement;
            const parentSObject = resolveRelationshipSObject(
              current.metadata,
              action.parentSObject,
              current.query.scopeNavigation.queryWorkspace?.parentSObject
            );
            const parentObjectKey = sObjectKey(parentSObject);
            const parentMetadata = current.metadata.byObjectName?.[parentObjectKey];
            const relationship = parentMetadata?.childRelationships.find(
              candidate =>
                isSameSObject(candidate.childSObject, action.childSObject) ||
                isSameSObject(candidate.relationshipName ?? undefined, action.childSObject)
            );
            const relationshipName = relationship?.relationshipName;
            const childSObject = relationship?.childSObject ?? action.childSObject;
            const scoped = statement
              ? appendScopedSubquery(statement, action.scopeAddress, relationshipName ?? action.childSObject)
              : undefined;
            if (!scoped) return Effect.void;
            return publishScopedQuery(current, scoped).pipe(
              Effect.andThen(
                relationshipName || Predicate.isUndefined(parentMetadata)
                  ? Effect.void
                  : SubscriptionRef.update(state, latest => ({
                      ...latest,
                      subqueryValidation: { childSObject: relationship?.childSObject ?? action.childSObject, parentSObject }
                    }))
              ),
              Effect.andThen(requestMetadata(childSObject))
            );
          })
        )
      ),
      SubqueryRemoved: Effect.fn('VscodeSoqlBuilderService.dispatchSubqueryRemoved')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped = current.query.originalSoqlStatement
              ? removeScopedSubquery(current.query.originalSoqlStatement, action.scopeAddress)
              : undefined;
            return scoped ? publishScopedQuery(current, scoped) : Effect.void;
          })
        )
      ),
      WhereConditionUpserted: Effect.fn('VscodeSoqlBuilderService.dispatchWhereConditionUpserted')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? upsertScopedWhereCondition(
                    current.query.originalSoqlStatement,
                    action.scopeAddress,
                    action.condition,
                    action.andOr
                  )
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            if (action.scopeAddress) return Effect.void;
            return modifyQuery(({ query }) => {
              const existingIndex = query.where.conditions.findIndex(
                condition => condition.index === action.condition.index
              );
              const conditions =
                existingIndex < 0
                  ? [...query.where.conditions, action.condition]
                  : query.where.conditions.map((condition, index) =>
                      index === existingIndex ? action.condition : condition
                    );
              return {
                ...query,
                where: {
                  conditions,
                  andOr: action.andOr ?? query.where.andOr ?? (conditions.length > 1 ? 'AND' : undefined)
                }
              };
            });
          })
        )
      ),
      WhereDraftDiagnostic: Effect.fn('VscodeSoqlBuilderService.dispatchWhereDraftDiagnostic')(action =>
        trySendMessage(() =>
          messageService.sendMessage({
            payload: { index: action.index, source: 'where-editor', stage: action.stage, valueLength: action.valueLength },
            type: MessageType.UI_TELEMETRY
          })
        )
      ),
      WhereConditionRemoved: Effect.fn('VscodeSoqlBuilderService.dispatchWhereConditionRemoved')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? removeScopedWhereCondition(current.query.originalSoqlStatement, action.scopeAddress, action.index)
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            if (action.scopeAddress) return Effect.void;
            return modifyQuery(({ query }) => ({
                  ...query,
                  where: {
                    ...query.where,
                    conditions: query.where.conditions.filter(condition => condition.index !== action.index)
                  }
                }));
          })
        )
      ),
      WhereRemoved: Effect.fn('VscodeSoqlBuilderService.dispatchWhereRemoved')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped = current.query.originalSoqlStatement
              ? removeScopedWhere(current.query.originalSoqlStatement, action.scopeAddress)
              : undefined;
            return scoped ? publishScopedQuery(current, scoped) : Effect.void;
          })
        )
      ),
      WhereConjunctionChanged: Effect.fn('VscodeSoqlBuilderService.dispatchWhereConjunctionChanged')(action =>
        modifyQuery(({ query }) => ({
          ...query,
          where: { ...query.where, andOr: action.andOr }
        }))
      ),
      WhereRootChanged: Effect.fn('VscodeSoqlBuilderService.dispatchWhereRootChanged')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const replacesSelectedCondition = action.scopeAddress?.some(segment => 'member' in segment) === true;
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? action.root
                  ? replacesSelectedCondition
                    ? replaceScopedWhereCondition(current.query.originalSoqlStatement, action.scopeAddress, action.root)
                    : replaceScopedWhere(current.query.originalSoqlStatement, action.scopeAddress, action.root)
                  : replaceScopedWhere(current.query.originalSoqlStatement, action.scopeAddress, action.root)
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            if (action.scopeAddress) return Effect.void;
            return modifyQuery(({ query }) => ({ ...query, where: { ...query.where, root: action.root } }));
          })
        )
      ),
      ScopeFocused: Effect.fn('VscodeSoqlBuilderService.dispatchScopeFocused')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const { query } = current;
            const statement = query.originalSoqlStatement;
            const parsed = statement ? parseSoqlBuilderQuery(statement, action.address) : undefined;
            const scoped = parsed?.scopeNavigation;
            const sObject = scoped?.queryWorkspace?.sObject;
            const save = saveQueryState({
              ...query,
              scopeNavigation: scoped ?? { ...query.scopeNavigation, focusedAddress: action.address }
            });
            const metadataSObject = sObject
              ? resolveRelationshipSObject(current.metadata, sObject, scoped?.queryWorkspace?.parentSObject)
              : undefined;
            return metadataSObject && !isSameSObject(current.metadata.selectedObjectName, metadataSObject)
              ? save.pipe(Effect.andThen(() => loadMetadata(metadataSObject)))
              : save;
          })
        )
      ),
      ScopeFocusCleared: Effect.fn('VscodeSoqlBuilderService.dispatchScopeFocusCleared')(() =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current =>
            saveQueryState({
              ...current.query,
              scopeNavigation: {
                ...current.query.scopeNavigation,
                editableScope: undefined,
                focusedAddress: undefined,
                queryWorkspace: undefined
              }
            })
          )
        )
      ),
      OrderByUpserted: Effect.fn('VscodeSoqlBuilderService.dispatchOrderByUpserted')(action =>
        SubscriptionRef.get(state).pipe(Effect.flatMap(current => {
          if (Predicate.isNotUndefined(action.scopeAddress) && current.query.originalSoqlStatement) {
            const scoped = replaceScopedOrderBy(
              current.query.originalSoqlStatement,
              action.scopeAddress,
              [...(action.scopeOrderBy ?? []), action.orderBy]
            );
            if (scoped) return publishScopedQuery(current, scoped);
          }
          if (Predicate.isNotUndefined(action.scopeAddress)) return Effect.void;
          return modifyQuery(({ query }) => {
          const existingIndex = query.orderBy.findIndex(item => item.field === action.orderBy.field);
          const orderBy =
            existingIndex < 0
              ? [...query.orderBy, action.orderBy]
              : query.orderBy.map((item, index) => (index === existingIndex ? action.orderBy : item));
          return { ...query, orderBy, structured: { ...query.structured, orderBy } };
          });
        }))
      ),
      OrderByRemoved: Effect.fn('VscodeSoqlBuilderService.dispatchOrderByRemoved')(action =>
        SubscriptionRef.get(state).pipe(Effect.flatMap(current => {
          if (Predicate.isNotUndefined(action.scopeAddress) && current.query.originalSoqlStatement) {
            const scoped = replaceScopedOrderBy(
              current.query.originalSoqlStatement,
              action.scopeAddress,
              (action.scopeOrderBy ?? []).filter(orderBy => orderBy.field !== action.fieldName)
            );
            if (scoped) return publishScopedQuery(current, scoped);
          }
          if (Predicate.isNotUndefined(action.scopeAddress)) return Effect.void;
          return modifyQuery(({ query }) => {
            const orderBy = query.orderBy.filter(expression => expression.field !== action.fieldName);
            return { ...query, orderBy, structured: { ...query.structured, orderBy } };
          });
        }))
      ),
      OrderByCleared: Effect.fn('VscodeSoqlBuilderService.dispatchOrderByCleared')(action =>
        SubscriptionRef.get(state).pipe(Effect.flatMap(current => {
          if (Predicate.isNotUndefined(action.scopeAddress) && current.query.originalSoqlStatement) {
            const scoped = replaceScopedOrderBy(current.query.originalSoqlStatement, action.scopeAddress, []);
            if (scoped) return publishScopedQuery(current, scoped);
          }
          if (Predicate.isNotUndefined(action.scopeAddress)) return Effect.void;
          return modifyQuery(({ query }) => ({ ...query, orderBy: [], structured: { ...query.structured, orderBy: [] } }));
        }))
      ),
      OrderByReplaced: Effect.fn('VscodeSoqlBuilderService.dispatchOrderByReplaced')(action =>
        SubscriptionRef.get(state).pipe(Effect.flatMap(current => {
          if (Predicate.isNotUndefined(action.scopeAddress) && current.query.originalSoqlStatement) {
            const scoped = replaceScopedOrderBy(
              current.query.originalSoqlStatement,
              action.scopeAddress,
              (action.scopeOrderBy ?? []).map(item => (item.field === action.previousFieldName ? action.orderBy : item))
            );
            if (scoped) return publishScopedQuery(current, scoped);
          }
          if (Predicate.isNotUndefined(action.scopeAddress)) return Effect.void;
          return modifyQuery(({ query }) => {
            const orderBy = query.orderBy.map(item => (item.field === action.previousFieldName ? action.orderBy : item));
            return { ...query, orderBy, structured: { ...query.structured, orderBy } };
          });
        }))
      ),
      OrderByMoved: Effect.fn('VscodeSoqlBuilderService.dispatchOrderByMoved')(action =>
        modifyQuery(({ query }) => {
          const index = query.orderBy.findIndex(orderBy => orderBy.field === action.fieldName);
          const targetIndex = action.direction === 'up' ? index - 1 : index + 1;
          if (index < 0 || targetIndex < 0 || targetIndex >= query.orderBy.length) return query;
          const reordered = [...query.orderBy];
          [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
          return { ...query, orderBy: reordered };
        })
      ),
      LimitChanged: Effect.fn('VscodeSoqlBuilderService.dispatchLimitChanged')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const scoped =
              action.scopeAddress && current.query.originalSoqlStatement
                ? replaceScopedLimit(current.query.originalSoqlStatement, action.scopeAddress, action.limit)
                : undefined;
            if (scoped) return publishScopedQuery(current, scoped);
            if (action.scopeAddress) return Effect.void;
            return modifyQuery(({ query }) => (limitsEqual(query.limit, action.limit) ? query : { ...query, limit: action.limit }));
          })
        )
      ),
      AllRowsChanged: Effect.fn('VscodeSoqlBuilderService.dispatchAllRowsChanged')(action =>
        SubscriptionRef.get(state).pipe(
          Effect.flatMap(current => {
            const statement = current.query.originalSoqlStatement;
            if (statement && !Predicate.isTagged('Invalid')(current.query.limit))
              return publishScopedQuery(current, replaceAllRows(statement, action.allRows));
            return modifyQuery(({ query }) => ({ ...query, allRows: action.allRows }));
          })
        )
      ),
      NotificationsDismissed: Effect.fn('VscodeSoqlBuilderService.dispatchNotificationsDismissed')(
        function* () {
          const current = yield* SubscriptionRef.get(state);
          const nextState = { ...current, notificationsDismissed: true };
          yield* SubscriptionRef.set(state, nextState);
          yield* saveViewState(messageService, nextState);
        }
      ),
      SetDefaultOrgRequested: Effect.fn('VscodeSoqlBuilderService.dispatchSetDefaultOrgRequested')(() =>
        trySendMessage(() => messageService.sendMessage({ type: MessageType.SET_DEFAULT_ORG }))
      ),
      RunQueryRequested: Effect.fn('VscodeSoqlBuilderService.dispatchRunQueryRequested')(function* (action) {
        if ((yield* SubscriptionRef.get(state)).isQueryRunning) return;
        yield* SubscriptionRef.update(state, current => ({ ...current, isQueryRunning: true }));
        yield* trySendMessage(() => messageService.sendMessage({ type: MessageType.RUN_SOQL_QUERY, payload: action.tooling }));
      }),
      QueryPlanRequested: Effect.fn('VscodeSoqlBuilderService.dispatchQueryPlanRequested')(function* () {
        if ((yield* SubscriptionRef.get(state)).isQueryPlanRunning) return;
        yield* SubscriptionRef.update(state, current => ({ ...current, isQueryPlanRunning: true }));
        yield* trySendMessage(() => messageService.sendMessage({ type: MessageType.GET_QUERY_PLAN }));
      })
    })
  );
  const dispatch = (action: SoqlBuilderAction) =>
    dispatchAction(action).pipe(Effect.withSpan('VscodeSoqlBuilderService.dispatchAction'));

  return SoqlBuilderService.of({
    dispatch,
    initialState: SubscriptionRef.get(state),
    stateChanges: Stream.merge(
      SubscriptionRef.changes(state).pipe(Stream.drop(1)),
      Stream.fromPubSub(errors).pipe(Stream.mapEffect(error => Effect.fail(error)))
    )
  });
});

export const VscodeSoqlBuilderServiceLive: Layer.Layer<SoqlBuilderService, ServiceError, MessageService> = Layer.effect(
  SoqlBuilderService,
  makeVscodeSoqlBuilderService
);
