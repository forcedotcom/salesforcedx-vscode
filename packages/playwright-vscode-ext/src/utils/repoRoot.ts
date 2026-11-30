/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { fileSystem, path, runFileSystem } from './platform';

/**
 * Resolves the repository root directory by traversing up from a starting directory
 * until finding a directory that contains both a 'packages/' subdirectory and a root 'package.json'
 */
export const resolveRepoRoot = async (startDir: string): Promise<string> => {
  let current = path.resolve(startDir);
  while (current !== path.dirname(current)) {
    const packagesDir = path.join(current, 'packages');
    const packageJson = path.join(current, 'package.json');
    if (
      await Effect.all([fileSystem.exists(packagesDir), fileSystem.exists(packageJson)]).pipe(
        Effect.map(results => results.every(Boolean)),
        runFileSystem
      )
    ) {
      return current;
    }
    current = path.dirname(current);
  }
  throw new Error(`Could not find repo root starting from ${startDir}`);
};
