/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { AuraVirtualFiles } from './auraVirtualFiles.js';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import type ts from 'typescript/lib/tsserverlibrary.js';
import { containsVirtualFileMarker, toVirtualFilePosition } from './createAuraVirtualFile.js';
import { createSourceMapping, uniqueSpans } from './mapping.js';

const signatureCallee = (typescript: typeof ts, position: number) => {
  const visit = (node: ts.Node): ts.Expression | undefined => {
    if (position < node.getFullStart() || position > node.end) return undefined;
    return (
      typescript.forEachChild(node, visit) ??
      ((typescript.isCallExpression(node) || typescript.isNewExpression(node)) &&
      !isUndefined(node.arguments) &&
      position >= node.arguments.pos
        ? node.expression
        : undefined)
    );
  };
  return visit;
};

const CompletionOrigin = Schema.Struct({
  auraCompletion: Schema.Struct({
    file: Schema.String,
    position: Schema.Number,
    name: Schema.String,
    version: Schema.String
  })
});
const completionOrigin = Schema.decodeUnknownOption(CompletionOrigin);

/** Bridge Effect's owned scope to JavaScript's synchronous `using` protocol. */
const disposableScope = () => {
  const scope = Effect.runSync(Scope.make());
  const close = () => Effect.runSync(Scope.close(scope, Exit.void));
  // esbuild's `using` lowering uses this registry symbol on pre-ERM engines.
  // Keep the fallback local to this resource; do not mutate global Symbol.
  return Object.defineProperty({ scope, [Symbol.dispose]: close }, Symbol.for('Symbol.dispose'), { value: close });
};

