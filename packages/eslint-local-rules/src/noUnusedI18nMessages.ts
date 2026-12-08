/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as tsParser from '@typescript-eslint/parser';
import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import { RuleCreator } from '@typescript-eslint/utils/eslint-utils';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { isNlsLocalizeCall } from './astUtils';
import { collectQueryBuilderI18nKeyRefsFromHtml, extractKey, extractMessagesObject } from './i18nUtils';

const DEFAULT_DYNAMIC_KEY_PATTERNS = ['^[A-Z][a-zA-Z0-9]*$'];

type RuleOptions = {
  allowList?: string[];
  dynamicKeyPatterns?: string[];
};

const DEFAULT_OPTIONS: RuleOptions = {};

type TypeScriptReferences = {
  callKeys: Set<string>;
  candidateKeys: Set<string>;
};

type CachedTypeScriptReferences = {
  source: string;
  references: TypeScriptReferences;
};

const cachedReferencesByPackage = new Map<string, Map<string, CachedTypeScriptReferences>>();

const unwrapAsExpression = (node: TSESTree.Expression): TSESTree.Expression =>
  node.type === AST_NODE_TYPES.TSAsExpression ? unwrapAsExpression(node.expression) : node;

const findPackageRoot = (file: string): string | undefined => {
  let dir = path.dirname(file);
  const root = path.parse(file).root;

  while (dir !== root) {
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return undefined;
};

const findTsFiles = (packageRoot: string): string[] => {
  const result: string[] = [];
  const searchDirs = ['src', 'test'].map(d => path.join(packageRoot, d)).filter(d => fs.existsSync(d));

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        result.push(full);
      }
    }
  };

  searchDirs.forEach(walk);
  return result;
};

const findSoqlBuilderUiHtmlFiles = (packageRoot: string): string[] => {
  const root = path.join(packageRoot, 'src', 'soql-builder-ui');
  if (!fs.existsSync(root)) {
    return [];
  }
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        out.push(full);
      }
    }
  };
  walk(root);
  return out;
};

const loadPackageNlsKeys = (packageRoot: string): Set<string> => {
  try {
    const content = fs.readFileSync(path.join(packageRoot, 'package.nls.json'), 'utf8');
    const nls = JSON.parse(content) as Record<string, string>;
    return new Set(Object.keys(nls));
  } catch {
    return new Set();
  }
};

const isCoerceMessageKeyCall = (node: TSESTree.CallExpression): boolean =>
  node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === 'coerceMessageKey';

const isKeyExcludedByPattern = (key: string, patterns: string[]): boolean =>
  patterns.some(p => {
    try {
      return new RegExp(p).test(key);
    } catch {
      return false;
    }
  });

