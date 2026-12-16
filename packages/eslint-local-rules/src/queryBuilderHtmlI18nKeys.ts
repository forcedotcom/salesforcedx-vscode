/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as tsParser from '@typescript-eslint/parser';
import type { TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { extractMessagesObject, findQueryBuilderI18nKeyRefsInHtml } from './i18nUtils';
import { findPackageRoot } from './packageJsonUtils';

const getQueryBuilderCatalogKeys = (packageRoot: string): Set<string> | undefined => {
  const catalogPath = path.join(
    packageRoot,
    'src',
    'soql-builder-ui',
    'modules',
    'querybuilder',
    'messages',
    'i18n.ts'
  );
  if (!fs.existsSync(catalogPath)) {
    return undefined;
  }
  try {
    const source = fs.readFileSync(catalogPath, 'utf8');
    const ast = tsParser.parse(source, {
      sourceType: 'module',
      ecmaVersion: 2020
    }) as unknown as TSESTree.Program;
    return new Set(Object.keys(extractMessagesObject(ast)));
  } catch {
    return undefined;
  }
};

export const queryBuilderHtmlI18nKeys = RuleCreator.withoutDocs({
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      unknownKey: 'i18n key "{{key}}" is not defined in querybuilder/messages/i18n.ts'
    }
  },
  defaultOptions: [],
  create: context => {
    const filename = context.filename;
    const packageRoot = findPackageRoot(filename);
    const allowed = packageRoot ? getQueryBuilderCatalogKeys(packageRoot) : undefined;
    if (!allowed) {
      return {};
    }

    return {
      Program: (): void => {
        for (const { key, start, end } of findQueryBuilderI18nKeyRefsInHtml(context.sourceCode.text)) {
          if (!allowed.has(key)) {
            context.report({
              loc: {
                start: context.sourceCode.getLocFromIndex(start),
                end: context.sourceCode.getLocFromIndex(end)
              },
              messageId: 'unknownKey',
              data: { key }
            });
          }
        }
      }
    };
  }
});
