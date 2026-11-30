/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type ts from 'typescript/lib/tsserverlibrary';
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/Encoding';

type TypeScript = typeof ts;

/** Deliberately bounded snapshot experiment; not a production mapping layer. */
const init = ({ typescript: ts }: { typescript: TypeScript }): ts.server.PluginModule => ({
  create: info => {
    const host = info.languageServiceHost;
    const originalSnapshot = host.getScriptSnapshot.bind(host);
    const originalVersion = host.getScriptVersion.bind(host);
    const originalProjectVersion = host.getProjectVersion?.bind(host);
    const auraFile = /\/aura\/[^/]+\/[^/]+(Controller|Helper|Renderer)\.js$/;
    // Browser plugins arrive asynchronously, after the original program may already be cached.
    // Snapshot and project versions must distinguish projected text from that original program.
    host.getScriptVersion = file => `${originalVersion(file)}${auraFile.test(file) ? ':aura-ts-poc' : ''}`;
    if (originalProjectVersion) host.getProjectVersion = () => `${originalProjectVersion()}:aura-ts-poc`;
    const projections = new Map<string, { original: string; insertions: { offset: number; text: string }[] }>();
    const logged = new Set<string>();
    const diagnostic = (key: string, data: unknown) => {
      if (logged.has(key)) return;
      logged.add(key);
      Effect.runSync(Effect.log('AURA_PLUGIN_DIAGNOSTIC', Encoding.encodeBase64(JSON.stringify(data))));
    };
    const project = (file: string, original: string) => {
      const cached = projections.get(file);
      if (cached?.original === original) return cached;
      const insertions: { offset: number; text: string }[] = [];
      if (auraFile.test(file)) {
        const source = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
        const expression = source.statements[0];
        if (expression && ts.isExpressionStatement(expression)) {
          let object = expression.expression;
          while (ts.isParenthesizedExpression(object)) object = object.expression;
          if (ts.isObjectLiteralExpression(object)) {
            if (file.endsWith('Helper.js'))
              insertions.push({ offset: expression.getStart(source), text: 'export default ' });
            object.properties.forEach(property => {
              const fn = ts.isPropertyAssignment(property) ? property.initializer : property;
              if (!ts.isFunctionExpression(fn) && !ts.isMethodDeclaration(fn)) return;
              if (ts.getJSDocTags(property).length > 0) return;
              const helper = file.slice(file.lastIndexOf('/') + 1).replace(/(Controller|Renderer)\.js$/, 'Helper');
              const types = file.endsWith('Controller.js')
                ? ['AuraComponent', 'AuraEvent', `typeof import('./${helper}').default`]
                : file.endsWith('Renderer.js')
                  ? ['AuraComponent', `typeof import('./${helper}').default`]
                  : [];
              const params = fn.parameters.flatMap((param, index) =>
                ts.isIdentifier(param.name) && types[index] ? [` * @param {${types[index]}} ${param.name.text}\n`] : []
              );
              if (params.length > 0)
                insertions.push({ offset: property.getStart(source), text: `\n/**\n${params.join('')} */\n` });
            });
          }
        }
      }
      const projection = { original, insertions: insertions.toSorted((a, b) => a.offset - b.offset) };
      projections.set(file, projection);
      if (auraFile.test(file))
        diagnostic(`snapshot:${file}`, { file, length: original.length, insertions, prefix: original.slice(0, 100) });
      return projection;
    };
    host.getScriptSnapshot = file => {
      const snapshot = originalSnapshot(file);
      if (!snapshot) return snapshot;
      const { original, insertions } = project(file, snapshot.getText(0, snapshot.getLength()));
      return ts.ScriptSnapshot.fromString(
        insertions.reduceRight(
          (text, insertion) => text.slice(0, insertion.offset) + insertion.text + text.slice(insertion.offset),
          original
        )
      );
    };
    const forward = (file: string, offset: number) =>
      offset +
      (projections
        .get(file)
        ?.insertions.filter(i => i.offset <= offset)
        .reduce((sum, i) => sum + i.text.length, 0) ?? 0);
    const backward = (file: string, offset: number) => {
      let removed = 0;
      projections.get(file)?.insertions.forEach(i => {
        if (i.offset + removed <= offset) removed += Math.min(i.text.length, offset - i.offset - removed);
      });
      return offset - removed;
    };
    const span = (file: string, value: ts.TextSpan): ts.TextSpan => {
      const start = backward(file, value.start);
      return { start, length: backward(file, value.start + value.length) - start };
    };
    const service = info.languageService;
    // Ensure projections exist before mapping the first request.
    const prepare = (file: string, position: number) => {
      host.getScriptSnapshot(file);
      return forward(file, position);
    };
    const proxy: ts.LanguageService = {
      ...service,
      getCompletionsAtPosition: (file, position, options, formatting) => {
        const result = service.getCompletionsAtPosition(file, prepare(file, position), options, formatting);
        diagnostic(`completion:${file}`, {
          file,
          position,
          forwarded: forward(file, position),
          count: result?.entries.length,
          entries: result?.entries.filter(entry => ['isEmpty', 'getGlobalId', 'save'].includes(entry.name)),
          programFile: service.getProgram()?.getSourceFile(file)?.text.slice(0, 300)
        });
        if (!result) return result;
        return {
          ...result,
          optionalReplacementSpan: result.optionalReplacementSpan && span(file, result.optionalReplacementSpan),
          entries: result.entries
            .filter(entry => entry.kind !== ts.ScriptElementKind.warning)
            .map(entry => ({
              ...entry,
              replacementSpan: entry.replacementSpan && span(file, entry.replacementSpan)
            }))
        };
      },
      getQuickInfoAtPosition: (file, position) => {
        const result = service.getQuickInfoAtPosition(file, prepare(file, position));
        return result && { ...result, textSpan: span(file, result.textSpan) };
      },
      getSignatureHelpItems: (file, position, options) => {
        const result = service.getSignatureHelpItems(file, prepare(file, position), options);
        return result && { ...result, applicableSpan: span(file, result.applicableSpan) };
      },
      getDefinitionAtPosition: (file, position) =>
        service.getDefinitionAtPosition(file, prepare(file, position))?.map(definition => ({
          ...definition,
          textSpan: span(definition.fileName, definition.textSpan),
          contextSpan: definition.contextSpan && span(definition.fileName, definition.contextSpan)
        })),
      getDefinitionAndBoundSpan: (file, position) => {
        const result = service.getDefinitionAndBoundSpan(file, prepare(file, position));
        return (
          result && {
            ...result,
            textSpan: span(file, result.textSpan),
            definitions: result.definitions?.map(definition => ({
              ...definition,
              textSpan: span(definition.fileName, definition.textSpan),
              contextSpan: definition.contextSpan && span(definition.fileName, definition.contextSpan)
            }))
          }
        );
      }
    };
    info.project.projectService.logger.info(`aura-ts-poc loaded TypeScript ${ts.version}`);
    // Web tsserver logs live in an output channel, not a readable log file. Preserve host-run evidence too.
    Effect.runSync(Effect.log(`aura-ts-poc loaded TypeScript ${ts.version}`));
    return proxy;
  }
});
export default init;
