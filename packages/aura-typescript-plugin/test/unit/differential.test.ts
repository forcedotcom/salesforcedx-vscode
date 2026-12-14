/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import ts from 'typescript/lib/tsserverlibrary.js';
import {
  completion,
  controllerFile,
  controllerText,
  display,
  helperFile,
  makeSession,
  rendererFile
} from '../sessionHarness.js';

const plainFile = '/workspace/plain.js';
const plainText = `import { z } from './z.js';
import { a } from './a.js';
// TODO ordinary code
/** @param {number} value */
function double(value) { return value * 2; }
const answer = double('wrong');
/** @type {{name: string}} */
const invalid = {};
double(3);
`;
const diagnosticJSON = (values: readonly ts.Diagnostic[]) =>
  JSON.stringify(values, (key, value: unknown) =>
    key === 'file' && typeof value === 'object' && value !== null && 'fileName' in value ? value.fileName : value
  );
const applyChanges = (text: string, edits: readonly ts.TextChange[]) =>
  edits
    .toSorted((left, right) => right.span.start - left.span.start)
    .reduce(
      (result, edit) =>
        result.slice(0, edit.span.start) + edit.newText + result.slice(edit.span.start + edit.span.length),
      text
    );

describe('off/on equality except proven framework-parameter implicit-any diagnostics', () => {
  it.each([controllerFile, rendererFile, helperFile])(
    'preserves object this, inferred returns and exact definitions in %s',
    file => {
      const text =
        "({value:1,run:function(c,e,h){const result=this.other(); result.toUpperCase();}, other:function(){return 'ok';}});";
      const files = new Map([[file, text]]);
      const off = makeSession({ enabled: false, files });
      const on = makeSession({ files });
      [off, on].forEach(session => session.open(file));
      const read = (session: ReturnType<typeof makeSession>) => ({
        members: completion(session, file, text, 'this.')
          ?.entries.map(entry => entry.name)
          .toSorted(),
        result: session.service.getQuickInfoAtPosition(file, text.indexOf('result=this')),
        definition: session.service.getDefinitionAtPosition(file, text.indexOf('this.other') + 6),
        signature: session.service.getSignatureHelpItems(file, text.indexOf('result.') + 'result.'.length, undefined),
        strings: completion(session, file, text, 'result.')
          ?.entries.map(entry => entry.name)
          .toSorted()
      });
      const expected = read(off);
      expect(expected.members).toEqual(['other', 'run', 'value']);
      expect(display(expected.result)).toContain('string');
      expect(expected.strings).toContain('toUpperCase');
      expect(expected.definition).toContainEqual(
        expect.objectContaining({ fileName: file, textSpan: { start: text.indexOf('other:function'), length: 5 } })
      );
      expect(read(on)).toEqual(expected);
      // This controller's three framework parameters now have concrete types.
      // Renderer arity differs here; its third parameter and all helper parameters
      // still belong to the original checker. Keep exact equality for everything else.
      const typedParameters = new Set(
        file === controllerFile ? ['c,e,h', 'e,h', 'h){'].map(needle => text.indexOf(needle)) : []
      );
      expect(diagnosticJSON(on.service.getSemanticDiagnostics(file))).toEqual(
        diagnosticJSON(
          off.service
            .getSemanticDiagnostics(file)
            .filter(value => !(value.code === 7006 && typedParameters.has(value.start!)))
        )
      );
      expect(on.service.getProgram()?.getSourceFile(file)?.text).toBe(text);
      [off, on].forEach(session => session.close());
    }
  );

  it('preserves super and explicit this/parameter JSDoc in an Aura callback', () => {
    const text = `({
      run(c,e,h) { const result=super.toString(); result.toUpperCase(); },
      /** @this {{other:()=>number}} @param {number} c */
      explicit:function(c,e,h) { const answer=this.other(); c.toFixed(); answer.toFixed(); },
      other:function(){return 'ok';}
    });`;
    const files = new Map([[controllerFile, text]]);
    const off = makeSession({ enabled: false, files });
    const on = makeSession({ files });
    const read = (session: ReturnType<typeof makeSession>) =>
      ['super.toString', 'result=super', 'answer=this', 'c.toFixed'].map(needle =>
        session.service.getQuickInfoAtPosition(
          controllerFile,
          text.indexOf(needle) + (needle === 'super.toString' ? 8 : 0)
        )
      );
    expect(read(on)).toEqual(read(off));
    expect(display(read(on)[2])).toContain('number');
    [off, on].forEach(session => session.close());
  });

  it('propagates contextual callback types through this calls rather than returning original untyped results', () => {
    const text =
      '({value:1,run:function(c,e,h){const result=this.other(c); result.toUpperCase();}, other:function(c){return c.getGlobalId();}, /** @param {string} text */ annotated:function(text){return text.toUpperCase();}});';
    const on = makeSession({
      files: new Map([
        [controllerFile, text],
        [
          '/workspace/jsconfig.json',
          '{"compilerOptions":{"allowJs":true,"checkJs":true,"noEmit":true},"include":["aura/**/*.js"]}'
        ]
      ])
    });
    expect(display(on.service.getQuickInfoAtPosition(controllerFile, text.indexOf('result=this')))).toContain('string');
    expect(display(on.service.getQuickInfoAtPosition(controllerFile, text.indexOf('c.getGlobalId')))).toContain(
      'Aura.Component'
    );
    expect(completion(on, controllerFile, text, 'result.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'toUpperCase' })
    );
    on.close();
  });

  it('preserves the actual TypeScript cancellation exception and restores virtual-file availability', () => {
    const session = makeSession();
    session.cancel();
    expect(() => session.service.getSemanticDiagnostics(controllerFile)).toThrow(ts.OperationCanceledException);
    session.resetCancellation();
    expect(
      session.service.getQuickInfoAtPosition(controllerFile, controllerText.indexOf('component,'))?.displayParts
    ).toBeDefined();
    expect(session.service.getProgram()?.getSourceFile(controllerFile)?.text).toBe(controllerText);
    session.close();
  });

  it('keeps generic diagnostics, edits and project-wide scans on original programs', () => {
    const files = new Map([
      [plainFile, plainText],
      ['/workspace/a.js', 'export const a = 1;'],
      ['/workspace/z.js', 'export const z = 2;']
    ]);
    const off = makeSession({ enabled: false, files });
    const on = makeSession({ files });
    [off, on].forEach(session => session.open(plainFile));
    const read = (session: ReturnType<typeof makeSession>) => {
      const service = session.service;
      const span = { start: 0, length: plainText.length };
      const position = plainText.indexOf('double(value)') + 2;
      const call = plainText.indexOf("double('wrong')");
      const semantic = service.getSemanticDiagnostics(plainFile);
      const format = service.getFormattingEditsForDocument(plainFile, {
        indentSize: 2,
        tabSize: 2,
        convertTabsToSpaces: true
      });
      const fixes = semantic.flatMap(diagnostic =>
        service.getCodeFixesAtPosition(
          plainFile,
          diagnostic.start ?? 0,
          (diagnostic.start ?? 0) + (diagnostic.length ?? 0),
          [diagnostic.code],
          {},
          {}
        )
      );
      const range = { pos: call, end: call + "double('wrong')".length };
      const applicable = service.getApplicableRefactors(plainFile, range, {});
      const extract = applicable.flatMap(candidate =>
        candidate.actions.flatMap(action =>
          action.name.includes('constant') && isUndefined(action.notApplicableReason)
            ? [{ refactor: candidate.name, action: action.name }]
            : []
        )
      )[0];
      const refactor = isNotUndefined(extract)
        ? service.getEditsForRefactor(plainFile, {}, range, extract.refactor, extract.action, {})
        : undefined;
      const imports = service.organizeImports({ type: 'file', fileName: plainFile }, {}, {});
      const combinedFixes = fixes.flatMap(fix =>
        isNotUndefined(fix.fixId)
          ? [service.getCombinedCodeFix({ type: 'file', fileName: plainFile }, fix.fixId, {}, {})]
          : []
      );
      return {
        semantic: diagnosticJSON(semantic),
        syntactic: diagnosticJSON(service.getSyntacticDiagnostics(plainFile)),
        suggestions: diagnosticJSON(service.getSuggestionDiagnostics(plainFile)),
        compiler: diagnosticJSON(service.getCompilerOptionsDiagnostics()),
        auraSemantic: diagnosticJSON(service.getSemanticDiagnostics(controllerFile)),
        format,
        formatted: applyChanges(plainText, format),
        rangeFormat: service.getFormattingEditsForRange(plainFile, 0, plainText.length, {}),
        keystrokeFormat: service.getFormattingEditsAfterKeystroke(plainFile, plainText.length, ';', {}),
        fixes,
        appliedFixes: fixes.map(fix => fix.changes.map(change => applyChanges(plainText, change.textChanges))),
        applicable,
        refactor,
        appliedRefactor: refactor?.edits.map(change => applyChanges(plainText, change.textChanges)),
        imports,
        appliedImports: imports.map(change => applyChanges(plainText, change.textChanges)),
        combinedFixes,
        appliedCombinedFixes: combinedFixes.flatMap(fix =>
          fix.changes.map(change => applyChanges(plainText, change.textChanges))
        ),
        pastePrepared: service.preparePasteEditsForFile(plainFile, [{ pos: 0, end: plainText.length }]),
        paste: service.getPasteEdits(
          {
            targetFile: plainFile,
            pastedText: ['double(4);'],
            pasteLocations: [{ pos: plainText.length, end: plainText.length }],
            copiedFrom: undefined,
            preferences: {}
          },
          {}
        ),
        selection: service.getSmartSelectionRange(plainFile, call),
        bar: service.getNavigationBarItems(plainFile),
        tree: service.getNavigationTree(plainFile),
        symbols: service.getNavigateToItems('double'),
        outline: service.getOutliningSpans(plainFile),
        hints: service.provideInlayHints(plainFile, span, {
          includeInlayParameterNameHints: 'all',
          includeInlayVariableTypeHints: true
        }),
        syntaxClassification: service.getSyntacticClassifications(plainFile, span),
        semanticClassification: service.getSemanticClassifications(plainFile, span),
        encodedSyntax: service.getEncodedSyntacticClassifications(plainFile, span),
        encodedSemantic: service.getEncodedSemanticClassifications(
          plainFile,
          span,
          ts.SemanticClassificationFormat.TwentyTwenty
        ),
        references: service.findReferences(plainFile, position),
        simpleReferences: service.getReferencesAtPosition(plainFile, position),
        fileReferences: service.getFileReferences(plainFile),
        rename: service.findRenameLocations(plainFile, position, false, false, {}),
        renameInfo: service.getRenameInfo(plainFile, position, {}),
        highlights: service.getDocumentHighlights(plainFile, position, [plainFile, controllerFile]),
        fileRename: service.getEditsForFileRename(plainFile, '/workspace/renamed.js', {}, {}),
        lineComments: service.toggleLineComment(plainFile, { pos: 0, end: plainText.length }),
        multilineComments: service.toggleMultilineComment(plainFile, { pos: 0, end: plainText.length }),
        commentSelection: service.commentSelection(plainFile, { pos: 0, end: plainText.length }),
        uncommentSelection: service.uncommentSelection(plainFile, { pos: 0, end: plainText.length }),
        callHierarchy: service.prepareCallHierarchy(plainFile, position),
        incoming: service.provideCallHierarchyIncomingCalls(plainFile, position),
        outgoing: service.provideCallHierarchyOutgoingCalls(plainFile, position),
        emit: service.getEmitOutput(plainFile)
      };
    };
    const frameworkPositions = new Set(
      ['component,', 'event,', 'helper)'].map(needle => controllerText.indexOf(needle))
    );
    const expected = {
      ...read(off),
      // Only the three concrete framework parameters differ; preserve original
      // unknown-global errors, ordinary JS diagnostics, edits and project scans.
      auraSemantic: diagnosticJSON(
        off.service
          .getSemanticDiagnostics(controllerFile)
          .filter(value => !(value.code === 7006 && frameworkPositions.has(value.start!)))
      )
    };
    // Warm virtualFiles first; equality must survive repeated temporarily excluding and restoring virtual-file roots.
    expect(
      on.service.getQuickInfoAtPosition(controllerFile, controllerText.indexOf('component,'))?.displayParts
    ).toBeDefined();
    expect(read(on)).toEqual(expected);
    expect(read(on)).toEqual(expected);
    expect(expected.semantic).not.toBe('[]');
    expect(expected.semantic).toContain('relatedInformation');
    expect(expected.fixes.length).toBeGreaterThan(0);
    expect(expected.appliedFixes.flat().some(text => text !== plainText)).toBe(true);
    expect(expected.appliedRefactor?.some(text => text !== plainText)).toBe(true);
    expect(expected.appliedImports.some(text => text !== plainText)).toBe(true);
    expect(expected.appliedCombinedFixes.some(text => text !== plainText)).toBe(true);
    expect(expected.references?.length).toBeGreaterThan(0);
    expect(JSON.stringify(expected)).not.toContain('.__aura_typescript_');
    [off, on].forEach(session => session.close());
  });
});
