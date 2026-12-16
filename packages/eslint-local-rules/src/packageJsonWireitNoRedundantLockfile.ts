/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { DocumentNode } from '@humanwhocodes/momoa';
import type { Rule } from 'eslint';
import * as path from 'node:path';

import { findNodeAtPath } from './jsonAstUtils';
import { readJsonRecord } from './packageJsonUtils';

const findPackageManager = (directory: string): string | undefined => {
  const packageManager = readJsonRecord(path.join(directory, 'package.json'))?.packageManager;
  if (typeof packageManager === 'string') {
    return packageManager;
  }
  const parent = path.dirname(directory);
  return parent === directory ? undefined : findPackageManager(parent);
};

export const packageJsonWireitNoRedundantLockfile: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Reject pnpm-lock.yaml inputs already tracked by Wireit packageLocks'
    },
    schema: [],
    messages: {
      redundantLockfile:
        'Remove "{{input}}" from Wireit files; packageLocks already tracks pnpm-lock.yaml in this package and its ancestors.'
    }
  },
  create: context => {
    const filename = path.resolve(context.cwd, context.filename);
    if (path.basename(filename) !== 'package.json') {
      return {};
    }

    return {
      'Document:exit': (node: unknown) => {
        // ESLint's Rule types describe JavaScript nodes; @eslint/json supplies a Momoa document.
        const ast = (node as DocumentNode).body;
        const packageManager = findNodeAtPath(ast, ['packageManager'])[0];
        const usesPnpm = (
          packageManager?.type === 'String'
            ? packageManager.value
            : findPackageManager(path.dirname(path.dirname(filename)))
        )?.startsWith('pnpm@');

        findNodeAtPath(ast, ['wireit', '*']).forEach(task => {
          const packageLocks = findNodeAtPath(task, ['packageLocks'])[0];
          const tracksPnpmLockfile = packageLocks
            ? packageLocks.type === 'Array' &&
              packageLocks.elements.some(
                element => element.value.type === 'String' && element.value.value === 'pnpm-lock.yaml'
              )
            : usesPnpm;
          if (!tracksPnpmLockfile) {
            return;
          }

          findNodeAtPath(task, ['files', '*']).forEach(input => {
            // Wireit resolves leading slashes relative to the package, not the filesystem root.
            if (input.type === 'String' && /^\/*(?:\.\.?\/)*pnpm-lock\.yaml$/.test(input.value)) {
              context.report({
                node: input as unknown as Rule.Node,
                messageId: 'redundantLockfile',
                data: { input: input.value }
              });
            }
          });
        });
      }
    };
  }
};
