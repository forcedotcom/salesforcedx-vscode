/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { type RuleCreator } from '@typescript-eslint/utils/eslint-utils';

export type RuleContext = Parameters<Parameters<typeof RuleCreator.withoutDocs>[0]['create']>[0];

/** Resolve a value import of the Effect module, including aliased imports. */
export const isEffectImport =
  (scope: TSESLint.Scope.Scope) =>
  (identifier: TSESTree.Identifier): boolean =>
    ASTUtils.findVariable(scope, identifier)?.defs.some(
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
    ) ?? false;

const sameKey = (left: TSESTree.Node, right: TSESTree.Node): boolean =>
  (left.type === AST_NODE_TYPES.Identifier && right.type === AST_NODE_TYPES.Identifier && left.name === right.name) ||
  (left.type === AST_NODE_TYPES.Literal &&
    right.type === AST_NODE_TYPES.Literal &&
    !('regex' in left) &&
    !('regex' in right) &&
    left.value === right.value);

/** Match only identifiers and property chains, never calls or computed expressions with side effects. */
export const sameReference = (left: TSESTree.Node, right: TSESTree.Node): boolean => {
  if (left.type === AST_NODE_TYPES.Identifier && right.type === AST_NODE_TYPES.Identifier) {
    return left.name === right.name;
  }
  if (left.type === AST_NODE_TYPES.ChainExpression && right.type === AST_NODE_TYPES.ChainExpression) {
    return sameReference(left.expression, right.expression);
  }
  return (
    left.type === AST_NODE_TYPES.MemberExpression &&
    right.type === AST_NODE_TYPES.MemberExpression &&
    left.optional === right.optional &&
    left.computed === right.computed &&
    sameKey(left.property, right.property) &&
    sameReference(left.object, right.object)
  );
};

/** Type predicate: node is a `nls.localize(...)` CallExpression */
export const isNlsLocalizeCall = (node: TSESTree.Node): node is TSESTree.CallExpression =>
  node.type === AST_NODE_TYPES.CallExpression &&
  node.callee.type === AST_NODE_TYPES.MemberExpression &&
  node.callee.object.type === AST_NODE_TYPES.Identifier &&
  node.callee.object.name === 'nls' &&
  node.callee.property.type === AST_NODE_TYPES.Identifier &&
  node.callee.property.name === 'localize';

/** Check if an expression is a string literal or template literal without nls.localize() */
export const isStringLiteralOrTemplateWithoutNls = (expr: TSESTree.Expression): boolean => {
  if (expr.type === AST_NODE_TYPES.Literal && typeof expr.value === 'string') {
    return true;
  }
  if (expr.type === AST_NODE_TYPES.TemplateLiteral) {
    return !expr.expressions.some(isNlsLocalizeCall);
  }
  return false;
};

/** A `CallExpression` whose callee is a `MemberExpression` with an `Identifier` property. */
export type VscodeWindowMethodCall = TSESTree.CallExpression & {
  callee: TSESTree.MemberExpression & { property: TSESTree.Identifier };
};

/**
 * Check if `node` is a member call on `vscode.window.<methodName>` or `window.<methodName>`.
 * `methodName` may be a string (exact match) or RegExp (pattern match — anchor the regex if needed; partial matches are allowed).
 */
export const isVscodeWindowMethodCall = (
  node: TSESTree.CallExpression,
  methodName: string | RegExp
): node is VscodeWindowMethodCall => {
  if (node.callee.type !== AST_NODE_TYPES.MemberExpression) return false;
  const callee = node.callee;
  if (callee.property.type !== AST_NODE_TYPES.Identifier) return false;
  const propName = callee.property.name;
  const matches = typeof methodName === 'string' ? propName === methodName : methodName.test(propName);
  if (!matches) return false;

  if (callee.object.type === AST_NODE_TYPES.MemberExpression) {
    return (
      callee.object.object.type === AST_NODE_TYPES.Identifier &&
      callee.object.object.name === 'vscode' &&
      callee.object.property.type === AST_NODE_TYPES.Identifier &&
      callee.object.property.name === 'window'
    );
  }
  if (callee.object.type === AST_NODE_TYPES.Identifier) {
    return callee.object.name === 'window';
  }
  return false;
};

/** Type predicate: node is the `process.env.ESBUILD_PLATFORM` member expression. */
export const isEsbuildPlatformAccess = (node: TSESTree.Node): node is TSESTree.MemberExpression =>
  node.type === AST_NODE_TYPES.MemberExpression &&
  node.property.type === AST_NODE_TYPES.Identifier &&
  node.property.name === 'ESBUILD_PLATFORM' &&
  node.object.type === AST_NODE_TYPES.MemberExpression &&
  node.object.property.type === AST_NODE_TYPES.Identifier &&
  node.object.property.name === 'env' &&
  node.object.object.type === AST_NODE_TYPES.Identifier &&
  node.object.object.name === 'process';

/** Type predicate: node is `process.env` (member expression). */
export const isProcessEnvAccess = (node: TSESTree.Node): node is TSESTree.MemberExpression =>
  node.type === AST_NODE_TYPES.MemberExpression &&
  node.property.type === AST_NODE_TYPES.Identifier &&
  node.property.name === 'env' &&
  node.object.type === AST_NODE_TYPES.Identifier &&
  node.object.name === 'process';

/** Find a property by name in an ObjectExpression */
export const findObjectProperty = (
  obj: TSESTree.ObjectExpression,
  name: string
): Extract<TSESTree.ObjectExpression['properties'][number], { type: AST_NODE_TYPES.Property }> | undefined =>
  obj.properties.find(
    (prop): prop is Extract<TSESTree.ObjectExpression['properties'][number], { type: AST_NODE_TYPES.Property }> =>
      prop.type === AST_NODE_TYPES.Property && prop.key.type === AST_NODE_TYPES.Identifier && prop.key.name === name
  );

/**
 * Walk scope chain from `node` outward looking for a VariableDeclarator named `name`.
 * Returns its `init` expression if found, otherwise undefined.
 * Returns undefined if the variable is found but lacks an `init`.
 */
export const findVarInitInScope = (
  context: RuleContext,
  node: TSESTree.Node,
  name: string
): TSESTree.Expression | undefined => {
  let currentScope: ReturnType<typeof context.sourceCode.getScope> | null = context.sourceCode.getScope(node);
  while (currentScope) {
    const variable = currentScope.variables.find(v => v.name === name);
    if (variable?.defs[0]) {
      const defNode = variable.defs[0].node;
      if (defNode.type === AST_NODE_TYPES.VariableDeclarator && defNode.init) {
        return defNode.init;
      }
      return undefined;
    }
    currentScope = currentScope.upper;
  }
  return undefined;
};
