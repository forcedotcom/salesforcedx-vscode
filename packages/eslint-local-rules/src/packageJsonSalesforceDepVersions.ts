/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ValueNode } from '@humanwhocodes/momoa';
import type { Rule } from 'eslint';

import { findNodeAtPath } from './jsonAstUtils';

const pinnedSalesforceExceptions = new Set(['@salesforce/apex', '@salesforce/label', '@salesforce/schema']);
const catalogProtocol = 'catalog:';

type Catalogs = Record<string, Record<string, string | undefined> | undefined>;

export const packageJsonSalesforceDepVersions: Rule.RuleModule & { meta: { defaultOptions: [Catalogs] } } = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require caret ranges (^) for external @salesforce/* dependencies in root and workspace manifests and @lwc/* dependencies in workspace manifests'
    },
    schema: [
      {
        type: 'object',
        description: 'Dependency ranges by pnpm catalog name, using "default" for the default catalog.',
        additionalProperties: { type: 'object', additionalProperties: { type: 'string' } }
      }
    ],
    defaultOptions: [{}],
    messages: {
      missingCatalogEntry: 'No catalog entry for "{{dep}}" version "{{version}}"',
      pinnedVersion: '"{{dep}}" version "{{version}}" must use a caret range (^)'
    }
  },
  create: context => {
    const filename = context.filename.replaceAll('\\', '/');
    const isRootPackageJson =
      filename === 'package.json' || filename === `${context.cwd.replaceAll('\\', '/')}/package.json`;
    if (!isRootPackageJson && !/(?:^|\/)packages\/[^/]+\/package\.json$/.test(filename)) {
      return {};
    }
    const [catalogs] = context.options as [Catalogs?];

    return {
      'Document:exit': (node: any) => {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        const ast = node?.body as ValueNode | undefined;
        if (ast?.type !== 'Object') {
          return;
        }

        for (const section of ['dependencies', 'devDependencies']) {
          const found = findNodeAtPath(ast, [section]);
          const obj = found[0];
          if (obj?.type !== 'Object') {
            continue;
          }

          for (const member of obj.members) {
            const dep = member.name.type === 'String' ? member.name.value : undefined;
            const version = member.value.type === 'String' ? member.value.value : undefined;
            if (dep === undefined || version === undefined) {
              continue;
            }
            const range = version.startsWith(catalogProtocol)
              ? catalogs?.[version.slice(catalogProtocol.length) || 'default']?.[dep]
              : version;
            const requiresCaret =
              (!isRootPackageJson && dep.startsWith('@lwc/')) ||
              (dep.startsWith('@salesforce/') &&
                !pinnedSalesforceExceptions.has(dep) &&
                !['*', 'workspace:*', 'workspace:^', 'workspace:~'].includes(version));
            if (requiresCaret && !range?.startsWith('^')) {
              context.report({
                node: member.value as unknown as Rule.Node,
                messageId: range === undefined ? 'missingCatalogEntry' : 'pinnedVersion',
                data: { dep, version: range ?? version }
              });
            }
          }
        }
      }
    } as Rule.RuleListener;
  }
};
