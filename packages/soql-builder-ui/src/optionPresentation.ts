/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SoqlBuilderState } from './domain.js';

type NamedOption = { readonly label: string; readonly name: string };

const normalize = (value: string): string => value.trim().toLocaleLowerCase();

/** Presents every option category in the same case-insensitive label order. */
export const sortOptions = <T extends NamedOption>(options: readonly T[]): readonly T[] =>
  options.toSorted(
    (left, right) =>
      left.label.localeCompare(right.label, undefined, { sensitivity: 'accent' }) ||
      left.name.localeCompare(right.name, undefined, { sensitivity: 'accent' })
  );

/** Produces relationship-name options for nested FROM and Add Subquery controls. */
export const relationshipOptions = (
  relationships: SoqlBuilderState['metadata']['childRelationships']
): readonly NamedOption[] =>
  sortOptions(
    relationships.flatMap(relationship =>
      relationship.relationshipName === null
        ? []
        : [
            {
              label: `${relationship.relationshipName} — ${relationship.childSObject}`,
              name: relationship.relationshipName
            }
          ]
    )
  );

/** Keeps selected values in query order, followed by all remaining options in shared display order. */
export const selectedFirstOptions = <T extends NamedOption>(
  selectedNames: readonly string[],
  options: readonly T[]
): readonly (T | NamedOption)[] => {
  const selected = selectedNames.map(name => {
    const option = options.find(candidate => normalize(candidate.name) === normalize(name));
    // Preserve parsed spelling until a user explicitly selects the metadata-provided spelling.
    return option ? { ...option, name } : { label: name, name };
  });
  const remaining = options.filter(option => !selectedNames.some(name => normalize(name) === normalize(option.name)));
  // Field pickers display the API name before the label (`AccountNumber — Account Number`). Sort by that leading,
  // user-visible text so the list reads in the same order people see from left to right.
  return [
    ...selected,
    ...remaining.toSorted(
      (left, right) =>
        left.name.localeCompare(right.name, undefined, { sensitivity: 'accent' }) ||
        left.label.localeCompare(right.label, undefined, { sensitivity: 'accent' })
    )
  ];
};
