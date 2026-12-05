/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/encoding/Base64';
import * as Layer from 'effect/Layer';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as Random from 'effect/Random';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import type { SalesforceVSCodeServicesApiV2 } from '@salesforce/effect-ext-utils';

declare const AURA_WORKSPACE_FILES: unknown;
declare const AURA_COMMANDS_ONLY: boolean;
declare const AURA_TEMPLATES: boolean;
declare const AURA_LWC: boolean;
declare const AURA_OFF: boolean;
declare const AURA_DEVELOPMENT: boolean;
declare const AURA_COLD_HELPER_ONLY: boolean;

class HostAssertionError extends Schema.TaggedError<HostAssertionError>()('HostAssertionError', {
  message: Schema.String
}) {}

const assert = (message: string, condition: boolean) =>
  Effect.filterOrFail(
    Effect.succeed(condition),
    value => value,
    () => new HostAssertionError({ message })
  );
const controller = 'force-app/main/default/aura/Demo/DemoController.js';
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const logProductionEvidence = Effect.fn('productionAuraHost.logProductionEvidence')(function* (
  kind: 'EVIDENCE' | 'OFF' | 'COMMANDS',
  text: string
) {
  // Desktop's remote console drops oversized arguments even though the file write succeeds.
  // Bound each argument; a run ID and complete chunk count prevent partial/mixed captures.
  const runId = yield* Random.nextInt.pipe(Effect.map(value => value.toString(16)));
  const chunks = Encoding.encode(text).match(/.{1,8000}/g) ?? [];
  yield* Effect.forEach(chunks, (chunk, index) =>
    Effect.log(`AURA_PRODUCTION_${kind}_CHUNK_${runId}_${index}_${chunks.length}`, chunk)
  );
});
const requestLanguageFeatures = Effect.fn('productionAuraHost.requestLanguageFeatures')(function* (
  relative: string,
  needle: string
) {
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, relative);
  const document = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(uri));
  yield* Effect.tryPromise(() => vscode.window.showTextDocument(document));
  yield* assert(`Fixture token exists: ${relative}: ${needle}`, document.getText().includes(needle));
  const position = document.positionAt(document.getText().indexOf(needle) + needle.length);
  const completion = yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', uri, position)
  );
  const hover = yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position)
  );
  const definition = yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
      'vscode.executeDefinitionProvider',
      uri,
      position
    )
  );
  const signature = yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand<vscode.SignatureHelp>('vscode.executeSignatureHelpProvider', uri, position)
  );
  return {
    completion: completion?.items
      .map(item => ({
        label: typeof item.label === 'string' ? item.label : item.label.label,
        kind: item.kind,
        detail: item.detail,
        range: item.range,
        documentation: typeof item.documentation === 'string' ? item.documentation : item.documentation?.value
      }))
      .filter(item =>
        [
          'getToken',
          'getType',
          'addEventHandler',
          'setParam',
          'getName',
          'getBooleanValue',
          'initStorage',
          'getStorage',
          'getSize',
          'toFixed',
          'isEmpty',
          'getGlobalId',
          'getParam',
          'save',
          'newer',
          'other',
          'run',
          'fire',
          'formatDate',
          'toUpperCase',
          'c:Demo',
          'c:productioncard',
          'recordid',
          'nameOnly',
          'docsOnly',
          'c-demo',
          'c-productioncard',
          'aura:application',
          'aura:attribute'
        ].includes(item.label)
      ),
    hover: hover?.map(item => ({
      range: item.range,
      contents: item.contents.map(content => (typeof content === 'string' ? content : content.value))
    })),
    definition,
    signature
  };
});
type LanguageFeatureResults = Effect.Success<ReturnType<typeof requestLanguageFeatures>>;
const definitionTexts = (result: LanguageFeatureResults) =>
  Effect.forEach(result.definition ?? [], definition => {
    const uri = 'targetUri' in definition ? definition.targetUri : definition.uri;
    const range =
      'targetUri' in definition ? (definition.targetSelectionRange ?? definition.targetRange) : definition.range;
    return Effect.tryPromise(() => vscode.workspace.openTextDocument(uri)).pipe(
      Effect.map(document => ({ uri: uri.toString(), text: document.getText(range) }))
    );
  });
const hasCompletionItem = (result: LanguageFeatureResults, label: string, kind = vscode.CompletionItemKind.Method) =>
  result.completion?.some(item => item.label === label && item.kind === kind) ?? false;

const verifyAuraGenerationAndRename = Effect.fn('productionAuraHost.verifyAuraGenerationAndRename')(function* (
  folder: URI
) {
  const checks: Record<string, boolean> = {};
  const read = (relative: string) =>
    Effect.tryPromise(() => vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, relative))).pipe(
      Effect.map(bytes => new TextDecoder().decode(bytes))
    );
  yield* Effect.forEach(
    [
      ['sf.lightning.generate.app', 'ProductionApp', 'app'],
      ['sf.lightning.generate.aura.component', 'ProductionComponent', 'cmp'],
      ['sf.lightning.generate.event', 'ProductionEvent', 'evt'],
      ['sf.lightning.generate.interface', 'ProductionInterface', 'intf']
    ],
    ([command, name, suffix]) =>
      Effect.gen(function* () {
        yield* Effect.tryPromise(() =>
          vscode.commands.executeCommand(command, vscode.Uri.joinPath(folder, 'force-app/main/default/aura'))
        );
        const content = yield* read(`force-app/main/default/aura/${name}/${name}.${suffix}`).pipe(
          Effect.retry(Schedule.recurs(120).pipe(Schedule.addDelay(() => Effect.succeed('500 millis')))),
          Effect.result
        );
        checks[`template${suffix}`] = content._tag === 'Success' && content.success.includes('<aura:');
        if (content._tag === 'Failure') {
          yield* Effect.logError('Aura generation file missing', command, content.failure);
          return yield* content.failure;
        }
        // registerCommandWithRuntime starts a fiber; executeCommand does not await it.
        // The main file exists before the creator's final showTextDocument. Wait for that
        // real UI transition so it cannot steal focus from the following command's prompt.
        const expectedEditor = vscode.Uri.joinPath(folder, `force-app/main/default/aura/${name}/${name}.${suffix}`);
        yield* Effect.sync(() => vscode.window.activeTextEditor?.document.uri.toString()).pipe(
          Effect.filterOrFail(
            uri => uri === expectedEditor.toString(),
            uri =>
              new HostAssertionError({
                message: `${command} has not opened ${expectedEditor.toString()}; active: ${uri}`
              })
          ),
          Effect.retry(Schedule.recurs(120).pipe(Schedule.addDelay(() => Effect.succeed('500 millis'))))
        );
        yield* Effect.log('Aura creator opened generated file', expectedEditor.toString());
      })
  );
  yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand(
      'sf.lightning.aura.rename',
      vscode.Uri.joinPath(folder, 'force-app/main/default/aura/ProductionComponent/ProductionComponent.cmp')
    )
  );
  const renamed = yield* read(
    'force-app/main/default/aura/RenamedProductionComponent/RenamedProductionComponent.cmp'
  ).pipe(Effect.retry(Schedule.recurs(120).pipe(Schedule.addDelay(() => Effect.succeed('500 millis')))), Effect.result);
  checks.bundleRename = renamed._tag === 'Success' && renamed.success.includes('<aura:component');
  return checks;
});