const collectTypeScriptReferences = (source: string): TypeScriptReferences => {
  const callKeys = new Set<string>();
  const candidateKeys = new Set<string>();

  let ast: TSESTree.Program;
  try {
    ast = tsParser.parse(source, {
      sourceType: 'module',
      ecmaVersion: 2020
    }) as unknown as TSESTree.Program;
  } catch {
    return { callKeys, candidateKeys };
  }

  const visitor = (node: TSESTree.Node): void => {
    switch (node.type) {
      case AST_NODE_TYPES.CallExpression: {
        const first = node.arguments[0];
        if (
          first?.type === AST_NODE_TYPES.Literal &&
          typeof first.value === 'string' &&
          (isNlsLocalizeCall(node) || isCoerceMessageKeyCall(node))
        ) {
          callKeys.add(first.value);
        }
        break;
      }

      case AST_NODE_TYPES.Literal: {
        if (typeof node.value === 'string') {
          candidateKeys.add(node.value);
        }
        break;
      }

      case AST_NODE_TYPES.MemberExpression: {
        if (
          node.object.type === AST_NODE_TYPES.Identifier &&
          node.object.name === 'messages' &&
          node.property.type === AST_NODE_TYPES.Identifier
        ) {
          candidateKeys.add(node.property.name);
        }
        break;
      }
    }

    const nodeRecord = node as unknown as Record<string, unknown>;
    for (const value of Object.values(nodeRecord)) {
      if (Array.isArray(value)) {
        for (const v of value) {
          if (v && typeof v === 'object' && 'type' in v) visitor(v as TSESTree.Node);
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        visitor(value as TSESTree.Node);
      }
    }
  };

  visitor(ast);
  return { callKeys, candidateKeys };
};

const collectUsedKeys = (packageRoot: string, filename: string, knownKeys: Set<string>): Set<string> => {
  const usedKeys = loadPackageNlsKeys(packageRoot);
  const previous = cachedReferencesByPackage.get(packageRoot);
  const current = new Map<string, CachedTypeScriptReferences>();

  // Enumerate again for additions and deletions; reuse discovery only for identical source text.
  for (const file of findTsFiles(packageRoot)) {
    if (file === filename) continue;

    try {
      const source = fs.readFileSync(file, 'utf8');
      const cached = previous?.get(file);
      const entry = cached?.source === source ? cached : { source, references: collectTypeScriptReferences(source) };
      current.set(file, entry);

      for (const key of entry.references.callKeys) usedKeys.add(key);
      for (const key of entry.references.candidateKeys) {
        if (knownKeys.has(key)) usedKeys.add(key);
      }
    } catch {
      // Skip unreadable files.
    }
  }
  cachedReferencesByPackage.set(packageRoot, current);

  if (filename.replaceAll('\\', '/').endsWith('/modules/querybuilder/messages/i18n.ts')) {
    for (const file of findSoqlBuilderUiHtmlFiles(packageRoot)) {
      try {
        const source = fs.readFileSync(file, 'utf8');
        for (const key of collectQueryBuilderI18nKeyRefsFromHtml(source, knownKeys).keys()) usedKeys.add(key);
      } catch {
        // Skip unreadable files.
      }
    }
  }

  return usedKeys;
};

export const noUnusedI18nMessages = RuleCreator.withoutDocs({
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        description: 'Options for configuring unused i18n message detection.',
        properties: {
          allowList: {
            description: 'Keys that should never be reported as unused.',
            type: 'array',
            items: { type: 'string' }
          },
          dynamicKeyPatterns: {
            description: 'Regex patterns for keys used dynamically at runtime.',
            type: 'array',
            items: { type: 'string' }
          }
        },
        additionalProperties: false
      }
    ],
    defaultOptions: [DEFAULT_OPTIONS],
    messages: {
      unused: 'Message key "{{key}}" is not used. Remove it or add to allowList if used via constants.',
      invalidAllowListEntry:
        'allowList entry "{{key}}" does not exist in this messages file. Remove it from the allowList in eslint.config.mjs.'
    }
  },
  defaultOptions: [DEFAULT_OPTIONS],

  create: (context, [opts = DEFAULT_OPTIONS]) => {
    if (!context.filename.replaceAll('\\', '/').endsWith('messages/i18n.ts')) {
      return {};
    }

    const filename = path.resolve(context.filename);
    const packageRoot = findPackageRoot(filename);
    if (!packageRoot) return {};

    const allowList = new Set(opts.allowList);
    const dynamicPatterns = opts.dynamicKeyPatterns ?? DEFAULT_DYNAMIC_KEY_PATTERNS;

    const knownKeys = new Set(Object.keys(extractMessagesObject(context.sourceCode.ast)));
    const usedKeys = collectUsedKeys(packageRoot, filename, knownKeys);

    let messagesObject: TSESTree.ObjectExpression | undefined;

    return {
      VariableDeclarator: (node: TSESTree.VariableDeclarator) => {
        if (node.id.type === AST_NODE_TYPES.Identifier && node.id.name === 'messages' && node.init) {
          const init = unwrapAsExpression(node.init);
          if (init.type === AST_NODE_TYPES.ObjectExpression) {
            messagesObject = init;
          }
        }
      },

      Property: (node: TSESTree.Property) => {
        if (!messagesObject || node.parent !== messagesObject) {
          return;
        }

        const key = extractKey(node);
        if (!key) return;

        if (usedKeys.has(key) || allowList.has(key) || isKeyExcludedByPattern(key, dynamicPatterns)) {
          return;
        }

        context.report({
          node: node.key,
          messageId: 'unused',
          data: { key }
        });
      },

      'Program:exit': (node: TSESTree.Program) => {
        for (const key of allowList) {
          if (!knownKeys.has(key)) {
            context.report({
              node,
              messageId: 'invalidAllowListEntry',
              data: { key }
            });
          }
        }
      }
    };
  }
});
