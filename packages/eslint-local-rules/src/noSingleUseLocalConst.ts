/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';
import { findSingleUseYieldBinding } from './inlineSingleUseYieldBinding';

export const noSingleUseLocalConst = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Flag local const bindings read exactly once' },
    schema: [],
    messages: {
      singleUseLocalConst: "Local constant '{{name}}' is read only once."
    }
  },
  defaultOptions: [],
  create: context => ({
    VariableDeclaration: (node: TSESTree.VariableDeclaration): void => {
      if (node.kind !== 'const' || node.parent.type === AST_NODE_TYPES.ExportNamedDeclaration) return;
      if (findSingleUseYieldBinding(node, context.sourceCode)) return;

      for (const variable of context.sourceCode.getDeclaredVariables(node)) {
        if (
          variable.scope.type === TSESLint.Scope.ScopeType.global ||
          variable.scope.type === TSESLint.Scope.ScopeType.module
        )
          continue;
        if (variable.references.filter(reference => reference.isRead() && reference.isValueReference).length !== 1)
          continue;
        context.report({
          node: variable.identifiers[0],
          messageId: 'singleUseLocalConst',
          data: { name: variable.name }
        });
      }
    }
  })
});