const environment = () => ({
  host: AURA_DEVELOPMENT ? 'development' : vscode.env.uiKind === vscode.UIKind.Web ? 'browser' : 'desktop',
  vscodeVersion: vscode.version,
  nodeProcess: typeof process,
  crossOriginIsolated: globalThis.crossOriginIsolated,
  uiKind: vscode.env.uiKind,
  isRemote: isNotUndefined(vscode.env.remoteName),
  workspaceUri: vscode.workspace.workspaceFolders![0].uri.toString(),
  remoteName: vscode.env.remoteName,
  extensions: vscode.extensions.all
    .filter(item => item.isActive)
    .map(item => ({ id: item.id, uri: item.extensionUri.toString() }))
});

const replaceDocument = Effect.fn('productionAuraHost.replaceDocument')(function* (
  document: vscode.TextDocument,
  text: string
) {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    document.uri,
    new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)),
    text
  );
  yield* Effect.tryPromise(() => vscode.workspace.applyEdit(edit)).pipe(
    Effect.flatMap(applied => assert('Fixture edit applied', applied))
  );
});

const verifyColdHelperHover = Effect.fn('productionAuraHost.verifyColdHelperHover')(function* (folder: URI) {
  const uri = vscode.Uri.joinPath(folder, 'force-app/main/default/aura/contactRow/contactRowController.js');
  const helperUri = vscode.Uri.joinPath(folder, 'force-app/main/default/aura/contactRow/contactRowHelper.js');
  const helperBytes = yield* Effect.tryPromise(() => vscode.workspace.fs.readFile(helperUri));
  const helperText = new TextDecoder().decode(helperBytes);
  const document = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(uri));
  yield* Effect.tryPromise(() => vscode.window.showTextDocument(document));
  const original = document.getText();
  const position = document.positionAt(original.indexOf('fireSelection') + 4);
  const helperOpened = () =>
    vscode.workspace.textDocuments.some(candidate => candidate.uri.toString() === helperUri.toString());
  const awaitHover = Effect.fn('productionAuraHost.awaitColdHelperHover')(function* (
    accept: (text: string) => boolean
  ) {
    return yield* Effect.tryPromise(() =>
      vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position)
    ).pipe(
      Effect.map(
        result =>
          result
            ?.flatMap(item => item.contents.map(content => (typeof content === 'string' ? content : content.value)))
            .join('\n') ?? ''
      ),
      Effect.filterOrFail(accept, text => new HostAssertionError({ message: `Unexpected helper hover: ${text}` })),
      Effect.retry(Schedule.recurs(60).pipe(Schedule.addDelay(() => Effect.succeed('500 millis'))))
    );
  });
  yield* assert('Sibling helper initially unopened', !helperOpened());
  // The first and every readiness retry query the method itself: no component/event warm-up.
  const hover = yield* awaitHover(
    text =>
      text.includes('fireSelection: (component: any) => void') &&
      text.includes('example text that should show up in hover')
  );
  const definitions = yield* Effect.tryPromise(() =>
    vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
      'vscode.executeDefinitionProvider',
      uri,
      position
    )
  );
  const locations = definitions?.map(definition =>
    'targetUri' in definition
      ? { uri: definition.targetUri.toString(), range: definition.targetSelectionRange ?? definition.targetRange }
      : { uri: definition.uri.toString(), range: definition.range }
  );
  const checks: Record<string, boolean> = {
    coldHelperMethodSignature: hover.includes('fireSelection: (component: any) => void'),
    coldHelperDocumentation: hover.includes('example text that should show up in hover'),
    coldHelperNeverOpened: !helperOpened(),
    coldHelperNativeDefinition:
      locations?.some(
        location =>
          location.uri === helperUri.toString() &&
          location.range.start.line === 2 &&
          location.range.start.character === 4 &&
          location.range.end.line === 2 &&
          location.range.end.character === 17
      ) ?? false,
    coldHelperControllerUnchanged: document.getText() === original,
    coldHelperFileUnchanged:
      new TextDecoder().decode(yield* Effect.tryPromise(() => vscode.workspace.fs.readFile(helperUri))) === helperText
  };
  yield* assert(yield* encode(checks), Object.values(checks).every(Boolean));
  if (AURA_COLD_HELPER_ONLY) {
    yield* Effect.acquireUseRelease(
      Effect.tryPromise(() => vscode.workspace.fs.delete(helperUri)),
      () =>
        Effect.gen(function* () {
          yield* awaitHover(text => text.includes('\nany\n'));
          checks.deletedHelperRemovesSignature = true;
          yield* Effect.tryPromise(() =>
            vscode.workspace.fs.writeFile(
              helperUri,
              new TextEncoder().encode(
                helperText.replace('example text that should show up in hover', 'Recreated helper documentation.')
              )
            )
          );
          yield* awaitHover(
            text =>
              text.includes('fireSelection: (component: any) => void') &&
              text.includes('Recreated helper documentation.')
          );
          checks.recreatedHelperRefreshesDocumentation = true;
        }),
      () => Effect.tryPromise(() => vscode.workspace.fs.writeFile(helperUri, helperBytes)).pipe(Effect.orDie)
    );
    const helperDocument = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(helperUri));
    yield* Effect.tryPromise(() => vscode.window.showTextDocument(helperDocument));
    yield* Effect.acquireUseRelease(
      replaceDocument(
        helperDocument,
        helperText
          .replace('example text that should show up in hover', 'Dirty helper documentation.')
          .replace('function(component)', 'function(component, dirtyCount)')
      ),
      () =>
        awaitHover(text => text.includes('dirtyCount: any') && text.includes('Dirty helper documentation.')).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              checks.dirtyHelperWithoutControllerEdit = document.getText() === original;
            })
          )
        ),
      () =>
        replaceDocument(helperDocument, helperText).pipe(
          Effect.andThen(Effect.tryPromise(() => helperDocument.save())),
          Effect.orDie
        )
    );
  }
  yield* assert(yield* encode(checks), Object.values(checks).every(Boolean));
  return { checks, hover, locations };
});

const awaitDiagnostics = Effect.fn('productionAuraHost.awaitDiagnostics')(function* (
  document: vscode.TextDocument,
  predicate: (diagnostics: readonly vscode.Diagnostic[]) => boolean
) {
  return yield* Effect.sync(() => vscode.languages.getDiagnostics(document.uri)).pipe(
    Effect.filterOrFail(
      predicate,
      diagnostics =>
        new HostAssertionError({
          message: `Diagnostics not ready for ${document.uri.toString()}: ${diagnostics.map(item => `${item.source}:${String(item.code)}:${item.message}`).join('; ')}`
        })
    ),
    Effect.retry(Schedule.recurs(30).pipe(Schedule.addDelay(() => Effect.succeed('1 second'))))
  );
});

const cssError = (item: vscode.Diagnostic) =>
  item.severity === vscode.DiagnosticSeverity.Error && /css/i.test(item.source ?? '');
const eventError = (item: vscode.Diagnostic) =>
  item.severity === vscode.DiagnosticSeverity.Error && /aura/i.test(item.source ?? '');

