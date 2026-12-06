/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { JsonObject } from '../json';
import type { QueryResult } from '../types';
import type { DataProvider } from './dataProviders/iDataProvider';
import { getServicesApi } from '@salesforce/effect-ext-utils';
import { isUriEqualOrWithin } from '@salesforce/vscode-services/v2/uriComparison';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as String from 'effect/String';
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';
import { getDocumentName } from '../commonUtils';
import { nls } from '../messages';
import { messages } from '../messages/i18n';
import { type SuccessOnlyCommandKey } from '../utils/notificationMode';
import { CsvDataProvider } from './dataProviders/csvDataProvider';
import { JsonDataProvider } from './dataProviders/jsonDataProvider';

export type FileFormat = CsvDataProvider['fileExtension'] | JsonDataProvider['fileExtension'];

/**
 * Matches a single character that must not appear in an export file name (user input before `.csv` / `.json`).
 * Character class maps to:
 * - `/` `\` — path separators (would embed directories or escape the intended folder)
 * - `<` `>` `:` `"` `|` `?` `*` — reserved in Windows file names (and problematic on other OSes)
 * - `\x00`–`\x1f` — ASCII C0 control codes (NUL through Unit Separator), not allowed in portable file names
 */
const invalidFileNameCharRegExp = /[/\\<>:"|?*\x00-\x1f]/;

const stripTrailingExtension = (base: string, ext: string): string => {
  const suffix = `.${ext}`;
  if (base.toLowerCase().endsWith(suffix.toLowerCase())) {
    return base.slice(0, -suffix.length);
  }
  return base;
};

const getExportFileStemFromDocument = (document: vscode.TextDocument, fileExtension: string): string => {
  let stem = stripTrailingExtension(getDocumentName(document).trim(), fileExtension);
  stem = stripTrailingExtension(stem, 'soql');
  if (stem.length > 0) {
    return stem;
  }
  const timestamp = DateTime.nowUnsafe().pipe(DateTime.formatIso).replaceAll(/[:.]/g, '-');
  return `soql-query-results-${timestamp}`;
};

const validateExportResultsFileNameInput = (value: string, fileExtension: string): string | undefined => {
  const trimmed = value.trim();
  if (!trimmed) {
    return nls.localize('soql_export_results_file_name_empty_error');
  }
  const base = stripTrailingExtension(trimmed, fileExtension);
  if (!base) {
    return nls.localize('soql_export_results_file_name_format_error');
  }
  if (base === '.' || base === '..') {
    return nls.localize('soql_export_results_file_name_format_error');
  }
  if (invalidFileNameCharRegExp.test(base)) {
    return nls.localize('soql_export_results_file_name_format_error');
  }
  return undefined;
};

const normalizeExportResultsFileBaseName = (value: string, fileExtension: string): string =>
  stripTrailingExtension(value.trim(), fileExtension);

const SAVE_COMMAND: SuccessOnlyCommandKey = messages.save_query_results_text;

const selectExportDestination = Effect.fn('queryDataFileService.selectExportDestination')(function* (params: {
  dataProvider: DataProvider;
  document: vscode.TextDocument;
}) {
  const { dataProvider, document } = params;
  const api = yield* getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  if (document.uri.scheme === 'file') {
    return yield* Effect.promise(() =>
      vscode.window.showSaveDialog({
        defaultUri: Utils.joinPath(Utils.dirname(document.uri), dataProvider.getFileName())
      })
    ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));
  }

  const workspaceInfo = yield* api.v2.services.WorkspaceService.use(service => service.getWorkspaceInfoOrThrow());

  const defaultStem = getExportFileStemFromDocument(document, dataProvider.fileExtension);

  const rawName = yield* Effect.promise(() =>
    vscode.window.showInputBox({
      prompt: nls.localize('soql_export_results_file_name_prompt'),
      value: defaultStem,
      validateInput: (v: string) => validateExportResultsFileNameInput(v, dataProvider.fileExtension)
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation), Effect.map(String.trim));

  const fileNameBase = normalizeExportResultsFileBaseName(rawName, dataProvider.fileExtension);

  const outputDir = yield* promptService.promptForOutputDir({
    defaultUri: Utils.joinPath(workspaceInfo.uri, 'scripts', 'soql'),
    description: nls.localize('soql_output_dir_default_description'),
    pickerPlaceHolder: nls.localize('soql_output_dir_prompt')
  });

  const fileUri = Utils.joinPath(outputDir, `${fileNameBase}.${dataProvider.fileExtension}`);

  yield* promptService.ensureMetadataOverwriteOrThrow({ uris: [fileUri] });

  return fileUri;
});

export const saveQueryResults = Effect.fn('queryDataFileService.saveQueryResults')(function* (params: {
  queryText: string;
  queryData: QueryResult<JsonObject>;
  format: FileFormat;
  document: vscode.TextDocument;
}) {
  const { queryText, queryData, format, document } = params;
  const documentName = stripTrailingExtension(getDocumentName(document), 'soql');
  const dataProvider = Match.value(format).pipe(
    Match.when('csv', () => new CsvDataProvider(documentName)),
    Match.when('json', () => new JsonDataProvider(documentName)),
    Match.exhaustive
  );
  const fileUri = yield* selectExportDestination({ dataProvider, document });
  const fileContentString = dataProvider.getFileContent(queryText, queryData.records);
  const api = yield* getServicesApi;
  yield* api.v2.services.FsService.use(service => service.writeFile(fileUri, fileContentString));
  const { uri: workspaceUri } = yield* api.v2.services.WorkspaceService.use(service =>
    service.getWorkspaceInfoOrThrow()
  );
  // Only reveal saved file if its inside current workspace
  if (isUriEqualOrWithin(workspaceUri, fileUri)) {
    yield* Effect.promise(() => vscode.commands.executeCommand('revealInExplorer', fileUri));
  }
  yield* api.v2.services.NotificationModeService.use(service =>
    service.showSuccessNotification(SAVE_COMMAND, nls.localize('info_file_save_success', Utils.basename(fileUri)))
  );
  return fileUri;
});
