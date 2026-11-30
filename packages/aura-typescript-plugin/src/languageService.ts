/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Companions } from './companions.js';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import type ts from 'typescript/lib/tsserverlibrary.js';
import { createMapping, uniqueSpans } from './mapping.js';
import { isPrivate, toCompanionPosition } from './projection.js';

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
export const createLanguageService = (state: Companions, typescript: typeof ts): ts.LanguageService => {
  const service = state.service;
  const original = <A>(evaluate: () => A) => {
    // Keep raw TS cancellation/error identity. Running evaluate inside Effect.sync
    // would instead throw a FiberFailure that tsserver cannot recognize.
    using originalRoots = disposableScope();
    Effect.runSync(state.originalRoots.pipe(Scope.extend(originalRoots.scope)));
    return evaluate();
  };
  const originalMethod = <A extends (...args: never[]) => unknown>(method: A): A =>
    new Proxy(method, {
      apply: (target, _receiver, args) => original(() => Reflect.apply(target, service, args))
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
  const prepare = (file: string, position: number) => {
    const companions = Effect.runSync(state.sync());
    const mapping = createMapping(companions);
    return Option.fromNullable(companions.find(entry => entry.sourceFileName === file)).pipe(
      Option.flatMap(companion =>
        toCompanionPosition(companion)(position).pipe(
          Option.map(generatedPosition => ({ companion, position: generatedPosition, mapping }))
        )
      )
    );
  };
  const supplemental = <A>(
    sourceFile: string,
    sourcePosition: number,
    read: (file: string, position: number) => A | undefined,
    map: (mapping: ReturnType<typeof createMapping>, file: string, value: A) => Option.Option<A>
  ) =>
    prepare(sourceFile, sourcePosition).pipe(
      Option.flatMap(({ companion, position, mapping }) =>
        Option.fromNullable(read(companion.fileName, position)).pipe(
          Option.flatMap(value => map(mapping, companion.fileName, value))
        )
      )
    );
  const helperTarget = (sourceFile: string, sourcePosition: number) =>
    prepare(sourceFile, sourcePosition).pipe(
      Option.filter(({ companion, position, mapping }) =>
        (service.getDefinitionAtPosition(companion.fileName, position) ?? []).some(definition => {
          const target = mapping.companionFor(definition.fileName);
          return Boolean(
            target &&
            Option.exists(mapping.documentSpan(definition), mapped =>
              target.helperDeclarations.some(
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
    helperTarget(sourceFile, sourcePosition).pipe(
      Option.flatMap(({ companion, position, mapping }) =>
        Option.fromNullable(read(companion.fileName, position)).pipe(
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
    supplemental(file, position, read, (mapping, _file, values) =>
      Option.all(values.map(mapping.documentSpan)).pipe(Option.map(uniqueSpans))
    );
  const signatureHelp = (
    companion: Parameters<typeof toCompanionPosition>[0],
    position: number,
    options: ts.SignatureHelpItemsOptions | undefined
  ) => {
    // Raw SDK calls belong outside Effect execution, just like original().
    // TypeScript recognizes cancellation by exception identity, not its message.
    const program = service.getProgram();
    const source = program?.getSourceFile(companion.fileName);
    if (!isUndefined(program) && !isUndefined(source)) {
      const callee = signatureCallee(typescript, position)(source);
      // TS can use its global name fallback before lazily contextualizing short
      // callbacks. Resolve only this call's callee in this same program first.
      // Never resolve the generated wrapper or prime unrelated requests.
      if (!isUndefined(callee) && callee.getStart(source) >= companion.generatedStart)
        program.getTypeChecker().getTypeAtLocation(callee);
    }
    return service.getSignatureHelpItems(companion.fileName, position, options);
  };
  return {
    // Future TypeScript methods retain the injected implementation, not a stub.
    ...service,
    getCompletionsAtPosition: (file, position, options, formatting) => {
      const base = original(() => service.getCompletionsAtPosition(file, position, options, formatting));
      return Option.match(prepare(file, position), {
        onNone: () => base,
        onSome: ({ companion, position: generatedPosition, mapping }) => {
          const result = service.getCompletionsAtPosition(companion.fileName, generatedPosition, options, formatting);
          if (result?.isMemberCompletion !== true) return base;
          const optionalReplacementSpan = mapping.optionalSpan(companion.fileName)(result.optionalReplacementSpan);
          if (Option.isNone(optionalReplacementSpan)) return base;
          const entries = result.entries.flatMap(entry => {
            const safeEntry = { ...entry, symbol: undefined };
            if (
              !isUndefined(entry.source) ||
              entry.kind === typescript.ScriptElementKind.warning ||
              isPrivate(JSON.stringify(safeEntry))
            )
              return [];
            return Option.toArray(
              mapping
                .optionalSpan(companion.fileName)(entry.replacementSpan)
                .pipe(
                  Option.map(replacementSpan => ({
                    ...safeEntry,
                    replacementSpan,
                    symbol: undefined,
                    data: {
                      exportName: entry.name,
                      moduleSpecifier: file,
                      auraCompletion: { file, position, name: entry.name, version: state.version() }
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
          original(() =>
            service.getCompletionEntryDetails(file, position, name, formatting, source, preferences, data)
          ),
        onSome: ({ auraCompletion: origin }) => {
          const prepared = prepare(file, position);
          if (
            origin.file !== file ||
            origin.position !== position ||
            origin.name !== name ||
            origin.version !== state.version()
          )
            return undefined;
          return Option.getOrUndefined(
            prepared.pipe(
              Option.flatMap(({ companion, position: generatedPosition, mapping }) =>
                Option.fromNullable(
                  service.getCompletionEntryDetails(
                    companion.fileName,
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
        supplemental(
          sourceFile,
          sourcePosition,
          (file, position) => service.getQuickInfoAtPosition(file, position, maximumLength),
          (mapping, file, value) => mapping.quickInfo(file)(value)
        ),
        () => original(() => service.getQuickInfoAtPosition(sourceFile, sourcePosition, maximumLength))
      ),
    getSignatureHelpItems: (sourceFile, sourcePosition, options) =>
      Option.getOrElse(
        prepare(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ companion, position, mapping }) =>
            Option.fromNullable(signatureHelp(companion, position, options)).pipe(
              Option.flatMap(mapping.signature(companion.fileName))
            )
          )
        ),
        () => original(() => service.getSignatureHelpItems(sourceFile, sourcePosition, options))
      ),
    getDefinitionAtPosition: (file, position) =>
      Option.getOrElse(definitions(file, position, service.getDefinitionAtPosition.bind(service)), () =>
        original(() => service.getDefinitionAtPosition(file, position))
      ),
    getTypeDefinitionAtPosition: (file, position) =>
      Option.getOrElse(definitions(file, position, service.getTypeDefinitionAtPosition.bind(service)), () =>
        original(() => service.getTypeDefinitionAtPosition(file, position))
      ),
    getDefinitionAndBoundSpan: (sourceFile, sourcePosition) =>
      Option.getOrElse(
        supplemental(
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
        () => original(() => service.getDefinitionAndBoundSpan(sourceFile, sourcePosition))
      ),
    getReferencesAtPosition: (file, position) =>
      Option.getOrElse(helperLocations(file, position, service.getReferencesAtPosition.bind(service)), () =>
        original(() => service.getReferencesAtPosition(file, position))
      ),
    findReferences: (sourceFile, sourcePosition) =>
      Option.getOrElse(
        helperTarget(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ companion, position, mapping }) =>
            Option.fromNullable(service.findReferences(companion.fileName, position)).pipe(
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
        () => original(() => service.findReferences(sourceFile, sourcePosition))
      ),
    findRenameLocations: (sourceFile, sourcePosition, strings, comments, preferences) =>
      Option.getOrElse(
        helperLocations(sourceFile, sourcePosition, (file, position) =>
          renameLocations(file, position, strings, comments, preferences)
        ),
        () => original(() => renameLocations(sourceFile, sourcePosition, strings, comments, preferences))
      ),
    getRenameInfo: (sourceFile, sourcePosition, preferences) =>
      Option.getOrElse(
        helperTarget(sourceFile, sourcePosition).pipe(
          Option.flatMap(({ companion, position, mapping }): Option.Option<ts.RenameInfo> => {
            const result = service.getRenameInfo(companion.fileName, position, preferences);
            return result.canRename
              ? mapping
                  .span(companion.fileName)(result.triggerSpan)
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
        () => original(() => service.getRenameInfo(sourceFile, sourcePosition, preferences))
      ),
    // These requests never observe generated modules, even in project-wide scans.
    getSyntacticDiagnostics: (...args) => original(() => service.getSyntacticDiagnostics(...args)),
    getCompletionEntrySymbol: (...args) => original(() => service.getCompletionEntrySymbol(...args)),
    getFileReferences: (...args) => original(() => service.getFileReferences(...args)),
    getSemanticDiagnostics: (...args) => original(() => service.getSemanticDiagnostics(...args)),
    getSuggestionDiagnostics: (...args) => original(() => service.getSuggestionDiagnostics(...args)),
    // ConfiguredProject.updateGraph emits config diagnostics after updating its program.
    // Changing roots from that callback replaces the just-built companion program.
    // These diagnostics describe compiler options/global types, never callback inference.
    getCompilerOptionsDiagnostics: (...args) => service.getCompilerOptionsDiagnostics(...args),
    getFormattingEditsForDocument: (...args) => original(() => service.getFormattingEditsForDocument(...args)),
    getFormattingEditsForRange: (...args) => original(() => service.getFormattingEditsForRange(...args)),
    getFormattingEditsAfterKeystroke: (...args) => original(() => service.getFormattingEditsAfterKeystroke(...args)),
    getIndentationAtPosition: (...args) => original(() => service.getIndentationAtPosition(...args)),
    getDocCommentTemplateAtPosition: (...args) => original(() => service.getDocCommentTemplateAtPosition(...args)),
    getNameOrDottedNameSpan: (...args) => original(() => service.getNameOrDottedNameSpan(...args)),
    getBreakpointStatementAtPosition: (...args) => original(() => service.getBreakpointStatementAtPosition(...args)),
    getSpanOfEnclosingComment: (...args) => original(() => service.getSpanOfEnclosingComment(...args)),
    isValidBraceCompletionAtPosition: (...args) => original(() => service.isValidBraceCompletionAtPosition(...args)),
    getJsxClosingTagAtPosition: (...args) => original(() => service.getJsxClosingTagAtPosition(...args)),
    getLinkedEditingRangeAtPosition: (...args) => original(() => service.getLinkedEditingRangeAtPosition(...args)),
    toggleLineComment: (...args) => original(() => service.toggleLineComment(...args)),
    toggleMultilineComment: (...args) => original(() => service.toggleMultilineComment(...args)),
    commentSelection: (...args) => original(() => service.commentSelection(...args)),
    uncommentSelection: (...args) => original(() => service.uncommentSelection(...args)),
    getSupportedCodeFixes: (...args) => original(() => service.getSupportedCodeFixes(...args)),
    getCodeFixesAtPosition: (...args) => original(() => service.getCodeFixesAtPosition(...args)),
    getCombinedCodeFix: (...args) => original(() => service.getCombinedCodeFix(...args)),
    getApplicableRefactors: (...args) => original(() => service.getApplicableRefactors(...args)),
    getEditsForRefactor: (...args) => original(() => service.getEditsForRefactor(...args)),
    getMoveToRefactoringFileSuggestions: (...args) =>
      original(() => service.getMoveToRefactoringFileSuggestions(...args)),
    organizeImports: (...args) => original(() => service.organizeImports(...args)),
    getEditsForFileRename: (...args) => original(() => service.getEditsForFileRename(...args)),
    getPasteEdits: (...args) => original(() => service.getPasteEdits(...args)),
    preparePasteEditsForFile: (...args) => original(() => service.preparePasteEditsForFile(...args)),
    provideInlayHints: (...args) => original(() => service.provideInlayHints(...args)),
    getNavigationBarItems: (...args) => original(() => service.getNavigationBarItems(...args)),
    getNavigationTree: (...args) => original(() => service.getNavigationTree(...args)),
    getNavigateToItems: (...args) => original(() => service.getNavigateToItems(...args)),
    getOutliningSpans: (...args) => original(() => service.getOutliningSpans(...args)),
    getTodoComments: (...args) => original(() => service.getTodoComments(...args)),
    getBraceMatchingAtPosition: (...args) => original(() => service.getBraceMatchingAtPosition(...args)),
    getSmartSelectionRange: (...args) => original(() => service.getSmartSelectionRange(...args)),
    getDocumentHighlights: (...args) => original(() => service.getDocumentHighlights(...args)),
    getImplementationAtPosition: (...args) => original(() => service.getImplementationAtPosition(...args)),
    getSyntacticClassifications: originalMethod(service.getSyntacticClassifications.bind(service)),
    getSemanticClassifications: originalMethod(service.getSemanticClassifications.bind(service)),
    getEncodedSyntacticClassifications: (...args) =>
      original(() => service.getEncodedSyntacticClassifications(...args)),
    getEncodedSemanticClassifications: (...args) => original(() => service.getEncodedSemanticClassifications(...args)),
    prepareCallHierarchy: (...args) => original(() => service.prepareCallHierarchy(...args)),
    provideCallHierarchyIncomingCalls: (...args) => original(() => service.provideCallHierarchyIncomingCalls(...args)),
    provideCallHierarchyOutgoingCalls: (...args) => original(() => service.provideCallHierarchyOutgoingCalls(...args)),
    getEmitOutput: (...args) => original(() => service.getEmitOutput(...args))
  };
};