const verifyQaRegressions = Effect.fn('productionAuraHost.verifyQaRegressions')(function* (folder: URI) {
  const checks: Record<string, boolean> = {};
  const markup = 'force-app/main/default/aura/Qa/Qa.cmp';
  const document = yield* Effect.tryPromise(() =>
    vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, markup))
  );
  checks.auraLanguageId = document.languageId === 'aura';
  const tags = yield* Effect.forEach(['<c:De', '</c:De'], needle => requestLanguageFeatures(markup, needle));
  const tagDefinitions = yield* Effect.forEach(tags, definitionTexts);
  checks.localOpeningAndClosingTagDefinition = tagDefinitions.every(definitions =>
    definitions.some(definition => definition.uri.endsWith('/Demo/Demo.cmp'))
  );
  const implemented = yield* requestLanguageFeatures(markup, 'implements="c:QaNamedEn');
  checks.interfaceDefinition = (yield* definitionTexts(implemented)).some(definition =>
    definition.uri.endsWith('/QaNamedEntry.intf')
  );
  checks.interfaceHover =
    implemented.hover?.some(hover => hover.contents.some(text => text.includes('Named interface documentation'))) ??
    false;
  const cssDiagnostics = yield* awaitDiagnostics(document, diagnostics => diagnostics.some(cssError));
  const cssValueStart = document.getText().indexOf('color red');
  checks.literalCssValidated = cssDiagnostics.some(
    item =>
      cssError(item) &&
      document.offsetAt(item.range.start) >= cssValueStart &&
      document.offsetAt(item.range.end) <= cssValueStart + 'color red'.length
  );
  checks.componentStyleNotCss = !cssDiagnostics.some(
    item => cssError(item) && document.getText(item.range).includes('currency')
  );
  const originalMarkup = document.getText();
  yield* Effect.acquireUseRelease(
    replaceDocument(document, originalMarkup.replace('color red', 'color: red')),
    () => awaitDiagnostics(document, diagnostics => !diagnostics.some(cssError)),
    () => replaceDocument(document, originalMarkup).pipe(Effect.orDie)
  );
  checks.literalCssClears = true;
  yield* Effect.acquireUseRelease(
    replaceDocument(document, '<aura:component><lightning:icon size="massive"/></aura:component>'),
    () =>
      Effect.gen(function* () {
        const invalidIcon = yield* awaitDiagnostics(document, diagnostics =>
          diagnostics.some(item => eventError(item) && document.getText(item.range) === 'massive')
        );
        checks.iconInvalidExactRange = invalidIcon.some(
          item => eventError(item) && document.getText(item.range) === 'massive'
        );
        const position = document.positionAt(document.getText().indexOf('massive') + 1);
        const completion = yield* Effect.tryPromise(() =>
          vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider',
            document.uri,
            position
          )
        );
        checks.iconSchemaCompletions = ['xx-small', 'x-small', 'small', 'medium', 'large'].every(label =>
          completion?.items.some(item => item.label === label)
        );
        const hoverText = yield* Effect.tryPromise(() =>
          vscode.commands.executeCommand<vscode.Hover[]>(
            'vscode.executeHoverProvider',
            document.uri,
            document.positionAt(document.getText().indexOf('size') + 1)
          )
        ).pipe(
          Effect.map(
            hovers =>
              hovers
                ?.flatMap(hover =>
                  hover.contents.map(content => (typeof content === 'string' ? content : content.value))
                )
                .join('\n') ?? ''
          )
        );
        checks.iconSchemaHover = ['Allowed values:', 'xx-small', 'Default:', 'medium'].every(text =>
          hoverText.includes(text)
        );
        yield* replaceDocument(document, '<aura:component><lightning:icon size="xx-small"/></aura:component>');
        yield* awaitDiagnostics(document, diagnostics => !diagnostics.some(eventError));
        checks.iconCorrectionClears = true;
        yield* Effect.forEach(
          [
            ['avatar', 'xx-small'],
            ['spinner', 'x-small']
          ],
          ([tag, size]) =>
            Effect.gen(function* () {
              yield* replaceDocument(document, `<aura:component><lightning:${tag} size="${size}"/></aura:component>`);
              yield* awaitDiagnostics(document, diagnostics =>
                diagnostics.some(item => eventError(item) && document.getText(item.range) === size)
              );
              checks[`${tag}ComponentSpecificSize`] = true;
            })
        );
        yield* replaceDocument(
          document,
          '<aura:component><lightning:button variant="brand"/><lightning:formattedDateTime month="numeric"/><lightning:helptext iconVariant="bare"/></aura:component>'
        );
        yield* awaitDiagnostics(document, diagnostics => !diagnostics.some(eventError));
        checks.schemaRepresentativeValuesAccepted = true;
        yield* Effect.forEach(
          [
            ['integerFraction', '<lightning:layoutItem size="1.5"/>', '1.5'],
            ['integerRange', '<lightning:layoutItem size="13"/>', '13'],
            ['booleanLiteral', '<lightning:button disabled="6"/>', '6'],
            ['attributeAccess', '<aura:attribute name="entry" type="String" access="corgi"/>', 'corgi'],
            ['integerArray', '<aura:attribute name="entries" type="Integer[]" default="[\'oops\']"/>', "['oops']"]
          ],
          ([name, content, invalid]) =>
            Effect.gen(function* () {
              yield* replaceDocument(document, `<aura:component>${content}</aura:component>`);
              yield* awaitDiagnostics(document, diagnostics =>
                diagnostics.some(item => eventError(item) && document.getText(item.range) === invalid)
              );
              checks[`${name}Rejected`] = true;
              yield* replaceDocument(document, '<aura:component/>');
              yield* awaitDiagnostics(document, diagnostics => !diagnostics.some(eventError));
              checks[`${name}CorrectionClears`] = true;
            })
        );
        yield* replaceDocument(
          document,
          '<aura:component><lightning:formattedNumber style="percent-fixed"/><lightning:dualListbox messageWhenValueMissing="Choose an entry"/><lightning:formattedPhone value="+14255550155"/><lightning:layoutItem><aura:set attribute="size">6</aura:set></lightning:layoutItem></aura:component>'
        );
        yield* awaitDiagnostics(document, diagnostics => !diagnostics.some(eventError));
        checks.catalogCorrectedVendorTypesAccepted = true;
      }),
    () => replaceDocument(document, originalMarkup).pipe(Effect.orDie)
  );
  const event = yield* Effect.tryPromise(() =>
    vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, 'force-app/main/default/aura/QaEvent/QaEvent.evt'))
  );
  yield* Effect.tryPromise(() => vscode.window.showTextDocument(event));
  const originalEvent = event.getText();
  const invalidEvent = yield* Effect.acquireUseRelease(
    replaceDocument(event, originalEvent.replace('COMPONENT', 'FOO')),
    () =>
      awaitDiagnostics(event, diagnostics =>
        diagnostics.some(item => eventError(item) && event.getText(item.range) === 'FOO')
      ),
    () => replaceDocument(event, originalEvent).pipe(Effect.orDie)
  );
  checks.invalidEventExactRange = invalidEvent.some(
    item =>
      eventError(item) &&
      item.range.start.character === originalEvent.indexOf('COMPONENT') &&
      item.range.end.character === originalEvent.indexOf('COMPONENT') + 3
  );
  yield* awaitDiagnostics(event, diagnostics => !diagnostics.some(eventError));
  checks.eventClearsAfterEdit = true;
  checks.qaBuffersRestored = document.getText() === originalMarkup && event.getText() === originalEvent;
  // Source run:web preserves its auth-compatible browser flags, not packaged web's COI.
  if (AURA_DEVELOPMENT && vscode.env.uiKind === vscode.UIKind.Web && !globalThis.crossOriginIsolated)
    return { checks, tags, implemented, cssDiagnostics, invalidEvent };
  const generic = yield* Effect.tryPromise(() =>
    vscode.workspace.openTextDocument(
      vscode.Uri.joinPath(folder, 'force-app/main/default/aura/GenericError/GenericErrorHelper.js')
    )
  );
  yield* Effect.tryPromise(() => vscode.window.showTextDocument(generic));
  const genericDiagnostics = yield* awaitDiagnostics(generic, diagnostics =>
    diagnostics.some(item => item.code === 2339)
  );
  checks.genericJsErrorsRemain = genericDiagnostics.some(item => item.code === 2339);
  checks.noDefaultImplicitAnyNoise = !genericDiagnostics.some(item => item.code === 7006);
  const parameterHintsFile = 'force-app/main/default/aura/ParameterHints/ParameterHintsController.js';
  const parameterHints = yield* Effect.tryPromise(() =>
    vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, parameterHintsFile))
  );
  yield* Effect.tryPromise(() => vscode.window.showTextDocument(parameterHints));
  // Wait for a real suggestion AND semantic error before asserting absence. This
  // fails if suggestion delivery or JavaScript checking was accidentally disabled.
  const parameterDiagnostics = yield* awaitDiagnostics(
    parameterHints,
    diagnostics =>
      diagnostics.some(item => item.code === 7044 && parameterHints.getText(item.range) === 'value') &&
      diagnostics.some(item => item.code === 2322)
  );
  checks.ordinaryImplicitAnyHintRemains = parameterDiagnostics.some(item => item.code === 7044);
  checks.noFalseFrameworkImplicitAnyHint = !parameterDiagnostics.some(
    item => (item.code === 7044 || item.code === 7006) && parameterHints.getText(item.range) === 'component'
  );
  const parameterHover = yield* requestLanguageFeatures(parameterHintsFile, 'async function(comp');
  checks.frameworkParameterHoverMatchesDiagnostics =
    parameterHover.hover?.some(hover => hover.contents.some(text => text.includes('Aura.Component'))) ?? false;
  const helperDeclaration = yield* requestLanguageFeatures(controller, 'function(cmp, evt, too');
  const helperCall = yield* requestLanguageFeatures(controller, 'tools.sa');
  checks.helperDeclarationTyped =
    helperDeclaration.hover?.some(hover =>
      hover.contents.some(text => text.includes('save') && !/\bany\b/.test(text))
    ) ?? false;
  checks.helperCallTyped =
    helperCall.hover?.some(hover => hover.contents.some(text => text.includes('string') && !/\bany\b/.test(text))) ??
    false;
  checks.helperParameterDefinition = (yield* definitionTexts(helperDeclaration)).some(
    definition => definition.uri.endsWith('/DemoController.js') && definition.text === 'tools'
  );
  checks.qaBuffersRestored = document.getText() === originalMarkup && event.getText() === originalEvent;
  return {
    checks,
    tags,
    implemented,
    cssDiagnostics,
    invalidEvent,
    genericDiagnostics,
    parameterDiagnostics,
    parameterHover,
    helperDeclaration,
    helperCall
  };
});

