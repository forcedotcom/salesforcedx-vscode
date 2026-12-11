/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { MetadataMember, RetrieveResult } from '@salesforce/source-deploy-retrieve';
import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { isString } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';

/** @ExportTaggedError See docs on TS4023 errors for more information about why this is needed*/
export class NoFilesRetrievedError extends Schema.TaggedError<NoFilesRetrievedError>()('NoFilesRetrievedError', {
  message: Schema.String
}) {}

const retrieve = Effect.fn('OrgBrowserRetrieveService.retrieve')(function* (
  members: MetadataMember[],
  openInEditor = false,
  options?: { progressLocation?: vscode.ProgressLocation }
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.v2.services.ChannelService;

  const result = yield* api.v2.services.MetadataRetrieveService.use(service =>
    service.retrieve(members, {
      ignoreConflicts: true,
      progressLocation: options?.progressLocation
    })
  );
  if (isString(result)) {
    return result;
  }
  const fileResponses = result.getFileResponses().filter(f => f.filePath);
  yield* channel.appendToChannel(`Retrieve completed. ${fileResponses.length} files retrieved successfully.`);
  if (fileResponses.length > 0) {
    yield* channel.appendToChannel(
      `${['Retrieved files: '].concat(fileResponses.map(f => `  - ${f.filePath} : ${f.type}`)).join('\n')}`
    );
  } else {
    return yield* new NoFilesRetrievedError({ message: 'No files retrieved' });
  }

  if (openInEditor) {
    const fsService = yield* api.v2.services.FsService;
    yield* Option.match(findFirstSuccessfulFile(result), {
      onNone: () => Effect.void,
      onSome: filePath =>
        fsService
          .showTextDocument(
            URI.from({
              scheme: pipe(
                Arr.head(vscode.workspace.workspaceFolders ?? []),
                Option.map(folder => folder.uri.scheme),
                Option.getOrElse(() => 'file')
              ),
              path: filePath
            })
          )
          .pipe(Effect.catchTag('FsServiceError', e => Effect.log(`Could not open file: ${String(e)}`)))
    });
  }

  return result;
});

const findFirstSuccessfulFile = (result: RetrieveResult): Option.Option<string> =>
  // for unknown reasons, the filePath is sometimes prefixed with a backslash
  Arr.head(result.getFileResponses()).pipe(
    Option.flatMap(response => Option.fromNullishOr(response.filePath)),
    Option.map(filePath => filePath.replace(/^\\/, '/'))
  );

export class OrgBrowserRetrieveService extends Context.Service<
  OrgBrowserRetrieveService,
  { readonly retrieve: typeof retrieve }
>()('salesforcedx-vscode-org-browser/OrgBrowserRetrieveService') {}

export const OrgBrowserRetrieveServiceLayer = Layer.succeed(
  OrgBrowserRetrieveService,
  OrgBrowserRetrieveService.of({ retrieve })
);
