/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Array from 'effect/Array';
import { isNotUndefined, isString } from 'effect/Predicate';
import standard from './resources/aura-standard.json';
import system from './resources/transformed-aura-system.json';

export type CatalogAttribute =
  | (typeof standard)[keyof typeof standard]['attributes'][number]
  | (typeof system)[keyof typeof system]['attributes'][number];

// Keep upstream snapshots intact. Corrections apply to hover/completion AND schema selection.
const typeCorrections = new Map<string, { readonly type: CatalogAttribute['type']; readonly proof: string }>([
  ...['messageWhenRangeOverflow', 'messageWhenRangeUnderflow', 'messageWhenValueMissing'].map(
    name =>
      [
        `lightning:dualListbox.${name}`,
        {
          type: 'string',
          proof:
            'https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-dual-listbox.html'
        }
      ] as const
  ),
  [
    'lightning:formattedPhone.value',
    {
      type: 'string',
      proof:
        'https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-formatted-phone.html'
    }
  ],
  [
    'lightning:recordForm.columns',
    {
      type: 'integer',
      proof: 'https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-record-form.html'
    }
  ]
]);

/** Merge attributes, not whole tags: both catalogs contribute distinct aura:component attributes. */
export const attributeCatalog = Object.fromEntries(
  Object.entries(Array.groupBy([...Object.entries(standard), ...Object.entries(system)], ([tag]) => tag)).map(
    ([tag, entries]) => [
      tag,
      {
        ...Array.lastNonEmpty(entries)[1],
        attributes: entries
          .flatMap<CatalogAttribute>(([, metadata]) => metadata.attributes)
          .map(attribute => {
            const correction = typeCorrections.get(`${tag}.${attribute.name}`);
            return isNotUndefined(correction)
              ? {
                  ...attribute,
                  type: correction.type,
                  description: [
                    attribute.description,
                    `${correction.type} type corrected from the vendor snapshot. [Aura reference](${correction.proof}).`
                  ]
                    .filter(isString)
                    .join('\n\n')
                }
              : attribute;
          })
      }
    ]
  )
);