const verifyPackageDirectoryChanges = Effect.fn('productionAuraHost.verifyPackageDirectoryChanges')(function* (
  folder: URI
) {
  const projectUri = vscode.Uri.joinPath(folder, 'sfdx-project.json');
  const originalProject = yield* Effect.tryPromise(() => vscode.workspace.fs.readFile(projectUri));
  const project = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
  )(new TextDecoder().decode(originalProject));
  const packageDirectories = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Unknown))(
    project.packageDirectories
  );
  const lateMarkup = 'force-app/main/default/aura/QaLate/QaLate.cmp';
  const lateFolder = vscode.Uri.joinPath(folder, 'late-pkg/main/default/aura/Late');
  yield* Effect.tryPromise(() => vscode.workspace.fs.createDirectory(lateFolder));
  yield* Effect.tryPromise(() =>
    vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(lateFolder, 'Late.cmp'),
      new TextEncoder().encode('<aura:component/>')
    )
  );
  const lateController = 'late-pkg/main/default/aura/Late/LateController.js';
  yield* Effect.tryPromise(() =>
    vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(folder, lateController),
      new TextEncoder().encode('({ run: function(lateComponent) { lateComponent.getGlobalId(); } });\n')
    )
  );
  const updated = yield* encode({ ...project, packageDirectories: [...packageDirectories, { path: 'late-pkg' }] });
  const added = yield* Effect.acquireUseRelease(
    Effect.tryPromise(() => vscode.workspace.fs.writeFile(projectUri, new TextEncoder().encode(updated))),
    () =>
      Effect.all([
        requestLanguageFeatures(lateController, 'lateComponent.'),
        requestLanguageFeatures(lateMarkup, '<c:La')
      ]).pipe(
        Effect.filterOrFail(
          ([javascript, markup]) =>
            hasCompletionItem(javascript, 'getGlobalId') &&
            (markup.definition?.some(definition =>
              ('targetUri' in definition ? definition.targetUri : definition.uri).path.endsWith('/Late.cmp')
            ) ??
              false),
          () => new HostAssertionError({ message: 'late package not configured' })
        ),
        Effect.retry(Schedule.recurs(30).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
        Effect.result
      ),
    () => Effect.tryPromise(() => vscode.workspace.fs.writeFile(projectUri, originalProject)).pipe(Effect.orDie)
  );
  const removed = yield* Effect.all([
    requestLanguageFeatures(lateController, 'lateComponent.'),
    requestLanguageFeatures(lateMarkup, '<c:La')
  ]).pipe(
    Effect.filterOrFail(
      ([javascript, markup]) =>
        !hasCompletionItem(javascript, 'getGlobalId') &&
        !(
          markup.definition?.some(definition =>
            ('targetUri' in definition ? definition.targetUri : definition.uri).path.endsWith('/Late.cmp')
          ) ?? false
        ),
      () => new HostAssertionError({ message: 'removed package still has contextual assistance' })
    ),
    Effect.retry(Schedule.recurs(30).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
    Effect.result
  );
  return { added, removed };
});

/** Exposes only the host log URI, never language providers or commands. */
export const activate = (context: vscode.ExtensionContext) => context.logUri;

