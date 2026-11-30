/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import type ts from 'typescript/lib/tsserverlibrary.js';

const privateMarker = '.__aura_typescript_';
export const contextFunctionName = '__auraContext';
export const isPrivate = (file: string) => file.includes(privateMarker);
export const normalize = (file: string) => file.replaceAll('\\', '/').replace(/\/$/, '');
const companionFileName = (projectId: string) => (file: string) => `${file}${privateMarker}${projectId}.js`;

export type Companion = {
  fileName: string;
  sourceFileName: string;
  sourceText: string;
  text: string;
  version: string;
  sourceStart: number;
  sourceEnd: number;
  generatedStart: number;
  helperDeclarations: readonly ts.TextSpan[];
};

const objectExpression =
  (typescript: typeof ts) =>
  (expression: ts.Expression): ts.Expression =>
    typescript.isParenthesizedExpression(expression) ? objectExpression(typescript)(expression.expression) : expression;

export const createCompanion =
  (typescript: typeof ts, declarationsPath: string, projectId: string) =>
  (fileName: string, text: string, version: string): Option.Option<Companion> => {
    const source = typescript.createSourceFile(
      fileName,
      text,
      typescript.ScriptTarget.Latest,
      true,
      typescript.ScriptKind.JS
    );
    if (text.startsWith('#!')) return Option.none();
    const statements = source.statements.filter(candidate => !typescript.isEmptyStatement(candidate));
    const statement = statements[0];
    if (statements.length !== 1 || isUndefined(statement) || !typescript.isExpressionStatement(statement))
      return Option.none();
    const object = objectExpression(typescript)(statement.expression);
    if (!typescript.isObjectLiteralExpression(object)) return Option.none();
    const module = JSON.stringify(normalize(declarationsPath).replace(/\.d\.ts$/, ''));
    const helperFile = fileName.replace(/(?:Controller|Renderer)\.js$/, 'Helper.js');
    const virtualName = companionFileName(projectId);
    const helper = `typeof import(${JSON.stringify(virtualName(helperFile))}).default`;
    const parameters = fileName.endsWith('Controller.js')
      ? `component: import(${module}).Aura.Component, event: import(${module}).Aura.Event, helper: ${helper}`
      : `component: import(${module}).Aura.Component, helper: ${helper}`;
    const callbackNames = object.properties.flatMap(property => {
      if (
        !typescript.isMethodDeclaration(property) &&
        !(
          typescript.isPropertyAssignment(property) &&
          (typescript.isFunctionExpression(property.initializer) || typescript.isArrowFunction(property.initializer))
        )
      )
        return [];
      const name = property.name;
      return typescript.isIdentifier(name) || typescript.isStringLiteralLike(name) || typescript.isNumericLiteral(name)
        ? [JSON.stringify(name.text)]
        : [];
    });
    const context = fileName.endsWith('Helper.js')
      ? ''
      : `/** @template T @param {T & Record<${callbackNames.length > 0 ? callbackNames.join(' | ') : 'never'}, ((${parameters}) => unknown) | Function> & ThisType<T>} value @returns {T} */\nfunction ${contextFunctionName}(value) { return value; }\n`;
    // Infer the object's own members/returns as T before supplying callback context.
    // A bare contextual Record makes this.other() return unknown, erasing typeflow.
    // Function has no call signature: explicit JSDoc overrides are assignable, while
    // only Callback supplies contextual parameters. Without it, an incompatible
    // explicit parameter can make TypeScript infer this as any for the whole object.
    // Only statically named callbacks are contextual; data/accessor/dynamic members
    // retain ordinary inference instead of having to satisfy a function index signature.
    const prefix = `/** @type {typeof import(${module}).$A} */\nconst $A = /** @type {never} */ (undefined);\n${context}export default ${context.length > 0 ? contextFunctionName : ''}(`;
    // A single contiguous UTF-16 interval. No edits inside copied user code.
    const sourceStart = statement.getFullStart();
    const sourceEnd = statement.expression.end;
    return Option.some({
      fileName: virtualName(fileName),
      sourceFileName: fileName,
      sourceText: text,
      text: `${prefix}${text.slice(sourceStart, sourceEnd)});\n`,
      sourceStart,
      sourceEnd,
      generatedStart: prefix.length,
      version,
      helperDeclarations: fileName.endsWith('Helper.js')
        ? object.properties.filter(typescript.isObjectLiteralElementLike).flatMap(property => {
            const name = property.name;
            return isNotUndefined(name)
              ? [{ start: name.getStart(source), length: name.end - name.getStart(source) }]
              : [];
          })
        : []
    });
  };

export const toCompanionPosition = (companion: Companion) => (position: number) =>
  position >= companion.sourceStart && position <= companion.sourceEnd
    ? Option.some(position + companion.generatedStart - companion.sourceStart)
    : Option.none();

export const fromCompanionSpan =
  (companion: Companion) =>
  (span: ts.TextSpan): Option.Option<ts.TextSpan> => {
    const start = span.start - companion.generatedStart + companion.sourceStart;
    const end = start + span.length;
    return Number.isSafeInteger(span.start) &&
      Schema.is(Schema.NonNegativeInt)(span.length) &&
      start >= companion.sourceStart &&
      end <= companion.sourceEnd
      ? Option.some({ start, length: span.length })
      : Option.none();
  };
