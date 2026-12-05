/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/** Valid enclosing examples for scalar domains; test data are independent of the validator implementation. */
export const catalogExampleContext = (tag: string, attribute: string, value: string) =>
  [
    tag === 'lightning:recordForm' && !['fields', 'layoutType'].includes(attribute) ? 'fields="Name"' : undefined,
    tag === 'lightning:buttonIcon' && attribute === 'size' && value === 'large' ? 'variant="bare"' : undefined,
    ['lightning:buttonMenu', 'lightning:menuItem'].includes(tag) && attribute === 'isDraft'
      ? 'draftAlternativeText="Draft"'
      : undefined,
    tag === 'forceCommunity:analyticsInteraction' && attribute === 'hitType'
      ? 'eventAction="event" eventCategory="category" socialAction="share" socialNetwork="network" socialTarget="target" timingCategory="category" timingVar="variable" timingValue="1"'
      : undefined
  ]
    .filter(companion => companion !== undefined)
    .join(' ');
