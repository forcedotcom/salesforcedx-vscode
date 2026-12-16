/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Schema from 'effect/Schema';

// Exact pinned AuraTextUtil validators, called by AttributeDefImpl and MethodDefImpl.validateDefinition.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-util/src/main/java/org/auraframework/util/AuraTextUtil.java
const reservedMethods = Schema.Literals([
  'auraType',
  'getDef',
  'getRendering',
  'index',
  'deIndex',
  'find',
  'getGlobalId',
  'getLocalId',
  'associateElement',
  'getElements',
  'getElement',
  'get',
  'set',
  'getFacets',
  'getModel',
  'getReference',
  'clearReference',
  'getSuper',
  'getConcreteComponent',
  'isConcrete',
  'isInstanceOf',
  'isRendered',
  'markDirty',
  'isDirty',
  'isValid',
  'addHandler',
  'addDocumentLevelHandler',
  'removeDocumentLevelHandler',
  'getEventDispatcher',
  'getEvent',
  'getHandledEvents',
  'hasEventHandler',
  'addValueHandler',
  'removeValueHandler',
  'addValueProvider',
  'getAttributeValueProvider',
  'getComponentValueProvider',
  'autoDestroy',
  'destroy',
  'toString',
  'render',
  'rerender',
  'unrender',
  'afterRender',
  'superRender',
  'superRerender',
  'superUnrender',
  'superAfterRender'
]);
export const definitionNameSchemas = [
  {
    tag: 'aura:attribute',
    attribute: 'name',
    schema: Schema.String.pipe(
      Schema.check(
        Schema.isPattern(/^[a-zA-Z_][^\n\r\u0085\u2028\u2029][-a-zA-Z0-9_]*$/, {
          message:
            'Expected the framework attribute-name grammar: an ASCII letter/underscore, a second non-line-break character, then letters/digits/underscore/hyphen.'
        })
      ),
      Schema.annotate({
        description:
          'The pinned framework attribute-name grammar, including its permissive second-character compatibility behavior; not a JavaScript identifier grammar.'
      })
    )
  },
  {
    tag: 'aura:method',
    attribute: 'name',
    schema: Schema.String.pipe(
      Schema.check(
        Schema.makeFilter(value => !Schema.is(reservedMethods)(value.toLowerCase()), {
          message: 'This method name is reserved by AuraTextUtil.validateMethodName.'
        })
      ),
      Schema.annotate({
        description:
          'The framework lowercases the candidate before comparing it with its case-preserved reserved-method list. Preserve that behavior rather than inventing additional JavaScript name restrictions.'
      })
    )
  }
];
