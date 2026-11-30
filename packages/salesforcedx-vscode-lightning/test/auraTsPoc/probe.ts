/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as vscode from 'vscode';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

/** Invoke auraTsPoc.probe with workspace-relative file and UTF-16 offset. No providers registered here. */
export const activate = (context: vscode.ExtensionContext) => {
  context.subscriptions.push(
    // eslint-disable-next-line local/command-must-be-in-package-json -- Isolated generated fixture manifest, not the Lightning extension.
    vscode.commands.registerCommand('auraTsPoc.probe', probe)
  );
  return context.logUri;
};

export const probe = (relativeFile: string, offset: number) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) return { error: 'No workspace folder' };
      const uri = vscode.Uri.joinPath(folder.uri, relativeFile);
      const document = yield* Effect.tryPromise(() => vscode.workspace.openTextDocument(uri));
      yield* Effect.tryPromise(() => vscode.window.showTextDocument(document));
      const position = document.positionAt(offset);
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
        vscodeVersion: vscode.version,
        uiKind: vscode.env.uiKind,
        remoteName: vscode.env.remoteName,
        extensionKind: vscode.extensions.getExtension('salesforce.aura-ts-poc-probe')?.extensionKind,
        uri: uri.toString(),
        workspaceUri: folder.uri.toString(),
        crossOriginIsolated: globalThis.crossOriginIsolated,
        activeExtensions: vscode.extensions.all.filter(extension => extension.isActive).map(extension => extension.id),
        // TS exposes no public loaded-plugin/version API. Corroborate with tsserver log, not this manifest list.
        contributedPlugins: vscode.extensions.all.flatMap(
          extension =>
            Schema.decodeUnknownSync(
              Schema.Struct({
                contributes: Schema.optional(
                  Schema.Struct({
                    typescriptServerPlugins: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String })))
                  })
                )
              })
            )(extension.packageJSON).contributes?.typescriptServerPlugins ?? []
        ),
        completion: completion?.items
          .map(item => ({
            label: item.label,
            kind: item.kind,
            detail: item.detail,
            range: item.range
          }))
          .filter(item =>
            ['isEmpty', 'fire', 'getGlobalId', 'getParam', 'save', 'formatDate'].includes(
              typeof item.label === 'string' ? item.label : item.label.label
            )
          ),
        completionCount: completion?.items.length,
        hover: hover?.map(item => ({
          range: item.range,
          contents: item.contents.map(content =>
            typeof content === 'string' ? content : 'value' in content ? content.value : content
          )
        })),
        definition,
        signature
      };
    })
  );
