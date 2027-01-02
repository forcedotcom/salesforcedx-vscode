/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { getParserServices, RuleCreator } from '@typescript-eslint/utils/eslint-utils';
import * as ts from 'typescript';
import { findSingleUseYieldBinding } from './inlineSingleUseYieldBinding';

export const noSingleUseLocalConst = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Report local const values read exactly once at runtime' },
    schema: [],
    messages: {
      singleUseLocalConst: "Local constant '{{name}}' is read only once."
    }
  },
  defaultOptions: [],
  create: context => {
    const services = getParserServices(context);
    const checker = services.program.getTypeChecker();
    const sourceCode = context.sourceCode;
    const isRuntimeRead = (reference: TSESLint.Scope.Reference): boolean =>
      reference.isRead() &&
      reference.isValueReference &&
      // Type queries and computed keys in type declarations can reference value bindings.
      !ts.findAncestor(
        services.esTreeNodeToTSNodeMap.get(reference.identifier),
        node => ts.isPartOfTypeNode(node) || ts.isTypeElement(node)
      );

    return {
      VariableDeclarator: (node: TSESTree.VariableDeclarator): void => {
        const { init, parent } = node;
        // for-in and for-of bindings have no initializer.
        if (
          parent.kind !== 'const' ||
          !init ||
          parent.parent.type === AST_NODE_TYPES.ExportNamedDeclaration ||
          findSingleUseYieldBinding(sourceCode)(parent)
        )
          return;

        for (const variable of sourceCode.getDeclaredVariables(node)) {
          if (
            variable.scope.type === TSESLint.Scope.ScopeType.global ||
            variable.scope.type === TSESLint.Scope.ScopeType.module ||
            variable.references.filter(isRuntimeRead).length !== 1
          )
            continue;

          const identifier = variable.identifiers[0];
          const valueType = services.getTypeAtLocation(node.id === identifier ? init : identifier);
          if (checker.getNonNullableType(valueType).getCallSignatures().length > 0) continue;

          context.report({ node: identifier, messageId: 'singleUseLocalConst', data: { name: variable.name } });
        }
      }
    };
  }
});