/** Synchronous TypeScript boundary; effects and their resources stay inside the plugin. */
export const createLanguageService = (
  auraVirtualFiles: AuraVirtualFiles,
  typescript: typeof ts
): ts.LanguageService => {
  const service = auraVirtualFiles.service;
  const nativeLineColumnOffset = service.toLineColumnOffset?.bind(service);
  const withoutVirtualFiles = <A>(evaluate: () => A) => {
    // Keep TypeScript execution outside Effect: tsserver owns cancellation/error identity.
    // Effect owns only the temporary root scope, not the SDK method evaluation.
    using scope = disposableScope();
    Effect.runSync(auraVirtualFiles.excludeVirtualFiles.pipe(Scope.provide(scope.scope)));
    return evaluate();
  };
  const methodWithoutVirtualFiles = <A extends (...args: never[]) => unknown>(method: A): A =>
    new Proxy(method, {
      apply: (target, _receiver, args) => withoutVirtualFiles(() => Reflect.apply(target, service, args))
    });
  const renameLocations = (
    file: string,
    position: number,
    strings: boolean,
    comments: boolean,
    preferences: ts.UserPreferences | boolean | undefined
  ) =>
    typeof preferences === 'object'
      ? service.findRenameLocations(file, position, strings, comments, preferences)
      : service.findRenameLocations(file, position, strings, comments, preferences);
  const prepareVirtualFileQuery = (file: string, position: number) => {
    const virtualFiles = Effect.runSync(auraVirtualFiles.sync());
    const mapping = createSourceMapping(virtualFiles);
    return Option.fromNullishOr(virtualFiles.find(entry => entry.sourceFileName === file)).pipe(
      Option.flatMap(virtualFile =>
        toVirtualFilePosition(virtualFile)(position).pipe(
          Option.map(generatedPosition => ({ virtualFile, position: generatedPosition, mapping }))
        )
      )
    );
  };
  const queryVirtualFile = <A>(
    sourceFile: string,
    sourcePosition: number,
    read: (file: string, position: number) => A | undefined,
    map: (mapping: ReturnType<typeof createSourceMapping>, file: string, value: A) => Option.Option<A>
  ) =>
    prepareVirtualFileQuery(sourceFile, sourcePosition).pipe(
      Option.flatMap(({ virtualFile, position, mapping }) =>
        Option.fromNullishOr(read(virtualFile.fileName, position)).pipe(
          Option.flatMap(value => map(mapping, virtualFile.fileName, value))
        )
      )
    );
  const prepareHelperQuery = (sourceFile: string, sourcePosition: number) =>
    prepareVirtualFileQuery(sourceFile, sourcePosition).pipe(
      Option.filter(({ virtualFile, position, mapping }) =>
        (service.getDefinitionAtPosition(virtualFile.fileName, position) ?? []).some(definition => {
          const target = mapping.virtualFileFor(definition.fileName);
          return Boolean(
            target &&
            Option.exists(mapping.documentSpan(definition), mapped =>
              target.helperMemberNameSpans.some(
                span => span.start === mapped.textSpan.start && span.length === mapped.textSpan.length
              )
            )
          );
        })
      )
    );
  const helperLocations = <A extends ts.DocumentSpan>(
    sourceFile: string,
    sourcePosition: number,
    read: (file: string, position: number) => readonly A[] | undefined
  ) =>
    prepareHelperQuery(sourceFile, sourcePosition).pipe(
      Option.flatMap(({ virtualFile, position, mapping }) =>
        Option.fromNullishOr(read(virtualFile.fileName, position)).pipe(
          Option.flatMap(values => Option.all(values.map(mapping.documentSpan))),
          Option.map(uniqueSpans)
        )
      )
    );
  const definitions = (
    file: string,
    position: number,
    read: (file: string, position: number) => readonly ts.DefinitionInfo[] | undefined
  ) =>
    queryVirtualFile(file, position, read, (mapping, _file, values) =>
      Option.all(values.map(mapping.documentSpan)).pipe(Option.map(uniqueSpans))
    );
  const signatureHelp = (
    virtualFile: Parameters<typeof toVirtualFilePosition>[0],
    position: number,
    options: ts.SignatureHelpItemsOptions | undefined
  ) => {
    // Raw SDK calls belong outside Effect execution, just like withoutVirtualFiles().
    // TypeScript recognizes cancellation by exception identity, not its message.
    const program = service.getProgram();
    const source = program?.getSourceFile(virtualFile.fileName);
    if (!isUndefined(program) && !isUndefined(source)) {
      const callee = signatureCallee(typescript, position)(source);
      // TS can use its global name fallback before lazily contextualizing short
      // callbacks. Resolve only this call's callee in this same program first.
      // Never resolve the generated wrapper or prime unrelated requests.
      if (!isUndefined(callee) && callee.getStart(source) >= virtualFile.generatedStart)
        program.getTypeChecker().getTypeAtLocation(callee);
    }
    return service.getSignatureHelpItems(virtualFile.fileName, position, options);
  };
  const filterFrameworkParameterDiagnostics =
    (file: string) =>
    <A extends ts.Diagnostic>(diagnostics: A[]) => {
      // Collect originals with virtual roots excluded, then leave that scope BEFORE
      // asking the same service's typed program. Never publish companion diagnostics.
      const virtualFile = Effect.runSync(auraVirtualFiles.sync()).find(entry => entry.sourceFileName === file);
      if (isUndefined(virtualFile)) return diagnostics;
      return diagnostics.filter(diagnostic => {
        if (
          (diagnostic.code !== 7044 && diagnostic.code !== 7006) ||
          diagnostic.file?.fileName !== file ||
          isUndefined(diagnostic.start) ||
          isUndefined(diagnostic.length) ||
          !virtualFile.frameworkParameterNameSpans.some(
            span => span.start === diagnostic.start && span.length === diagnostic.length
          )
        )
          return true;
        const length = diagnostic.length;
        return Option.match(toVirtualFilePosition(virtualFile)(diagnostic.start), {
          onNone: () => true,
          onSome: position => {
            // Public SDK calls stay raw: cancellation must retain its exact identity.
            const program = service.getProgram();
            const source = program?.getSourceFile(virtualFile.fileName);
            if (isUndefined(program) || isUndefined(source)) return true;
            const visit = (node: ts.Node): ts.Identifier | undefined => {
              if (position < node.getFullStart() || position >= node.end) return undefined;
              return typescript.isParameter(node) &&
                typescript.isIdentifier(node.name) &&
                node.name.getStart(source) === position &&
                node.name.end === position + length
                ? node.name
                : typescript.forEachChild(node, visit);
            };
            const parameter = visit(source);
            if (isUndefined(parameter)) return true;
            const checker = program.getTypeChecker();
            const type = checker.getTypeAtLocation(parameter);
            // Aura component/event interfaces and a real sibling helper have members.
            // any (including unresolved imports), unknown, never and empty objects
            // are not proof. Parameter names and generated JSDoc alone prove nothing.
            return (type.flags & typescript.TypeFlags.Object) === 0 || checker.getPropertiesOfType(type).length === 0;
          }
        });
      });
    };
  return {
    // Future TypeScript methods retain the injected implementation, not a stub.
    ...service,
    ...(isUndefined(nativeLineColumnOffset)
      ? {}
      : {
          toLineColumnOffset: (file: string, position: number) => {
            const text = auraVirtualFiles.fallbackSourceText(file);
            return isUndefined(text)
              ? nativeLineColumnOffset(file, position)
              : typescript
                  .createSourceFile(file, text, typescript.ScriptTarget.Latest)
                  .getLineAndCharacterOfPosition(position);
          }
        }),
    getCompletionsAtPosition: (file, position, options, formatting) => {
      const base = withoutVirtualFiles(() => service.getCompletionsAtPosition(file, position, options, formatting));
      return Option.match(prepareVirtualFileQuery(file, position), {
        onNone: () => base,
        onSome: ({ virtualFile, position: generatedPosition, mapping }) => {
          const result = service.getCompletionsAtPosition(virtualFile.fileName, generatedPosition, options, formatting);
          if (result?.isMemberCompletion !== true) return base;
          const optionalReplacementSpan = mapping.optionalSpan(virtualFile.fileName)(result.optionalReplacementSpan);
          if (Option.isNone(optionalReplacementSpan)) return base;
          const entries = result.entries.flatMap(entry => {
            const safeEntry = { ...entry, symbol: undefined };
            if (
              !isUndefined(entry.source) ||
              entry.kind === typescript.ScriptElementKind.warning ||
              containsVirtualFileMarker(JSON.stringify(safeEntry))
            )
              return [];
            return Option.toArray(
              mapping
                .optionalSpan(virtualFile.fileName)(entry.replacementSpan)
                .pipe(
                  Option.map(replacementSpan => ({
                    ...safeEntry,
                    replacementSpan,
                    symbol: undefined,
                    data: {
                      exportName: entry.name,
                      moduleSpecifier: file,
                      auraCompletion: { file, position, name: entry.name, version: auraVirtualFiles.version() }
                    }
                  }))
                )
            );
          });
          return { ...result, metadata: undefined, optionalReplacementSpan: optionalReplacementSpan.value, entries };
        }
      });
    },
    getCompletionEntryDetails: (file, position, name, formatting, source, preferences, data) =>
      Option.match(completionOrigin(data), {
        onNone: () =>
          withoutVirtualFiles(() =>
            service.getCompletionEntryDetails(file, position, name, formatting, source, preferences, data)
          ),
        onSome: ({ auraCompletion: origin }) => {
          const prepared = prepareVirtualFileQuery(file, position);
          if (
            origin.file !== file ||
            origin.position !== position ||
            origin.name !== name ||
            origin.version !== auraVirtualFiles.version()
          )
            return undefined;
          return Option.getOrUndefined(
            prepared.pipe(
              Option.flatMap(({ virtualFile, position: generatedPosition, mapping }) =>
                Option.fromNullishOr(
                  service.getCompletionEntryDetails(
                    virtualFile.fileName,
                    generatedPosition,
                    name,
                    formatting,
                    undefined,
                    preferences,
                    undefined
                  )
                ).pipe(Option.flatMap(mapping.details))
              )
            )
          );
        }
      }),
    getQuickInfoAtPosition: (sourceFile, sourcePosition, maximumLength) =>
      Option.getOrElse(
        queryVirtualFile(
          sourceFile,
          sourcePosition,
          (file, position) => service.getQuickInfoAtPosition(file, position, maximumLength),
          (mapping, file, value) => mapping.quickInfo(file)(value)
        ),
        () => withoutVirtualFiles(() => service.getQuickInfoAtPosition(sourceFile, sourcePosition, maximumLength))
      ),
    getSignatureHelpItems: (sourceFile, sourcePosition, options) =>
      Option.getOrElse(
        prepareVirtualFileQuery(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ virtualFile, position, mapping }) =>
            Option.fromNullishOr(signatureHelp(virtualFile, position, options)).pipe(
              Option.flatMap(mapping.signature(virtualFile.fileName))
            )
          )
        ),
        () => withoutVirtualFiles(() => service.getSignatureHelpItems(sourceFile, sourcePosition, options))
      ),
    getDefinitionAtPosition: (file, position) =>
      Option.getOrElse(definitions(file, position, service.getDefinitionAtPosition.bind(service)), () =>
        withoutVirtualFiles(() => service.getDefinitionAtPosition(file, position))
      ),
    getTypeDefinitionAtPosition: (file, position) =>
      Option.getOrElse(definitions(file, position, service.getTypeDefinitionAtPosition.bind(service)), () =>
        withoutVirtualFiles(() => service.getTypeDefinitionAtPosition(file, position))
      ),
    getDefinitionAndBoundSpan: (sourceFile, sourcePosition) =>
      Option.getOrElse(
        queryVirtualFile(
          sourceFile,
          sourcePosition,
          service.getDefinitionAndBoundSpan.bind(service),
          (mapping, file, value) =>
            Option.all({
              textSpan: mapping.span(file)(value.textSpan),
              definitions: isUndefined(value.definitions)
                ? Option.some(undefined)
                : Option.all(value.definitions.map(mapping.documentSpan)).pipe(Option.map(uniqueSpans))
            })
        ),
        () => withoutVirtualFiles(() => service.getDefinitionAndBoundSpan(sourceFile, sourcePosition))
      ),
    getReferencesAtPosition: (file, position) =>
      Option.getOrElse(helperLocations(file, position, service.getReferencesAtPosition.bind(service)), () =>
        withoutVirtualFiles(() => service.getReferencesAtPosition(file, position))
      ),
    findReferences: (sourceFile, sourcePosition) =>
      Option.getOrElse(
        prepareHelperQuery(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ virtualFile, position, mapping }) =>
            Option.fromNullishOr(service.findReferences(virtualFile.fileName, position)).pipe(
              Option.flatMap(groups =>
                Option.all(
                  groups.map(group =>
                    Option.all({
                      definition: mapping
                        .documentSpan(group.definition)
                        .pipe(
                          Option.flatMap(definition =>
                            mapping
                              .displayParts(definition.displayParts)
                              .pipe(Option.map(displayParts => ({ ...definition, displayParts: displayParts ?? [] })))
                          )
                        ),
                      references: Option.all(group.references.map(mapping.documentSpan)).pipe(Option.map(uniqueSpans))
                    })
                  )
                )
              )
            )
          )
        ),
        () => withoutVirtualFiles(() => service.findReferences(sourceFile, sourcePosition))
      ),
    findRenameLocations: (sourceFile, sourcePosition, strings, comments, preferences) =>
      Option.getOrElse(
        helperLocations(sourceFile, sourcePosition, (file, position) =>
          renameLocations(file, position, strings, comments, preferences)
        ),
        () => withoutVirtualFiles(() => renameLocations(sourceFile, sourcePosition, strings, comments, preferences))
      ),
    getRenameInfo: (sourceFile, sourcePosition, preferences) =>
      Option.getOrElse(
        prepareHelperQuery(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ virtualFile, position, mapping }): Option.Option<ts.RenameInfo> => {
            const result = service.getRenameInfo(virtualFile.fileName, position, preferences);
            return result.canRename
              ? mapping
                  .span(virtualFile.fileName)(result.triggerSpan)
                  .pipe(
                    Option.map(triggerSpan => ({
                      ...result,
                      triggerSpan,
                      displayName: mapping.text(result.displayName),
                      fullDisplayName: mapping.text(result.fullDisplayName),
                      fileToRename: result.fileToRename && mapping.fileName(result.fileToRename)
                    }))
                  )
              : Option.some(result);
          })
        ),
        () => withoutVirtualFiles(() => service.getRenameInfo(sourceFile, sourcePosition, preferences))
      ),
    // These requests never observe generated modules, even in project-wide scans.
    getSyntacticDiagnostics: (...args) => withoutVirtualFiles(() => service.getSyntacticDiagnostics(...args)),
    getCompletionEntrySymbol: (...args) => withoutVirtualFiles(() => service.getCompletionEntrySymbol(...args)),
    getFileReferences: (...args) => withoutVirtualFiles(() => service.getFileReferences(...args)),
    getSemanticDiagnostics: (file, ...args) =>
      filterFrameworkParameterDiagnostics(file)(
        withoutVirtualFiles(() => service.getSemanticDiagnostics(file, ...args))
      ),
    getSuggestionDiagnostics: (file, ...args) =>
      filterFrameworkParameterDiagnostics(file)(
        withoutVirtualFiles(() => service.getSuggestionDiagnostics(file, ...args))
      ),
    // ConfiguredProject.updateGraph emits config diagnostics after updating its program.
    // Changing roots from that callback replaces the just-built virtual-file program.
    // These diagnostics describe compiler options/global types, never callback inference.
    getCompilerOptionsDiagnostics: (...args) => service.getCompilerOptionsDiagnostics(...args),
    getFormattingEditsForDocument: (...args) =>
      withoutVirtualFiles(() => service.getFormattingEditsForDocument(...args)),
    getFormattingEditsForRange: (...args) => withoutVirtualFiles(() => service.getFormattingEditsForRange(...args)),
    getFormattingEditsAfterKeystroke: (...args) =>
      withoutVirtualFiles(() => service.getFormattingEditsAfterKeystroke(...args)),
    getIndentationAtPosition: (...args) => withoutVirtualFiles(() => service.getIndentationAtPosition(...args)),
    getDocCommentTemplateAtPosition: (...args) =>
      withoutVirtualFiles(() => service.getDocCommentTemplateAtPosition(...args)),
    getNameOrDottedNameSpan: (...args) => withoutVirtualFiles(() => service.getNameOrDottedNameSpan(...args)),
    getBreakpointStatementAtPosition: (...args) =>
      withoutVirtualFiles(() => service.getBreakpointStatementAtPosition(...args)),
    getSpanOfEnclosingComment: (...args) => withoutVirtualFiles(() => service.getSpanOfEnclosingComment(...args)),
    isValidBraceCompletionAtPosition: (...args) =>
      withoutVirtualFiles(() => service.isValidBraceCompletionAtPosition(...args)),
    getJsxClosingTagAtPosition: (...args) => withoutVirtualFiles(() => service.getJsxClosingTagAtPosition(...args)),
    getLinkedEditingRangeAtPosition: (...args) =>
      withoutVirtualFiles(() => service.getLinkedEditingRangeAtPosition(...args)),
    toggleLineComment: (...args) => withoutVirtualFiles(() => service.toggleLineComment(...args)),
    toggleMultilineComment: (...args) => withoutVirtualFiles(() => service.toggleMultilineComment(...args)),
    commentSelection: (...args) => withoutVirtualFiles(() => service.commentSelection(...args)),
    uncommentSelection: (...args) => withoutVirtualFiles(() => service.uncommentSelection(...args)),
    getSupportedCodeFixes: (...args) => withoutVirtualFiles(() => service.getSupportedCodeFixes(...args)),
    getCodeFixesAtPosition: (...args) => withoutVirtualFiles(() => service.getCodeFixesAtPosition(...args)),
    getCombinedCodeFix: (...args) => withoutVirtualFiles(() => service.getCombinedCodeFix(...args)),
    getApplicableRefactors: (...args) => withoutVirtualFiles(() => service.getApplicableRefactors(...args)),
    getEditsForRefactor: (...args) => withoutVirtualFiles(() => service.getEditsForRefactor(...args)),
    getMoveToRefactoringFileSuggestions: (...args) =>
      withoutVirtualFiles(() => service.getMoveToRefactoringFileSuggestions(...args)),
    organizeImports: (...args) => withoutVirtualFiles(() => service.organizeImports(...args)),
    getEditsForFileRename: (...args) => withoutVirtualFiles(() => service.getEditsForFileRename(...args)),
    getPasteEdits: (...args) => withoutVirtualFiles(() => service.getPasteEdits(...args)),
    preparePasteEditsForFile: (...args) => withoutVirtualFiles(() => service.preparePasteEditsForFile(...args)),
    provideInlayHints: (...args) => withoutVirtualFiles(() => service.provideInlayHints(...args)),
    getNavigationBarItems: (...args) => withoutVirtualFiles(() => service.getNavigationBarItems(...args)),
    getNavigationTree: (...args) => withoutVirtualFiles(() => service.getNavigationTree(...args)),
    getNavigateToItems: (...args) => withoutVirtualFiles(() => service.getNavigateToItems(...args)),
    getOutliningSpans: (...args) => withoutVirtualFiles(() => service.getOutliningSpans(...args)),
    getTodoComments: (...args) => withoutVirtualFiles(() => service.getTodoComments(...args)),
    getBraceMatchingAtPosition: (...args) => withoutVirtualFiles(() => service.getBraceMatchingAtPosition(...args)),
    getSmartSelectionRange: (...args) => withoutVirtualFiles(() => service.getSmartSelectionRange(...args)),
    getDocumentHighlights: (...args) => withoutVirtualFiles(() => service.getDocumentHighlights(...args)),
    getImplementationAtPosition: (...args) => withoutVirtualFiles(() => service.getImplementationAtPosition(...args)),
    getSyntacticClassifications: methodWithoutVirtualFiles(service.getSyntacticClassifications.bind(service)),
    getSemanticClassifications: methodWithoutVirtualFiles(service.getSemanticClassifications.bind(service)),
    getEncodedSyntacticClassifications: (...args) =>
      withoutVirtualFiles(() => service.getEncodedSyntacticClassifications(...args)),
    getEncodedSemanticClassifications: (...args) =>
      withoutVirtualFiles(() => service.getEncodedSemanticClassifications(...args)),
    prepareCallHierarchy: (...args) => withoutVirtualFiles(() => service.prepareCallHierarchy(...args)),
    provideCallHierarchyIncomingCalls: (...args) =>
      withoutVirtualFiles(() => service.provideCallHierarchyIncomingCalls(...args)),
    provideCallHierarchyOutgoingCalls: (...args) =>
      withoutVirtualFiles(() => service.provideCallHierarchyOutgoingCalls(...args)),
    getEmitOutput: (...args) => withoutVirtualFiles(() => service.getEmitOutput(...args))
  };
};
