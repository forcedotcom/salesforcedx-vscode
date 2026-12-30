/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ProcessorInputOutput } from './processorStep';
import * as Effect from 'effect/Effect';
import type { OpenAPIV3 } from 'openapi-types';
import { childObjects, visitObjects } from '../documentTraversal';

const getNameFromPath = (path: string): string | undefined => /\{([^}]+)}/.exec(path)?.[1];

const resolvePathsThatAreSemanticallyEqual = (doc: OpenAPIV3.Document): OpenAPIV3.Document => {
  const pathEntries = Object.entries(doc.paths);
  const firstTemplatedPath = pathEntries.find(([path]) => getNameFromPath(path))?.[0];
  const newPaths: OpenAPIV3.PathsObject = {};

  pathEntries.forEach(([path, pathItem]) => {
    const newPath = firstTemplatedPath && getNameFromPath(path) ? firstTemplatedPath : path;
    const paramName = getNameFromPath(newPath) ?? 'param';
    newPaths[newPath] = { ...newPaths[newPath], ...pathItem };

    // Update parameter names to match the new path.
    visitObjects(({ parameters }) => {
      childObjects(parameters).forEach(parameter => {
        if ('in' in parameter && parameter.in === 'path') Object.assign(parameter, { name: paramName });
      });
    })(pathItem);
  });

  return { ...doc, paths: newPaths };
};

export const reconcileDuplicateSemanticPathsStep = Effect.fn('ApexOas.Process.reconcileDuplicateSemanticPaths')(
  function* (input: ProcessorInputOutput) {
    return { ...input, openAPIDoc: resolvePathsThatAreSemanticallyEqual(input.openAPIDoc) };
  }
);
