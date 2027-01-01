/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AST_NODE_TYPES, ASTUtils, type TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';

const predicateModule = 'effect/Predicate';
type Predicate = 'isUndefined' | 'isNotUndefined';

const isGlobalUndefined = (scope: TSESLint.Scope.Scope, operand: TSESTree.Node): boolean =>
  operand.type === AST_NODE_TYPES.Identifier &&
  operand.name === 'undefined' &&
  scope.references.some(ref => ref.identifier === operand && !ref.resolved?.defs.length);

const predicateCallee = (specifier: TSESTree.ImportClause, predicate: Predicate): string | undefined => {
  if (specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier) return `${specifier.local.name}.${predicate}`;
  if (
    specifier.type === AST_NODE_TYPES.ImportSpecifier &&
    specifier.importKind === 'value' &&
    specifier.imported.type === AST_NODE_TYPES.Identifier &&
    specifier.imported.name === predicate
  ) {
    return specifier.local.name;
  }
  return undefined;
};

const addPredicateImport = (
  sourceCode: TSESLint.SourceCode,
  namedSpecifier: TSESTree.ImportSpecifier | undefined,
  predicate: Predicate,
  fixer: TSESLint.RuleFixer
): TSESLint.RuleFix | undefined => {
  if (namedSpecifier) {
    const openingBrace = sourceCode.getTokenBefore(namedSpecifier);
    if (openingBrace) return fixer.insertTextAfter(openingBrace, ` ${predicate},`);
  }

  // Don't put an import between a directive comment and its statement.
  const hasNoLeadingComment = (node: TSESTree.ProgramStatement): boolean =>
    sourceCode.getCommentsBefore(node).every(comment => comment.loc.end.line < node.loc.start.line - 1);
  const firstImport = sourceCode.ast.body.find(
    node => node.type === AST_NODE_TYPES.ImportDeclaration && hasNoLeadingComment(node)
  );
  const anchor = firstImport ?? sourceCode.ast.body.find(node => !('directive' in node && node.directive));
  if (!anchor || !hasNoLeadingComment(anchor)) return undefined;

  const separator = anchor.type === AST_NODE_TYPES.ImportDeclaration ? '\n' : '\n\n';
  return fixer.insertTextBefore(anchor, `import { ${predicate} } from '${predicateModule}';${separator}`);
};

export const preferEffectUndefinedPredicate = RuleCreator.withoutDocs({
  meta: {
    type: 'suggestion',
    docs: { description: 'Use Effect predicates for strict comparisons to global undefined' },
    fixable: 'code',
    schema: [],
    messages: { preferPredicate: "Use {{predicate}}(x) from 'effect/Predicate' for strict undefined comparisons." }
  },
  defaultOptions: [],
  create: context => {
    const { sourceCode } = context;
    const predicateSpecifiers = sourceCode.ast.body.flatMap(node =>
      node.type === AST_NODE_TYPES.ImportDeclaration &&
      node.source.value === predicateModule &&
      node.importKind === 'value'
        ? node.specifiers
        : []
    );
    const namedSpecifier = predicateSpecifiers.find(specifier => specifier.type === AST_NODE_TYPES.ImportSpecifier);
    const globalScope = sourceCode.getScope(sourceCode.ast);

    return {
      BinaryExpression: (node: TSESTree.BinaryExpression): void => {
        if (node.operator !== '===' && node.operator !== '!==') return;

        const scope = sourceCode.getScope(node);
        const undefinedOperand = [node.right, node.left].find(candidate => isGlobalUndefined(scope, candidate));
        if (!undefinedOperand) return;

        const operand = undefinedOperand === node.right ? node.left : node.right;
        const predicate = node.operator === '===' ? 'isUndefined' : 'isNotUndefined';
        const existingCallee = predicateSpecifiers
          .filter(specifier =>
            ASTUtils.findVariable(scope, specifier.local.name)?.defs.some(def => def.node === specifier)
          )
          .map(specifier => predicateCallee(specifier, predicate))
          .find(callee => callee !== undefined);

        context.report({
          node,
          messageId: 'preferPredicate',
          data: { predicate },
          fix: fixer => {
            if (
              sourceCode
                .getCommentsInside(node)
                .some(comment => comment.range[0] < operand.range[0] || comment.range[1] > operand.range[1])
            )
              return null;

            const text = sourceCode.getText(operand);
            const argument = operand.type === AST_NODE_TYPES.SequenceExpression ? `(${text})` : text;
            const replace = (callee: string): TSESLint.RuleFix => {
              // A comparison starting at punctuation can follow a keyword without whitespace.
              const previous = sourceCode.getTokenBefore(node);
              const prefix =
                previous?.range[1] === node.range[0] && /[\p{ID_Continue}$]$/u.test(previous.value) ? ' ' : '';
              return fixer.replaceText(node, `${prefix}${callee}(${argument})`);
            };
            if (existingCallee) return replace(existingCallee);

            if (
              sourceCode.ast.sourceType !== 'module' ||
              ASTUtils.findVariable(scope, predicate) ||
              globalScope.through.some(ref => ref.identifier.name === predicate)
            )
              return null;

            const importFix = addPredicateImport(sourceCode, namedSpecifier, predicate, fixer);
            return importFix ? [importFix, replace(predicate)] : null;
          }
        });
      }
    };
  }
});
