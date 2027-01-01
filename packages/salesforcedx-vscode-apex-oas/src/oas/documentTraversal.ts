/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isObject, isObjectOrArray } from 'effect/Predicate';

export const childObjects = (value: unknown) => {
  if (Array.isArray(value)) return value.filter(isObjectOrArray);
  return isObject(value) ? Object.values(value).filter(isObjectOrArray) : [];
};

/** Visits OpenAPI objects in document order, including objects inside arrays, examples, and extensions. */
export const visitObjects = (visit: (node: Record<PropertyKey, unknown>) => void) => {
  const walk = (value: unknown): void => {
    if (isObject(value)) visit(value);
    childObjects(value).forEach(walk);
  };
  return walk;
};
