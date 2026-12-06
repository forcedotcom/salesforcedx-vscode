/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { JsonObject } from '../json';
import type { QueryResult } from '../types';
import { getServicesApi } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Match from 'effect/Match';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { getDocumentName } from '../commonUtils';
import {
  DATA_VIEW_ICONS_PATH,
  DATA_VIEW_PATH,
  IMAGES_DIR_NAME,
  QUERY_DATA_VIEW_PANEL_TITLE,
  QUERY_DATA_VIEW_SCRIPT_FILENAME,
  QUERY_DATA_VIEW_STYLE_FILENAME,
  QUERY_DATA_VIEW_TYPE,
  SAVE_ICON_FILENAME,
  TABULATOR_SCRIPT_FILENAME,
  TABULATOR_STYLE_FILENAME
} from '../constants';
import { nls } from '../messages';
import { getSoqlRuntime } from '../services/extensionProvider';
import { type FileFormat, saveQueryResults } from './queryDataFileService';
import { extendQueryData } from './queryDataHelper';
import { getHtml } from './queryDataHtml';

const appendToChannel = (message: string) =>
  getServicesApi.pipe(
    Effect.flatMap(api => api.v2.services.ChannelService),
    Effect.flatMap(svc => svc.appendToChannel(message))
  );

const getWebViewContent = async (webview: vscode.Webview, extensionUri: URI): Promise<string> => {
  const baseStyleUri = webview.asWebviewUri(
    Utils.joinPath(extensionUri, ...DATA_VIEW_PATH, QUERY_DATA_VIEW_STYLE_FILENAME)
  );
  const tabulatorStyleUri = webview.asWebviewUri(
    Utils.joinPath(extensionUri, ...DATA_VIEW_PATH, TABULATOR_STYLE_FILENAME)
  );
  const viewControllerUri = webview.asWebviewUri(
    Utils.joinPath(extensionUri, ...DATA_VIEW_PATH, QUERY_DATA_VIEW_SCRIPT_FILENAME)
  );
  const tabulatorUri = webview.asWebviewUri(Utils.joinPath(extensionUri, ...DATA_VIEW_PATH, TABULATOR_SCRIPT_FILENAME));
  const saveIconUri = webview.asWebviewUri(Utils.joinPath(extensionUri, ...DATA_VIEW_ICONS_PATH, SAVE_ICON_FILENAME));

  return getHtml(
    { baseStyleUri, tabulatorStyleUri, viewControllerUri, tabulatorUri, saveIconUri },
    extensionUri,
    webview
  );
};

const DataViewEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('activate') }),
  Schema.Struct({
    type: Schema.Literal('save_records'),
    format: Schema.Literals(['csv', 'json'] satisfies readonly FileFormat[])
  })
]);
type DataViewEvent = Schema.Schema.Type<typeof DataViewEventSchema>;

export class QueryDataViewService {
  public currentPanel: vscode.WebviewPanel | undefined = undefined;
  public static extensionUri: URI;
  private queryText: string;

  constructor(
    private subscriptions: vscode.Disposable[],
    private queryData: QueryResult<JsonObject>,
    private document: vscode.TextDocument
  ) {
    this.queryText = document.getText();
  }

  public static register(extensionContext: vscode.ExtensionContext): void {
    QueryDataViewService.extensionUri = extensionContext.extensionUri;
  }

  private updateWebviewWith(queryData: QueryResult<JsonObject>) {
    return Effect.promise(
      () =>
        this.currentPanel?.webview.postMessage({
          type: 'update',
          data: extendQueryData(this.queryText, queryData),
          documentName: getDocumentName(this.document)
        }) ?? Promise.resolve(false)
    ).pipe(
      Effect.asVoid,
      Effect.catchCause(cause =>
        appendToChannel(nls.localize('error_unknown_error', 'data_view_post_message')).pipe(
          Effect.andThen(appendToChannel(`soql_error_data_view_post_message: ${String(cause)}`))
        )
      )
    );
  }

  public async createOrShowWebView(): Promise<vscode.Webview> {
    const { extensionUri } = QueryDataViewService;
    this.currentPanel = vscode.window.createWebviewPanel(
      QUERY_DATA_VIEW_TYPE,
      QUERY_DATA_VIEW_PANEL_TITLE,
      vscode.ViewColumn.Two,
      {
        localResourceRoots: [
          Utils.joinPath(extensionUri, ...DATA_VIEW_PATH),
          Utils.joinPath(extensionUri, IMAGES_DIR_NAME)
        ],
        enableScripts: true,
        // Keep the webview's DOM/JS context alive while the tab is hidden so that
        // switching away and back does not destroy and re-render the Tabulator
        // instance. The alternative (letting VS Code tear the webview down on
        // hide) forces a full script reload + a destroy()/new Tabulator() cycle
        // with `renderVertical: 'basic'` on every tab switch, which was measurably
        // ~1s for modestly-sized result sets.
        retainContextWhenHidden: true
      }
    );

    this.currentPanel.onDidDispose(
      () => {
        this.currentPanel = undefined;
      },
      null,
      this.subscriptions
    );

    const salesforceCloudUri = Utils.joinPath(extensionUri, IMAGES_DIR_NAME, 'Salesforce_Cloud.png');
    this.currentPanel.iconPath = {
      light: salesforceCloudUri,
      dark: salesforceCloudUri
    };

    this.currentPanel.webview.html = await getWebViewContent(
      this.currentPanel.webview,
      QueryDataViewService.extensionUri
    );

    // Stream-based message handling: each message dispatched as a named OTel span
    const panel = this.currentPanel;
    const messageFiber = getSoqlRuntime().runFork(
      Stream.callback<unknown>(queue =>
        Effect.acquireRelease(
          Effect.sync(() =>
            panel.webview.onDidReceiveMessage((event: unknown) => {
              Queue.offerUnsafe(queue, event);
            })
          ),
          disposable =>
            Effect.sync(() => {
              disposable.dispose();
            })
        )
      ).pipe(
        Stream.mapEffect(
          message =>
            Schema.decodeUnknownEffect(DataViewEventSchema)(message).pipe(
              Effect.flatMap(event =>
                this.handleMessageEffect(event).pipe(
                  Effect.catchCause(() => appendToChannel(nls.localize('error_unknown_error', event.type)))
                )
              ),
              Effect.catchTag('SchemaError', error =>
                appendToChannel(nls.localize('error_unknown_error', error.message)).pipe(
                  Effect.withSpan('QueryDataView.invalid_message')
                )
              )
            ),
          { concurrency: 'unbounded' }
        ),
        Stream.runDrain
      )
    );
    this.subscriptions.push({ dispose: () => Fiber.interrupt(messageFiber).pipe(Effect.runFork) });

    return this.currentPanel.webview;
  }

  private handleMessageEffect = (message: DataViewEvent) =>
    Match.value(message).pipe(
      Match.discriminatorsExhaustive('type')({
        activate: () => this.updateWebviewWith(this.queryData).pipe(Effect.withSpan('QueryDataView.activate')),
        save_records: ({ format }) =>
          saveQueryResults({
            queryText: this.queryText,
            queryData: this.queryData,
            format,
            document: this.document
          }).pipe(
            Effect.asVoid,
            Effect.catchTag('UserCancellationError', () => Effect.void),
            Effect.catchCause(() =>
              Effect.sync(() => {
                void vscode.window.showErrorMessage(nls.localize('error_data_view_save'));
              })
            ),
            Effect.withSpan('QueryDataView.save_records')
          )
      })
    );
}
