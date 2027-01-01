/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ValueNode } from '@humanwhocodes/momoa';
import type { Rule } from 'eslint';

import { findNodeAtPath } from './jsonAstUtils';

const catalogProtocol = 'catalog:';

type Catalogs = Record<string, Record<string, string | undefined> | undefined>;

export const packageJsonCatalogDeps: Rule.RuleModule & { meta: { defaultOptions: [Catalogs] } } = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require pnpm catalog-managed devDependencies to use catalog: references, and catalog: references to have a catalog entry'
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
      mustUseCatalog:
        '"{{dep}}" is managed by pnpm catalog "{{catalog}}"; use "{{catalogRef}}" instead of "{{version}}". Change the version in pnpm-workspace.yaml and run pnpm install. For a different version in this package only, add a named catalog entry in pnpm-workspace.yaml and use catalog:<name>.',
      missingCatalogEntry:
        '"{{dep}}" version "{{version}}" refers to catalog "{{catalog}}", which has no "{{dep}}" entry. Add it to pnpm-workspace.yaml or use a literal range.'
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
    const catalogNames = ['default', ...Object.keys(catalogs ?? {}).filter(name => name !== 'default')];
    const catalogOf = (dep: string): string | undefined =>
      catalogNames.find(name => catalogs?.[name]?.[dep] !== undefined);

    return {
      'Document:exit': (node: any) => {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        const ast = node?.body as ValueNode | undefined;
        if (ast?.type !== 'Object') {
          return;
        }

        // devDependencies only: runtime dependencies of publishable packages must keep
        // literal ranges because packed manifests install outside the pnpm workspace,
        // where catalog: cannot resolve.
        for (const section of ['devDependencies']) {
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
            if (version.startsWith(catalogProtocol)) {
              const referencedCatalog = version.slice(catalogProtocol.length) || 'default';
              if (catalogs?.[referencedCatalog]?.[dep] === undefined) {
                context.report({
                  node: member.value as unknown as Rule.Node,
                  messageId: 'missingCatalogEntry',
                  data: { dep, version, catalog: referencedCatalog }
                });
              }
              continue;
            }
            const catalog = catalogOf(dep);
            if (catalog !== undefined) {
              context.report({
                node: member.value as unknown as Rule.Node,
                messageId: 'mustUseCatalog',
                data: {
                  dep,
                  version,
                  catalog,
                  catalogRef: catalog === 'default' ? catalogProtocol : `${catalogProtocol}${catalog}`
                }
              });
            }
          }
        }
      }
    } as Rule.RuleListener;
  }
};
