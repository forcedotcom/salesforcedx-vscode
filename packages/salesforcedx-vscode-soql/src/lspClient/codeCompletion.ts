/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// leaving assertions as is.
/* eslint-disable @typescript-eslint/consistent-type-assertions */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { SoqlItemContext } from '@salesforce/soql-language-server';
import type { SObjectField } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { isString } from 'effect/Predicate';
import { type CompletionItem, CompletionItemKind, SnippetString } from 'vscode';
import ProtocolCompletionItem from 'vscode-languageclient/lib/common/protocolCompletionItem';
import type { Middleware } from 'vscode-languageclient/node';

import { getSoqlRuntime } from '../services/extensionProvider';
import { listSObjectNamesEffect } from '../services/sObjects';

const EXPANDABLE_ITEM_PATTERN = /__([A-Z_]+)/;

export const middleware: Middleware = {
  provideCompletionItem: async (document, position, context, token, next) => {
    const items = (await next(document, position, context, token)) as ProtocolCompletionItem[];
    return Effect.filter(items, matchesCompletionContext).pipe(
      Effect.flatMap(Effect.forEach(expandPlaceholder)),
      Effect.map(Arr.flatten),
      getSoqlRuntime().runPromise
    );
  }
};

const getLabelString = (item: ProtocolCompletionItem): string => (isString(item.label) ? item.label : item.label.label);

const matchesCompletionContext = Effect.fnUntraced(function* (item: ProtocolCompletionItem) {
  const soqlContext = item.data?.soqlContext;
  if (EXPANDABLE_ITEM_PATTERN.test(getLabelString(item)) || !soqlContext?.sobjectName || !soqlContext.fieldName) {
    return true;
  }
  const objMetadata = yield* safeRetrieveSObject(soqlContext.sobjectName);
  const fieldMeta = objMetadata?.fields.find(field => field.name === soqlContext.fieldName);
  return !fieldMeta || objectFieldMatchesSOQLContext(fieldMeta, soqlContext);
});

const expandPlaceholder = Effect.fnUntraced(function* (item: ProtocolCompletionItem) {
  const commandName = getLabelString(item).match(EXPANDABLE_ITEM_PATTERN)?.[1];
  if (!commandName) {
    return [item];
  }
  const handler = expandFunctions.get(commandName);
  if (handler) {
    return yield* handler(item.data?.soqlContext ?? {});
  }
  yield* Console.error(`Unknown SOQL LSP completion command ${commandName}!`);
  return [item];
});

const safeRetrieveSObject = Effect.fnUntraced(function* (sobjectName?: string) {
  if (!sobjectName) {
    yield* Console.error('Missing `sobjectName` from SOQL completion context!');
    return undefined;
  }
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const metadataDescribe = yield* api.v2.services.MetadataDescribeService;
  const transmogrifier = yield* api.v2.services.TransmogrifierService;
  return yield* metadataDescribe.describeCustomObject(sobjectName).pipe(
    Effect.flatMap(transmogrifier.toMinimalSObject),
    Effect.orElseSucceed(() => undefined)
  );
});

