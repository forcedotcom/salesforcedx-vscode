/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import { getParserServices, RuleCreator } from '@typescript-eslint/utils/eslint-utils';
import * as ts from 'typescript';

const isFsPath = (key: TSESTree.Node, computed: boolean): boolean =>
  (key.type === AST_NODE_TYPES.Identifier && !computed && key.name === 'fsPath') ||
  (key.type === AST_NODE_TYPES.Literal && key.value === 'fsPath');

export const noUriFsPath = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Prefer URI-safe operations over reading fsPath from VS Code URIs.' },
    schema: [],
    messages: {
      useUri:
        'Keep the URI: use isUriEqualOrWithin for comparison or containment, vscode-uri Utils for path operations, or FsService/workspace.fs for file operations.'
    }
  },
  defaultOptions: [],
  create: context => {
    const services = getParserServices(context);
    const checker = services.program.getTypeChecker();
    const reportUriProperty = (key: TSESTree.Node, computed: boolean, receiver: TSESTree.Node): void => {
      if (!isFsPath(key, computed)) return;
      const type = services.getTypeAtLocation(receiver);
      const constraint = checker.getBaseConstraintOfType(type) ?? type;
      const property = checker.getPropertyOfType(checker.getNonNullableType(constraint), 'fsPath');
      if (
        property?.declarations?.some(declaration => {
          const file = declaration.getSourceFile().fileName;
          return (
            ts.isClassDeclaration(declaration.parent) &&
            ((declaration.parent.name?.text === 'Uri' && /\/node_modules\/(?:@types\/)?vscode\//u.test(file)) ||
              (declaration.parent.name?.text === 'URI' && /\/node_modules\/vscode-uri\//u.test(file)))
          );
        })
      ) {
        context.report({ node: key, messageId: 'useUri' });
      }
    };
    return {
      MemberExpression: node => reportUriProperty(node.property, node.computed, node.object),
      Property: node => {
        if (node.parent.type === AST_NODE_TYPES.ObjectPattern) {
          reportUriProperty(node.key, node.computed, node.parent);
        }
      }
    };
  }
});
