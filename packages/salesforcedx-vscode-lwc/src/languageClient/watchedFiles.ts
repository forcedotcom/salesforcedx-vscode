/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { code2ProtocolConverter } from '@salesforce/effect-ext-utils';
import { FileChangePubSub, type FileChangeEvent } from '@salesforce/vscode-services/v2';
import { isUriEqualOrWithin, pathSuffixWithin } from '@salesforce/vscode-services/v2/uriComparison';
import * as Effect from 'effect/Effect';
import type * as Fiber from 'effect/Fiber';
import * as Glob from 'effect/Glob';
import * as PubSub from 'effect/PubSub';
import * as Stream from 'effect/Stream';
import { workspace } from 'vscode';
import type { BaseLanguageClient } from 'vscode-languageclient';
import { DidChangeWatchedFilesNotification, FileChangeType } from 'vscode-languageserver-protocol';
import type { URI } from 'vscode-uri';
import { getRuntime } from '../services/runtime';

const filePatterns = [
  '**/*.resource',
  '**/labels/CustomLabels.labels-meta.xml',
  '**/staticresources/*.resource-meta.xml',
  '**/contentassets/*.asset-meta.xml',
  '**/lwc/*/*.js',
  '**/modules/*/*/*.js',
  '**/modules/*/*/*.ts',
  '**/*.js-meta.xml'
];
// URI paths use forward slashes. Effect Glob is case-sensitive, so fold both sides when needed.
const compileFilePatterns = (ignoreCase: boolean) =>
  filePatterns.map(pattern => Glob.make(ignoreCase ? pattern.toLowerCase() : pattern, { dot: true }));
const caseSensitiveFilePatterns = compileFilePatterns(false);
const caseInsensitiveFilePatterns = compileFilePatterns(true);
const caseInsensitiveFilePaths = process.platform === 'win32' || process.platform === 'darwin';

const fileChangeTypes = {
  create: FileChangeType.Created,
  change: FileChangeType.Changed,
  delete: FileChangeType.Deleted
} as const;

const matchesWatchedFile = (event: FileChangeEvent, packageDirectoryUris?: readonly URI[]): boolean => {
  const { uri, type } = event;
  const ignoreCase = uri.scheme === 'file' && caseInsensitiveFilePaths;
  const patterns = ignoreCase ? caseInsensitiveFilePatterns : caseSensitiveFilePatterns;
  const matchesPath = (path: string) => {
    // The patterns are relative, but workspace-wide matching receives an absolute URI path.
    const relativePath = path.replace(/^\/+/, '');
    return !path.endsWith('/') && patterns.some(Glob.match(ignoreCase ? relativePath.toLowerCase() : relativePath));
  };
  // Deletes have no file type. Forward in-scope parent deletions even if no child events arrive.
  if (!packageDirectoryUris?.length) {
    return workspace.getWorkspaceFolder(uri) !== undefined && (type === 'delete' || matchesPath(uri.path));
  }

  return packageDirectoryUris.some(directory => {
    if (!isUriEqualOrWithin(directory, uri)) return false;
    if (type === 'delete') return true;
    const suffix = pathSuffixWithin(directory, uri);
    return suffix !== undefined && matchesPath(suffix);
  });
};

export const registerWatchedFiles = (
  client: Pick<BaseLanguageClient, 'registerFeature' | 'sendNotification' | 'error'>,
  packageDirectoryUris?: readonly URI[]
): void => {
  let forwarding: Fiber.Fiber<void, unknown> | undefined;
  client.registerFeature({
    getState: () => ({ kind: 'static' }),
    fillClientCapabilities: () => {},
    // The language client initializes this feature after sending `initialized` and clears it on stop/restart.
    initialize: () => {
      forwarding = getRuntime().runFork(
        Effect.gen(function* () {
          // Subscribe before starting the batching stream so events can queue as soon as the client is ready.
          yield* Stream.fromSubscription(yield* PubSub.subscribe(yield* FileChangePubSub)).pipe(
            Stream.filter(event => matchesWatchedFile(event, packageDirectoryUris)),
            Stream.map(event => ({
              uri: code2ProtocolConverter(event.uri),
              type: fileChangeTypes[event.type]
            })),
            // Batch related changes as the language client's dedicated watchers did.
            Stream.groupedWithin(10_000, '250 millis'),
            Stream.runForEach(changes =>
              Effect.tryPromise(() =>
                client.sendNotification(DidChangeWatchedFilesNotification.type, { changes })
              ).pipe(
                Effect.catch(({ cause }) =>
                  Effect.sync(() => client.error('Forwarding watched file changes failed.', cause, false))
                )
              )
            )
          );
        }).pipe(Effect.scoped)
      );
    },
    clear: () => {
      forwarding?.interruptUnsafe();
      forwarding = undefined;
    }
  });
};