const expandFunctions = new Map(
  Object.entries({
    SOBJECTS_PLACEHOLDER: () =>
      listSObjectNamesEffect.pipe(
        Effect.map(sobjectNames =>
          sobjectNames.map(objName => {
            const item = new ProtocolCompletionItem(objName);
            item.kind = CompletionItemKind.Class;
            return item;
          })
        ),
        Effect.catchCause(() => Effect.succeed([]))
      ),

    SOBJECT_FIELDS_PLACEHOLDER: Effect.fnUntraced(function* (soqlContext: SoqlItemContext) {
      const objMetadata = yield* safeRetrieveSObject(soqlContext.sobjectName);
      if (!objMetadata) {
        return [];
      }

      return objMetadata.fields.flatMap(field => newFieldCompletionItems(field, soqlContext));
    }),

    RELATIONSHIPS_PLACEHOLDER: Effect.fnUntraced(function* (soqlContext: SoqlItemContext) {
      const objMetadata = yield* safeRetrieveSObject(soqlContext.sobjectName);
      if (!objMetadata) {
        return [];
      }

      return objMetadata.childRelationships.flatMap(({ relationshipName, childSObject }) =>
        relationshipName
          ? [newCompletionItem(relationshipName, relationshipName, CompletionItemKind.Class, { detail: childSObject })]
          : []
      );
    }),

    RELATIONSHIP_FIELDS_PLACEHOLDER: Effect.fnUntraced(function* (soqlContext: SoqlItemContext) {
      const parentObject = yield* safeRetrieveSObject(soqlContext.sobjectName);
      const relationship = parentObject?.childRelationships.find(
        rel => rel.relationshipName === soqlContext.relationshipName
      );
      if (!relationship) {
        return [];
      }

      const objMetadata = yield* safeRetrieveSObject(relationship.childSObject);
      if (!objMetadata) {
        return [];
      }

      return objMetadata.fields.flatMap(field => newFieldCompletionItems(field, soqlContext));
    }),

    LITERAL_VALUES_FOR_FIELD: Effect.fnUntraced(function* (soqlContext: SoqlItemContext) {
      const objMetadata = yield* safeRetrieveSObject(soqlContext.sobjectName);
      if (!objMetadata || !soqlContext.fieldName) {
        return [];
      }

      const fieldMeta = objMetadata.fields.find(field => field.name === soqlContext.fieldName);
      if (!fieldMeta?.picklistValues || !['picklist', 'multipicklist'].includes(fieldMeta.type)) {
        return [];
      }
      return fieldMeta.picklistValues
        .filter(v => v.active)
        .map(v => newCompletionItem(v.value, `'${v.value}'`, CompletionItemKind.Value));
    })
  })
);

const objectFieldMatchesSOQLContext = (field: SObjectField, soqlContext: SoqlItemContext) =>
  (field.aggregatable || !soqlContext.onlyAggregatable) &&
  (field.groupable || !soqlContext.onlyGroupable) &&
  (field.sortable || !soqlContext.onlySortable) &&
  (field.nillable || !soqlContext.onlyNillable) &&
  (!soqlContext.onlyTypes?.length || soqlContext.onlyTypes.includes(field.type));

const newCompletionItem = (
  label: string,
  insertText: string,
  kind: CompletionItemKind = CompletionItemKind.Field,
  extraOptions?: Partial<CompletionItem>
): ProtocolCompletionItem => {
  const item = new ProtocolCompletionItem(label);
  item.kind = kind;
  item.insertText = kind === CompletionItemKind.Snippet ? new SnippetString(insertText) : insertText;
  if (extraOptions) {
    Object.assign(item, extraOptions);
  }

  return item;
};

const newFieldCompletionItems = (field: SObjectField, soqlContext: SoqlItemContext): ProtocolCompletionItem[] => {
  if (!objectFieldMatchesSOQLContext(field, soqlContext)) {
    return [];
  }
  const fieldItems = [];
  const fieldNameLowercase = field.name.toLowerCase();
  const isPreferredItem = soqlContext.mostLikelyItems?.some(f => f.toLowerCase() === fieldNameLowercase);

  fieldItems.push(
    newCompletionItem(
      (isPreferredItem ? '★ ' : '') + field.name,
      field.name,
      CompletionItemKind.Field,
      Object.assign(
        { detail: field.type } as CompletionItem,
        isPreferredItem
          ? {
              preselect: true,
              // extra space prefix to make it appear first
              sortText: ` ${field.name}`,
              filterText: ` ${field.name}`
            }
          : {}
      )
    )
  );
  if (field.relationshipName && !soqlContext.dontShowRelationshipField) {
    fieldItems.push(
      newCompletionItem(`${field.relationshipName}`, `${field.relationshipName}.`, CompletionItemKind.Class, {
        detail: `Ref. to ${field.referenceTo.join(',')}`
      })
    );
  }
  return fieldItems;
};
