/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES as Node, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';

const referenceRoot = (node: TSESTree.Node): string | undefined => {
  if (node.type === Node.Identifier) return node.name;
  if (node.type === Node.MemberExpression && !node.optional && !node.computed) return referenceRoot(node.object);
};

const countCalls = (node: TSESTree.Node, parameter: string): number => {
  if (node.type === Node.Identifier && node.name === parameter) return 0;
  if (node.type !== Node.CallExpression || node.optional) return -1;
  if (
    node.callee.type === Node.MemberExpression &&
    node.callee.property.type === Node.Identifier &&
    node.callee.property.name === 'pipe'
  )
    return -1;
  const root = referenceRoot(node.callee);
  if (!root) return -1;
  if (root === parameter) {
    return node.arguments.length === 0 &&
      node.callee.type === Node.MemberExpression &&
      node.callee.object.type === Node.Identifier
      ? 1
      : -1;
  }
  if (node.arguments.length !== 1) return -1;
  const count = countCalls(node.arguments[0], parameter);
  return count < 0 ? -1 : count + 1;
};

export const preferEffectPipeSteps = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Use sibling Effect pipe steps for linear nested calls' },
    schema: [],
    messages: { splitCalls: 'Split these nested calls into sibling pipe steps, preserving any method receivers.' }
  },
  defaultOptions: [],
  create: context => ({
    CallExpression: (node): void => {
      const { callee, parent } = node;
      if (
        node.optional ||
        node.arguments.length !== 1 ||
        parent.type !== Node.CallExpression ||
        !parent.arguments.includes(node) ||
        !(
          (parent.callee.type === Node.MemberExpression &&
            !parent.callee.computed &&
            parent.callee.property.type === Node.Identifier &&
            parent.callee.property.name === 'pipe') ||
          (parent.callee.type === Node.Identifier && parent.callee.name === 'pipe' && parent.arguments[0] !== node)
        ) ||
        callee.type !== Node.MemberExpression ||
        callee.optional ||
        callee.computed ||
        callee.object.type !== Node.Identifier ||
        callee.property.type !== Node.Identifier ||
        !['map', 'flatMap'].includes(callee.property.name)
      )
        return;

      const [callback] = node.arguments;
      if (callback.type !== Node.ArrowFunctionExpression || callback.async || callback.params.length !== 1) return;
      const [parameter] = callback.params;
      if (parameter.type !== Node.Identifier || countCalls(callback.body, parameter.name) < 2) return;

      const effect = ASTUtils.findVariable(context.sourceCode.getScope(node), callee.object);
      if (
        effect?.defs.some(
          definition =>
            definition.type === TSESLint.Scope.DefinitionType.ImportBinding &&
            definition.parent.type === Node.ImportDeclaration &&
            definition.parent.importKind === 'value' &&
            ((definition.parent.source.value === 'effect/Effect' &&
              definition.node.type === Node.ImportNamespaceSpecifier) ||
              (definition.parent.source.value === 'effect' &&
                definition.node.type === Node.ImportSpecifier &&
                definition.node.importKind === 'value' &&
                definition.node.imported.type === Node.Identifier &&
                definition.node.imported.name === 'Effect'))
        )
      ) {
        context.report({ node: callback, messageId: 'splitCalls' });
      }
    }
  })
});