/** Runs only real production providers; this fixture registers no language providers or commands. */
export const run = () =>
  Effect.gen(function* () {
    const folder = vscode.workspace.workspaceFolders![0].uri;
    if (folder.scheme === 'memfs') {
      yield* Effect.tryPromise(() =>
        vscode.extensions.getExtension('salesforce.salesforcedx-vscode-services')!.activate()
      );
      if (AURA_OFF)
        yield* Effect.tryPromise(() =>
          vscode.workspace
            .getConfiguration('salesforcedx-vscode-lightning')
            .update('activationMode', 'off', vscode.ConfigurationTarget.Workspace)
        );
      // Services scaffolds a TypeScript-only sample project. This fixture, like desktop,
      // owns an SFDX workspace without an ancestor compiler config; the second Aura
      // package below retains its explicitly supplied existing jsconfig.
      yield* Effect.tryPromise(() => vscode.workspace.fs.delete(vscode.Uri.joinPath(folder, 'tsconfig.json')));
      const files = yield* Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.String))(
        AURA_WORKSPACE_FILES
      );
      yield* Effect.forEach(Object.entries(files), ([file, text]) =>
        Effect.tryPromise(() =>
          vscode.workspace.fs.createDirectory(Utils.dirname(vscode.Uri.joinPath(folder, file)))
        ).pipe(
          Effect.andThen(
            Effect.tryPromise(() =>
              vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, file), new TextEncoder().encode(text))
            )
          )
        )
      );
    }
    const extension = vscode.extensions.getExtension('salesforce.salesforcedx-vscode-lightning');
    yield* assert('Lightning extension installed', isNotUndefined(extension));
    if (AURA_OFF)
      yield* Effect.tryPromise(() =>
        vscode.workspace
          .getConfiguration('salesforcedx-vscode-lightning')
          .update('activationMode', 'off', vscode.ConfigurationTarget.Workspace)
      );
    if (AURA_DEVELOPMENT) {
      const componentDocument = yield* Effect.tryPromise(() =>
        vscode.workspace.openTextDocument(
          vscode.Uri.joinPath(folder, 'force-app/main/default/aura/contactRow/contactRow.cmp')
        )
      );
      yield* assert('cmp automatically uses Aura language', componentDocument.languageId === 'aura');
      yield* Effect.tryPromise(() => vscode.window.showTextDocument(componentDocument));
      yield* Effect.sync(() => extension!.isActive).pipe(
        Effect.filterOrFail(
          active => active,
          () => new HostAssertionError({ message: 'Aura did not activate naturally' })
        ),
        Effect.retry(Schedule.recurs(60).pipe(Schedule.addDelay(() => Effect.succeed('1 second'))))
      );
      yield* assert('Aura activated naturally after opening cmp', extension!.isActive);
    } else yield* Effect.tryPromise(() => extension!.activate());
    const coldHelper = AURA_OFF || AURA_COMMANDS_ONLY ? undefined : yield* verifyColdHelperHover(folder);
    if (AURA_COLD_HELPER_ONLY) {
      yield* logProductionEvidence('EVIDENCE', yield* encode({ ...environment(), ...coldHelper }));
      return;
    }
    if (AURA_DEVELOPMENT && vscode.env.uiKind === vscode.UIKind.Web && !globalThis.crossOriginIsolated) {
      const sourceWebMarkup = yield* requestLanguageFeatures(
        'force-app/main/default/aura/Demo/Demo.cmp',
        '<aura:'
      ).pipe(
        Effect.filterOrFail(
          result => result.completion?.some(item => item.label === 'aura:application') ?? false,
          () => new HostAssertionError({ message: 'source web markup completion not ready' })
        ),
        Effect.retry(Schedule.recurs(20).pipe(Schedule.addDelay(() => Effect.succeed('1 second'))))
      );
      const sourceWebQaRegressions = yield* verifyQaRegressions(folder);
      const sourceWebChecks = {
        ...coldHelper?.checks,
        ...sourceWebQaRegressions.checks,
        markupCompletion: sourceWebMarkup.completion?.some(item => item.label === 'aura:application') ?? false,
        auraActive: extension!.isActive
      };
      const sourceWebEvidence = yield* encode({
        checks: sourceWebChecks,
        markup: sourceWebMarkup,
        qaRegressions: sourceWebQaRegressions,
        notRun: [
          'Full JavaScript project diagnostics: source run:web is not cross-origin isolated; cold helper hover and native definitions are asserted above'
        ],
        ...environment()
      });
      yield* Effect.tryPromise(() =>
        vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(folder, 'productionEvidence.json'),
          new TextEncoder().encode(sourceWebEvidence)
        )
      );
      yield* logProductionEvidence('EVIDENCE', sourceWebEvidence);
      yield* Effect.logWarning('NOT RUN: source web JavaScript project semantic checks require cross-origin isolation');
      yield* assert(yield* encode(sourceWebChecks), Object.values(sourceWebChecks).every(Boolean));
      return;
    }
    if (vscode.env.uiKind === vscode.UIKind.Web)
      yield* assert('Web host enables cross-origin isolation for JavaScript semantics', globalThis.crossOriginIsolated);
    if (AURA_OFF) {
      const ordinary = yield* requestLanguageFeatures('unrelated/plain.js', 'ordinary.').pipe(
        Effect.filterOrFail(
          result => hasCompletionItem(result, 'toUpperCase'),
          () => new HostAssertionError({ message: 'ordinary JS not ready in off mode' })
        ),
        Effect.retry(Schedule.recurs(45).pipe(Schedule.addDelay(() => Effect.succeed('1 second'))))
      );
      const component = yield* requestLanguageFeatures(controller, 'cmp.');
      const config = yield* Effect.tryPromise(() =>
        vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, 'force-app/main/default/aura/jsconfig.json'))
      ).pipe(Effect.result);
      const offChecks = {
        ordinaryJavaScript: hasCompletionItem(ordinary, 'toUpperCase'),
        componentDisabled: !hasCompletionItem(component, 'getGlobalId'),
        configNotCreated: config._tag === 'Failure'
      };
      const offEvidence = yield* encode({ checks: offChecks, ordinary, component, ...environment() });
      yield* Effect.tryPromise(() =>
        vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(folder, 'productionOff.json'),
          new TextEncoder().encode(offEvidence)
        )
      );
      yield* logProductionEvidence('OFF', offEvidence);
      yield* assert(yield* encode(offChecks), Object.values(offChecks).every(Boolean));
      return;
    }
    if (AURA_COMMANDS_ONLY) {
      const commandChecks = yield* verifyAuraGenerationAndRename(folder);
      const commandEvidence = yield* encode({ checks: commandChecks, ...environment() });
      yield* Effect.tryPromise(() =>
        vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(folder, 'productionCommands.json'),
          new TextEncoder().encode(commandEvidence)
        )
      );
      yield* logProductionEvidence('COMMANDS', commandEvidence);
      yield* assert(yield* encode(commandChecks), Object.values(commandChecks).every(Boolean));
      return;
    }
    const read = (relative: string) =>
      Effect.tryPromise(() => vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, relative))).pipe(
        Effect.map(bytes => new TextDecoder().decode(bytes))
      );
    const original = yield* read(controller);
    const results: Record<string, LanguageFeatureResults> = {};
    const checks: Record<string, boolean> = { ...coldHelper?.checks };
    // Wait for the semantic server/plugin on a different document. This action has
    // no positional parameters or getType call, and never queries a tested file.
    const ready = yield* requestLanguageFeatures(
      'force-app/main/default/aura/Readiness/ReadinessController.js',
      '$A.util.'
    ).pipe(
      Effect.filterOrFail(
        result => hasCompletionItem(result, 'isEmpty'),
        () => new HostAssertionError({ message: 'typed util not ready' })
      ),
      Effect.retry(Schedule.recurs(45).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
      Effect.result
    );
    checks.semanticReady = ready._tag === 'Success';
    // Signature is the first explicit semantic provider requestLanguageFeatures on each document.
    // Retry only provider readiness (undefined), never an incorrect signature.
    const coldSignatures = yield* Effect.forEach(
      [
        { name: 'AsyncOne', relative: controller },
        ...['SyncOne', 'SyncTwo', 'SyncThree', 'AsyncTwo', 'AsyncThree'].map(name => ({
          name,
          relative: `force-app/main/default/aura/Cold${name}/Cold${name}Controller.js`
        }))
      ],
      ({ name, relative }) =>
        Effect.gen(function* () {
          const uri = vscode.Uri.joinPath(folder, relative);
          const source = yield* read(relative);
          const document = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(uri));
          yield* Effect.tryPromise(() => vscode.window.showTextDocument(document));
          const offset = source.indexOf('cmp.getType(') + 'cmp.getType('.length;
          const position = document.positionAt(offset);
          const signature = yield* Effect.tryPromise(() =>
            vscode.commands.executeCommand<vscode.SignatureHelp>(
              'vscode.executeSignatureHelpProvider',
              uri,
              position,
              '('
            )
          ).pipe(
            Effect.filterOrFail(
              isNotUndefined,
              () => new HostAssertionError({ message: `${name} signature provider not ready` })
            ),
            Effect.retry(Schedule.recurs(45).pipe(Schedule.addDelay(() => Effect.succeed('1 second'))))
          );
          const selected = signature.signatures[signature.activeSignature];
          const sourceUnchanged = (yield* read(relative)) === source && document.getText() === source;
          checks[`cold${name}Signature`] =
            selected?.label === 'getType(): string' &&
            selected.parameters.length === 0 &&
            signature.activeParameter === 0 &&
            !(yield* encode(signature)).includes('ClipboardItem') &&
            sourceUnchanged;
          return { name, relative, source, offset, position, firstProvider: 'signature', signature, sourceUnchanged };
        })
    );
    const controllerDocument = yield* Effect.tryPromise(() =>
      vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, controller))
    );
    yield* Effect.forEach(
      [
        ['util', '$A.util.', 'isEmpty'],
        ['component', 'cmp.', 'getGlobalId'],
        ['event', 'evt.', 'getParam'],
        ['alias', 'alias.', 'getGlobalId'],
        ['eventAlias', 'eventAlias.', 'fire'],
        ['localization', '$A.localizationService.', 'formatDate']
      ],
      ([name, needle, label]) =>
        requestLanguageFeatures(controller, needle).pipe(
          Effect.tap(result =>
            Effect.sync(() => {
              results[name] = result;
              checks[name] = hasCompletionItem(result, label);
            })
          )
        )
    );
    yield* Effect.forEach(
      [
        {
          name: 'addedToken',
          prefix: '$A.getTok',
          call: '$A.getToken(',
          label: 'getToken',
          signature: /getToken\(token: string\): unknown/
        },
        {
          name: 'addedComponentType',
          prefix: 'cmp.getTy',
          call: 'cmp.getType(',
          label: 'getType',
          signature: /getType\(\): string/,
          hover: /(?:getType\(\): string|\(\) => string)/
        },
        {
          name: 'addedComponentHandler',
          prefix: 'cmp.addEventHan',
          call: 'cmp.addEventHandler(',
          label: 'addEventHandler',
          signature: /addEventHandler\(event: string, handler: (?:Aura\.)?EventHandler,/,
          hover:
            /(?:addEventHandler)?\(event: string, handler: (?:Aura\.)?EventHandler, phase\?: (?:Aura\.)?EventPhase, includeFacets\?: boolean\)(?:: void| => void)/
        },
        {
          name: 'addedActionParam',
          prefix: 'action.setPar',
          call: 'action.setParam(',
          label: 'setParam',
          signature: /setParam\(name: string, value: unknown\): void/
        },
        {
          name: 'addedActionName',
          prefix: 'action.getNa',
          call: 'action.getName(',
          label: 'getName',
          signature: /getName\(\): string/
        },
        {
          name: 'addedBooleanValue',
          prefix: '$A.util.getBooleanVal',
          call: '$A.util.getBooleanValue(',
          label: 'getBooleanValue',
          signature: /getBooleanValue\(value: unknown\): boolean/
        },
        {
          name: 'addedInitStorage',
          prefix: '$A.storageService.initStor',
          call: '$A.storageService.initStorage(',
          label: 'initStorage',
          signature: /initStorage\(config: \{[\s\S]*name: string;[\s\S]*\}\): (?:Aura\.)?Storage/
        },
        {
          name: 'addedGetStorage',
          prefix: '$A.storageService.getStor',
          call: '$A.storageService.getStorage(',
          label: 'getStorage',
          signature: /getStorage\(name: string\): (?:Aura\.)?Storage \| undefined/
        }
      ],
      item =>
        Effect.gen(function* () {
          const result = yield* requestLanguageFeatures(controller, item.prefix);
          results[item.name] = result;
          checks[`${item.name}Completion`] = hasCompletionItem(result, item.label);
          const hoverSignature = item.hover ?? item.signature;
          checks[`${item.name}Hover`] =
            result.hover?.some(hover => hover.contents.some(content => hoverSignature.test(content))) ?? false;
          const signature = yield* requestLanguageFeatures(controller, item.call);
          results[`${item.name}Signature`] = signature;
          checks[`${item.name}Signature`] =
            signature.signature?.signatures.some(value => item.signature.test(value.label)) ?? false;
        })
    );
    results.addedStoragePromise = yield* requestLanguageFeatures(controller, 'size.toFi');
    checks.addedStoragePromise =
      hasCompletionItem(results.addedStoragePromise, 'toFixed') &&
      (yield* encode(results.addedStoragePromise.hover)).includes('Number.toFixed');
    results.addedStorageAwait = yield* requestLanguageFeatures(controller, 'awaitedSize.toFi');
    checks.addedStorageAwait =
      hasCompletionItem(results.addedStorageAwait, 'toFixed') &&
      (yield* encode(results.addedStorageAwait.hover)).includes('Number.toFixed');
    results.addedStorageInstance = yield* requestLanguageFeatures(controller, 'existingStorage.getNa');
    checks.addedStorageInstance =
      hasCompletionItem(results.addedStorageInstance, 'getName') &&
      (yield* encode(results.addedStorageInstance.hover)).includes('getName(): string');
    results.helper = yield* requestLanguageFeatures(controller, 'tools.');
    checks.helper = hasCompletionItem(results.helper, 'save', vscode.CompletionItemKind.Field);
    results.helperDefinition = yield* requestLanguageFeatures(controller, 'tools.sa');
    checks.helperDefinition = (yield* definitionTexts(results.helperDefinition)).some(
      definition => definition.uri.endsWith('/DemoHelper.js') && definition.text === 'save'
    );
    results.thisMembers = yield* requestLanguageFeatures(controller, 'this.');
    checks.thisMembers = ['other', 'run'].every(name =>
      results.thisMembers.completion?.some(item => item.label === name)
    );
    results.thisReturn = yield* requestLanguageFeatures(controller, 'result.');
    checks.thisReturn = hasCompletionItem(results.thisReturn, 'toUpperCase');
    results.thisContextualReturn = yield* requestLanguageFeatures(controller, 'contextualResult.');
    checks.thisContextualReturn = hasCompletionItem(results.thisContextualReturn, 'toUpperCase');
    results.thisDefinition = yield* requestLanguageFeatures(controller, 'this.oth');
    checks.thisDefinition = (yield* definitionTexts(results.thisDefinition)).some(
      definition => definition.uri.endsWith('/DemoController.js') && definition.text === 'other'
    );
    results.helperThisReturn = yield* requestLanguageFeatures(
      controller.replace('Controller.js', 'Helper.js'),
      'helperResult.'
    );
    checks.helperThisReturn = hasCompletionItem(results.helperThisReturn, 'toUpperCase');
    checks.helperDocumentation = (yield* encode(results.helperDefinition.hover)).includes('Save a component.');
    results.helperSignature = yield* requestLanguageFeatures(controller, 'tools.save(');
    checks.helperSignature =
      results.helperSignature.signature?.signatures.some(
        signature => signature.label.includes(': string') && signature.parameters.length === 1
      ) ?? false;
    results.hover = yield* requestLanguageFeatures(controller, 'formatDa');
    checks.declarationDefinition = (yield* encode(results.hover.definition)).includes('aura.d.ts');
    checks.hover = (yield* encode(results.hover.hover)).includes('formatDate');
    checks.hoverRange =
      results.hover.hover?.every(
        hover => isNotUndefined(hover.range) && controllerDocument.getText(hover.range) === 'formatDate'
      ) ?? false;
    checks.completionRange =
      results.util.completion?.some(item => {
        if (item.label !== 'isEmpty' || isUndefined(item.range)) return false;
        return controllerDocument.getText('replacing' in item.range ? item.range.replacing : item.range) === 'isEmpty';
      }) ?? false;
    results.signature = yield* requestLanguageFeatures(controller, 'formatDate(');
    checks.signature = results.signature.signature?.signatures[0]?.parameters.length === 3;
    results.renderer = yield* requestLanguageFeatures('force-app/main/default/aura/Demo/DemoRenderer.js', 'view.');
    checks.renderer = hasCompletionItem(results.renderer, 'getGlobalId');
    results.rendererHelper = yield* requestLanguageFeatures(
      'force-app/main/default/aura/Demo/DemoRenderer.js',
      'helpers.'
    );
    checks.rendererHelper = hasCompletionItem(results.rendererHelper, 'save', vscode.CompletionItemKind.Field);
    results.explicitJsdoc = yield* requestLanguageFeatures(controller, 'text.');
    checks.explicitJsdoc =
      hasCompletionItem(results.explicitJsdoc, 'toUpperCase') &&
      !hasCompletionItem(results.explicitJsdoc, 'getGlobalId');
    results.unrelated = yield* requestLanguageFeatures('unrelated/plain.js', '$A.util.');
    checks.unrelated = !hasCompletionItem(results.unrelated, 'isEmpty');
    const helperUri = vscode.Uri.joinPath(folder, controller.replace('Controller.js', 'Helper.js'));
    const helperDocument = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(helperUri));
    const helperText = helperDocument.getText();
    const helperPosition = helperDocument.positionAt(helperText.indexOf('save') + 2);
    const references = yield* Effect.tryPromise(() =>
      vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', helperUri, helperPosition)
    );
    const rename = yield* Effect.tryPromise(() =>
      vscode.commands.executeCommand<vscode.WorkspaceEdit>(
        'vscode.executeDocumentRenameProvider',
        helperUri,
        helperPosition,
        'renamedSave'
      )
    );
    const mappedEdits = yield* Effect.forEach(rename?.entries() ?? [], ([uri, edits]) =>
      Effect.tryPromise(() => vscode.workspace.openTextDocument(uri)).pipe(
        Effect.map(document => ({
          uri: uri.toString(),
          edits: edits.map(edit => ({
            range: edit.range,
            newText: edit.newText,
            original: document.getText(edit.range)
          }))
        }))
      )
    );
    checks.renameSafe =
      mappedEdits.some(entry => entry.uri.endsWith('Controller.js')) &&
      mappedEdits.some(entry => entry.uri.endsWith('Helper.js')) &&
      mappedEdits.every(entry => entry.edits.every(edit => edit.original === 'save' && edit.newText === 'renamedSave'));
    checks.references =
      (references?.length ?? 0) > 0 && references!.every(reference => !reference.uri.path.includes('__aura'));
    const referenceTexts = yield* Effect.forEach(references ?? [], reference =>
      Effect.tryPromise(() => vscode.workspace.openTextDocument(reference.uri)).pipe(
        Effect.map(document => document.getText(reference.range))
      )
    );
    checks.referenceRanges = referenceTexts.length > 0 && referenceTexts.every(text => text === 'save');
    const replaceHelper = (text: string) =>
      Effect.tryPromise(() => {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
          helperUri,
          new vscode.Range(helperDocument.positionAt(0), helperDocument.positionAt(helperDocument.getText().length)),
          text
        );
        return vscode.workspace.applyEdit(edit);
      });
    const unsaved = yield* Effect.acquireUseRelease(
      replaceHelper("({ newer: function() { return 'updated'; } });\n"),
      () =>
        requestLanguageFeatures(controller, 'tools.').pipe(
          Effect.filterOrFail(
            result => hasCompletionItem(result, 'newer', vscode.CompletionItemKind.Field),
            () => new HostAssertionError({ message: 'unsaved helper did not refresh' })
          ),
          Effect.retry(Schedule.recurs(15).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
          Effect.result
        ),
      () => replaceHelper(helperText).pipe(Effect.orDie)
    );
    checks.unsavedHelper =
      unsaved._tag === 'Success' && !hasCompletionItem(unsaved.success, 'save', vscode.CompletionItemKind.Field);
    const markup = 'force-app/main/default/aura/Demo/Demo.cmp';
    const markupReady = yield* requestLanguageFeatures(markup, '<aura:').pipe(
      Effect.filterOrFail(
        result => (result.completion?.length ?? 0) > 0,
        () => new HostAssertionError({ message: 'markup completion not ready' })
      ),
      Effect.retry(Schedule.recurs(20).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
      Effect.result
    );
    checks.markupCompletion =
      markupReady._tag === 'Success' &&
      (markupReady.success.completion?.some(item => item.label === 'aura:application') ?? false);
    const qaRegressions = yield* verifyQaRegressions(folder);
    Object.assign(checks, qaRegressions.checks);
    results.markupHover = yield* requestLanguageFeatures(
      'force-app/main/default/aura/Query/Query.cmp',
      '<aura:component><c:De'
    );
    results.markupDefinition = yield* requestLanguageFeatures(markup, '{!v.mess');
    checks.markupHover = (results.markupHover.hover?.length ?? 0) > 0;
    checks.markupDefinition = (yield* definitionTexts(results.markupDefinition)).some(
      definition => definition.uri.endsWith('/Demo.cmp') && definition.text === 'message'
    );
    const auraHovers = results.markupHover.hover?.flatMap(hover => hover.contents) ?? [];
    checks.auraTypedAttributeMarkdown = auraHovers.some(text =>
      text.includes('* **message**: *String* Message documentation')
    );
    checks.auraOptionalAttributeMarkdown = auraHovers.some(
      text =>
        text.includes('* **nameOnly**') &&
        text.includes('* **docsOnly**') &&
        !text.includes('Documentation without a type.') &&
        !text.includes('undefined') &&
        !text.includes(': **')
    );
    results.auraDocumentationWithoutType = yield* requestLanguageFeatures(
      'force-app/main/default/aura/Query/Query.cmp',
      'docsOn'
    );
    checks.auraDocumentationWithoutType =
      results.auraDocumentationWithoutType.hover?.some(hover =>
        hover.contents.some(
          text =>
            text.includes('Documentation without a type.') && !text.includes('undefined') && !text.includes('**: **')
        )
      ) ?? false;
    results.auraNameOnlyAttribute = yield* requestLanguageFeatures(
      'force-app/main/default/aura/Query/Query.cmp',
      'nameOn'
    );
    checks.auraNameOnlyAttribute =
      results.auraNameOnlyAttribute.completion?.some(item => item.label === 'nameOnly') ?? false;
    results.standardAttributeMetadata = yield* requestLanguageFeatures(markup, '<aura:attribute na');
    checks.standardAttributeMetadata =
      results.standardAttributeMetadata.hover?.some(hover =>
        hover.contents.some(text => text.includes('String') && text.includes('pinned framework attribute-name grammar'))
      ) ?? false;
    if (AURA_LWC) {
      yield* Effect.tryPromise(() => vscode.extensions.getExtension('salesforce.salesforcedx-vscode-lwc')!.activate());
      const lwcMarkup = 'force-app/main/default/aura/LwcQuery/LwcQuery.cmp';
      const lwcTag = yield* requestLanguageFeatures(lwcMarkup, '<aura:component><c:').pipe(
        Effect.filterOrFail(
          result => result.completion?.some(item => item.label === 'c:productioncard') ?? false,
          () => new HostAssertionError({ message: 'LWC-in-Aura tag not indexed' })
        ),
        Effect.retry(Schedule.recurs(45).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
        Effect.result
      );
      checks.lwcInAura = lwcTag._tag === 'Success';
      results.lwcBaselineProperty = yield* requestLanguageFeatures(
        lwcMarkup,
        '<aura:component><c:productioncard record'
      );
      checks.lwcBaselineProperty =
        results.lwcBaselineProperty.completion?.some(item => item.label === 'recordid') ?? false;
      results.lwcNoReverse = yield* requestLanguageFeatures(
        'force-app/main/default/lwc/productionConsumer/productionConsumer.html',
        '<template><c-'
      );
      checks.lwcTemplateReady =
        results.lwcNoReverse.completion?.some(item => item.label === 'c-productioncard') ?? false;
      checks.lwcNoReverse = !results.lwcNoReverse.completion?.some(item => item.label === 'c-demo');
      // Capture baseline documentation without making LWC lookup/doc improvements an Aura acceptance criterion.
      results.lwcBaselineAttributeHover = yield* requestLanguageFeatures(
        'force-app/main/default/lwc/productionConsumer/productionConsumer.html',
        'recordi'
      );
    }
    checks.noVirtualFileLeaks = !(yield* encode({ results, mappedEdits, references })).includes('__aura');
    checks.sourceUnchanged = (yield* read(controller)) === original;
    checks.helperSourceUnchanged = (yield* read(controller.replace('Controller.js', 'Helper.js'))) === helperText;
    const generatedConfig = yield* read('force-app/main/default/aura/jsconfig.json').pipe(Effect.result);
    checks.generatedConfig = generatedConfig._tag === 'Success' && generatedConfig.success.includes('auraGlobals.d.ts');
    if (generatedConfig._tag === 'Success') {
      const config = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({
            compilerOptions: Schema.Struct({ checkJs: Schema.Boolean, noImplicitAny: Schema.Boolean })
          })
        )
      )(generatedConfig.success);
      checks.generatedCheckJs = config.compilerOptions.checkJs;
      checks.generatedNoImplicitAny = !config.compilerOptions.noImplicitAny;
    }
    checks.existingConfigPreserved =
      (yield* read('extra-pkg/main/default/aura/jsconfig.json')) ===
      '{"compilerOptions":{"checkJs":false},"include":["**/*.js"]}\n';
    const existingProject = yield* requestLanguageFeatures(
      'extra-pkg/main/default/aura/Existing/ExistingController.js',
      'local.'
    ).pipe(
      Effect.filterOrFail(
        result => hasCompletionItem(result, 'getGlobalId'),
        () => new HostAssertionError({ message: 'existing configured package not ready' })
      ),
      Effect.retry(Schedule.recurs(15).pipe(Schedule.addDelay(() => Effect.succeed('1 second')))),
      Effect.result
    );
    checks.existingProjectContext = existingProject._tag === 'Success';
    const live = yield* verifyPackageDirectoryChanges(folder);
    checks.liveProjectSetup = live.added._tag === 'Success';
    checks.liveProjectCleanup = live.removed._tag === 'Success';
    checks.liveProjectStillActive = hasCompletionItem(
      yield* requestLanguageFeatures(controller, 'cmp.'),
      'getGlobalId'
    );
    checks.localExtensionHost = isUndefined(vscode.env.remoteName);
    checks.browserIsolation =
      vscode.env.uiKind !== vscode.UIKind.Web || (globalThis.crossOriginIsolated && typeof process === 'undefined');
    if (AURA_TEMPLATES) {
      yield* Effect.log('AURA_PRODUCTION_PROVIDERS', Encoding.encode(yield* encode({ checks, ...environment() })));
      Object.assign(checks, yield* verifyAuraGenerationAndRename(folder));
    }
    const servicesApi = yield* Effect.tryPromise(() =>
      vscode.extensions
        .getExtension<SalesforceVSCodeServicesApiV2>('salesforce.salesforcedx-vscode-services')!
        .activate()
    );
    const servicesContext = yield* Layer.build(servicesApi.v2.services.prebuiltServicesLayer);
    const discovery = yield* Effect.forEach(
      [
        '**/{aura/*,components/*/*}/*.{cmp,app,intf,evt,design,auradoc,tokens}',
        '**/aura/*/*.{cmp,app,intf,evt,design,auradoc,tokens}',
        '**/*.cmp'
      ],
      pattern =>
        servicesApi.v2.services.FsService.use(fs =>
          fs.findFiles(new vscode.RelativePattern(vscode.Uri.joinPath(folder, 'force-app'), pattern))
        ).pipe(
          Effect.provide(servicesContext),
          Effect.map(files => ({ pattern, files: files.map(file => file.toString()) })),
          Effect.result
        )
    );
    const evidence = {
      qaRegressions,
      generatedConfig,
      discovery,
      scope: 'Aura-only; baseline LWC contribution observed, no LWC name/documentation fixes required',
      checks,
      results,
      coldSignatures,
      mappedEdits,
      references,
      unsaved,
      markupReady,
      existingProject,
      live,
      ...environment(),
      lightningUri: extension?.extensionUri.toString()
    };
    const logUri = yield* Effect.tryPromise(() =>
      vscode.extensions.getExtension<ReturnType<typeof activate>>('salesforce.aura-production-host-test')!.activate()
    );
    const logRoots = yield* Effect.forEach(['vscode.typescript-language-features', 'output_logging'], name =>
      Effect.tryPromise(() => vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(logUri, '..', name))).pipe(
        Effect.result
      )
    );
    const typescriptLog = yield* Effect.tryPromise(() =>
      vscode.workspace.fs.readFile(
        vscode.Uri.joinPath(logUri, '..', 'vscode.typescript-language-features', 'TypeScript.log')
      )
    ).pipe(
      Effect.map(bytes =>
        new TextDecoder()
          .decode(bytes)
          .split('\n')
          .filter(line =>
            /Using tsserver|Version|Loading global|Plugin|Error|Exception|syntax|semantic|projectWide|Starting TS Server/i.test(
              line
            )
          )
          .slice(0, 100)
      ),
      Effect.result
    );
    const serialized = yield* encode({ ...evidence, logRoots, typescriptLog });
    yield* Effect.tryPromise(() =>
      vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(folder, 'productionEvidence.json'),
        new TextEncoder().encode(serialized)
      )
    );
    yield* logProductionEvidence('EVIDENCE', serialized);
    yield* assert(yield* encode(checks), Object.values(checks).every(Boolean));
  }).pipe(Effect.scoped, Effect.runPromise);
