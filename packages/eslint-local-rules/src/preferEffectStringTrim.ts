/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';

export const preferEffectStringTrim = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Prefer Effect.map(String.trim) over trim-only callbacks' },
    schema: [],
    messages: {
      useStringTrim: "Use Effect.map(String.trim) with import * as String from 'effect/String'."
    }
  },
  defaultOptions: [],
  create: context => ({
    CallExpression: (node: TSESTree.CallExpression): void => {
      const { callee } = node;
      if (
        node.optional ||
        ![1, 2].includes(node.arguments.length) ||
        callee.type !== AST_NODE_TYPES.MemberExpression ||
        callee.optional ||
        callee.computed ||
        callee.object.type !== AST_NODE_TYPES.Identifier ||
        callee.property.type !== AST_NODE_TYPES.Identifier ||
        callee.property.name !== 'map'
      )
        return;

      const effect = ASTUtils.findVariable(context.sourceCode.getScope(node), callee.object);
      if (
        !effect?.defs.some(
          definition =>
            definition.type === TSESLint.Scope.DefinitionType.ImportBinding &&
            definition.parent.type === AST_NODE_TYPES.ImportDeclaration &&
            definition.parent.importKind === 'value' &&
            ((definition.parent.source.value === 'effect/Effect' &&
              definition.node.type === AST_NODE_TYPES.ImportNamespaceSpecifier) ||
              (definition.parent.source.value === 'effect' &&
                definition.node.type === AST_NODE_TYPES.ImportSpecifier &&
                definition.node.importKind === 'value' &&
                definition.node.imported.type === AST_NODE_TYPES.Identifier &&
                definition.node.imported.name === 'Effect'))
        )
      )
        return;

      const callback = node.arguments.at(-1);
      if (
        !callback ||
        (callback.type !== AST_NODE_TYPES.ArrowFunctionExpression &&
          callback.type !== AST_NODE_TYPES.FunctionExpression) ||
        callback.async ||
        callback.generator ||
        callback.params.length !== 1 ||
        callback.params[0].type !== AST_NODE_TYPES.Identifier
      )
        return;

      const statement = callback.body.type === AST_NODE_TYPES.BlockStatement ? callback.body.body[0] : undefined;
      const expression =
        callback.body.type === AST_NODE_TYPES.BlockStatement
          ? callback.body.body.length === 1 && statement?.type === AST_NODE_TYPES.ReturnStatement
            ? statement.argument
            : undefined
          : callback.body;
      // Optional chains and nullish handling are not equivalent to String.trim.
      if (
        expression?.type === AST_NODE_TYPES.CallExpression &&
        !expression.optional &&
        expression.arguments.length === 0 &&
        expression.callee.type === AST_NODE_TYPES.MemberExpression &&
        !expression.callee.optional &&
        !expression.callee.computed &&
        expression.callee.object.type === AST_NODE_TYPES.Identifier &&
        expression.callee.object.name === callback.params[0].name &&
        expression.callee.property.type === AST_NODE_TYPES.Identifier &&
        expression.callee.property.name === 'trim'
      ) {
        context.report({ node: callback, messageId: 'useStringTrim' });
      }
    }
  })
});
