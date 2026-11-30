/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/Encoding';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import type { activate, probe } from './probe';

class HostAssertionError extends Schema.TaggedError<HostAssertionError>()('HostAssertionError', {
  message: Schema.String
}) {}

type Probe = Awaited<ReturnType<typeof probe>>;
const logEvidence = (event: string) => (data: unknown) =>
  Effect.log(event, Encoding.encodeBase64(JSON.stringify(data)));
const controller = 'force-app/main/default/aura/Demo/DemoController.js';

/** Runs actual built-in language provider commands in the extension host. */
export const run = () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const probeLogUri = yield* Effect.tryPromise(() =>
        vscode.extensions.getExtension<ReturnType<typeof activate>>('salesforce.aura-ts-poc-probe')!.activate()
      );
      const folder = vscode.workspace.workspaceFolders![0].uri;
      const uri = vscode.Uri.joinPath(folder, controller);
      const original = yield* Effect.tryPromise(() => vscode.workspace.fs.readFile(uri));
      const text = new TextDecoder().decode(original);
      const request = (file: string, offset: number) =>
        Effect.tryPromise(() => vscode.commands.executeCommand<Probe>('auraTsPoc.probe', file, offset));
      const at = (needle: string) => text.indexOf(needle) + needle.length;
      const ready = yield* request(controller, at('$A.util.')).pipe(
        Effect.filterOrFail(
          value => value?.completion?.some(item => item.label === 'isEmpty') === true,
          () => 'Semantic completion not ready'
        ),
        Effect.retry(Schedule.recurs(45).pipe(Schedule.addDelay(() => '1 second'))),
        Effect.either
      );
      const results = yield* Effect.forEach(
        [
          ['$A.util.', 'util'],
          ['eventAlias.', 'eventAlias'],
          ['cmp.', 'component'],
          ['evt.', 'event'],
          ['tools.', 'helper'],
          ['$A.localizationService.', 'localization'],
          ['formatDa', 'hover'],
          ['formatDate(', 'signature'],
          ['tools.sa', 'helperDefinition'],
          ['cm', 'componentHover'],
          ['ev', 'eventHover'],
          ['too', 'helperHover']
        ],
        ([needle, name]) => request(controller, at(needle)).pipe(Effect.map(value => ({ name, value })))
      );
      const unrelated = yield* request('unrelated/plain.js', '$A.util.'.length);
      const declarations = vscode.Uri.joinPath(folder, '.sfdx/typings/aura/aura.d.ts');
      const absent = yield* Effect.acquireUseRelease(
        Effect.tryPromise(() => vscode.workspace.fs.readFile(declarations)),
        () =>
          Effect.tryPromise(() =>
            vscode.workspace.fs.writeFile(declarations, new TextEncoder().encode('export {};\n'))
          ).pipe(Effect.andThen(Effect.sleep('3 seconds')), Effect.andThen(request(controller, at('$A.util.')))),
        declarationBytes =>
          Effect.tryPromise(() => vscode.workspace.fs.writeFile(declarations, declarationBytes)).pipe(Effect.orDie)
      );
      const restored = yield* request(controller, at('$A.util.')).pipe(
        Effect.filterOrFail(
          value =>
            value?.completion?.some(
              item => item.label === 'isEmpty' && item.kind === vscode.CompletionItemKind.Method
            ) === true,
          () => 'Typed completion did not recover after restoring declarations'
        ),
        Effect.retry(Schedule.recurs(15).pipe(Schedule.addDelay(() => '1 second'))),
        Effect.either
      );
      const after = yield* Effect.tryPromise(() => vscode.workspace.fs.readFile(uri));
      const get = (name: string) => results.find(result => result.name === name)?.value;
      const pluginMode =
        get('util')?.contributedPlugins?.some(plugin => plugin.name === '@salesforce/aura-ts-poc') === true;
      const tsExtension = vscode.extensions.getExtension('vscode.typescript-language-features')!;
      const tsPackageUri = vscode.Uri.joinPath(tsExtension.extensionUri, '../node_modules/typescript/package.json');
      const packageText = yield* Effect.if(tsPackageUri.scheme === 'file', {
        onTrue: () =>
          Effect.tryPromise(() => vscode.workspace.fs.readFile(tsPackageUri)).pipe(
            Effect.map(packageBytes => new TextDecoder().decode(packageBytes))
          ),
        onFalse: () => Effect.void
      }).pipe(Effect.either);
      const typescriptPackage =
        packageText._tag === 'Left'
          ? packageText
          : packageText.right === undefined
            ? undefined
            : yield* Schema.decodeUnknown(Schema.parseJson(Schema.Struct({ version: Schema.String })))(
                packageText.right
              );
      const typed = (name: string, label: string) =>
        get(name)?.completion?.some(item => item.label === label && item.kind === vscode.CompletionItemKind.Method) ===
        true;
      const checks = {
        semanticReady: ready._tag === 'Right',
        util: typed('util', 'isEmpty'),
        eventAlias: typed('eventAlias', 'fire'),
        localization: typed('localization', 'formatDate'),
        hover: JSON.stringify(get('hover')?.hover ?? []).includes('formatDate'),
        signature:
          get('signature')?.signature?.signatures.some(
            item =>
              item.label === 'formatDate(value: Date | string | number, format?: string, locale?: string): string' &&
              item.parameters.length === 3
          ) === true,
        hoverRange:
          get('hover')?.hover?.some(
            item => item.range?.start.line === 8 && item.range.start.character === 27 && item.range.end.character === 37
          ) === true,
        definition: JSON.stringify(get('hover')?.definition ?? []).includes('aura.d.ts'),
        completionRange:
          get('util')?.completion?.some(
            item =>
              item.label === 'isEmpty' &&
              item.range &&
              'inserting' in item.range &&
              item.range.inserting.start.line === 2 &&
              item.range.inserting.start.character === 12 &&
              item.range.replacing.end.character === 19
          ) === true,
        componentContext: pluginMode
          ? typed('component', 'getGlobalId') &&
            JSON.stringify(get('componentHover')?.hover ?? []).includes('AuraComponent')
          : !typed('component', 'getGlobalId'),
        eventContext: pluginMode
          ? typed('event', 'getParam') && JSON.stringify(get('eventHover')?.hover ?? []).includes('AuraEvent')
          : !typed('event', 'getParam'),
        helperContext: pluginMode
          ? get('helper')?.completion?.some(
              item => item.label === 'save' && item.kind === vscode.CompletionItemKind.Field
            ) === true
          : !get('helper')?.completion?.some(
              item => item.label === 'save' && item.kind === vscode.CompletionItemKind.Field
            ),
        helperDefinition:
          !pluginMode ||
          get('helperDefinition')?.definition?.some(
            item =>
              'targetUri' in item &&
              item.targetUri.path.endsWith('/DemoHelper.js') &&
              item.targetSelectionRange?.start.line === 0 &&
              item.targetSelectionRange.start.character === 3 &&
              item.targetSelectionRange.end.character === 7
          ) === true,
        unrelatedExcluded: !unrelated?.completion?.some(item => item.label === 'isEmpty'),
        declarationsAbsent: !absent?.completion?.some(item => item.label === 'isEmpty'),
        declarationsRestored: restored._tag === 'Right',
        sourceUnchanged: original.toString() === after.toString(),
        ternAbsent: !get('util')?.activeExtensions?.some(id => /salesforcedx-vscode-(lightning|lwc)/.test(id))
      };
      const tsLogRoot = vscode.Uri.joinPath(probeLogUri, '../vscode.typescript-language-features');
      const tsLogEntries = yield* Effect.tryPromise(() => vscode.workspace.fs.readDirectory(tsLogRoot)).pipe(
        Effect.either
      );
      yield* logEvidence('AURA_TS_LOG_ROOT')({ tsLogRoot, tsLogEntries });
      if (tsLogEntries._tag === 'Right')
        yield* Effect.forEach(tsLogEntries.right, ([name, type]) =>
          Effect.tryPromise(() =>
            vscode.workspace.fs.readFile(
              vscode.Uri.joinPath(tsLogRoot, name, ...(type === vscode.FileType.Directory ? ['tsserver.log'] : []))
            )
          ).pipe(
            Effect.tap(logBytes =>
              logEvidence('AURA_TS_LOG')({
                name,
                lines: new TextDecoder()
                  .decode(logBytes)
                  .split('\n')
                  .filter(line =>
                    /aura-ts-poc loaded TypeScript|Version:|Using tsserver|Starting TS Server|Exception|Error loading|Loading global plugin|Enabling plugin|Plugin validation|Plugin activation/.test(
                      line
                    )
                  )
              })
            ),
            Effect.either
          )
        );
      const evidence = {
        checks,
        ready,
        results,
        unrelated,
        absent,
        restored,
        nodeProcess: typeof process,
        typescriptPackage,
        tsPackageUri
      };
      yield* Effect.tryPromise(() =>
        vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(folder, 'hostEvidence.json'),
          new TextEncoder().encode(JSON.stringify(evidence, undefined, 2))
        )
      );
      yield* logEvidence('AURA_HOST_CHECKS')({
        checks,
        pluginMode,
        nodeProcess: typeof process,
        typescriptPackage,
        tsPackageUri
      });
      yield* Effect.forEach(results, result => logEvidence('AURA_HOST_RESULT')(result));
      yield* logEvidence('AURA_HOST_NEGATIVES')({ unrelated, absent, restored });
      if (Object.values(checks).some(value => !value))
        return yield* new HostAssertionError({ message: `Host checks failed: ${JSON.stringify(checks)}` });
    })
  );
