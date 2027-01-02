/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getServicesApi } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import type * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { DATA_VIEW_PATH, HTML_FILE } from '../constants';
import { replaceCspMetaTag } from '../editor/htmlUtils';
import { getSoqlRuntime } from '../services/extensionProvider';

export const getHtml = async (
  assets: { [index: string]: URI },
  extensionUri: URI,
  webview: vscode.Webview
): Promise<string> => {
  const { baseStyleUri, tabulatorStyleUri, viewControllerUri, tabulatorUri, saveIconUri } = assets;

  const dataViewDistUri = Utils.joinPath(extensionUri, ...DATA_VIEW_PATH);
  const html = await getSoqlRuntime().runPromise(
    Effect.gen(function* () {
      const api = yield* getServicesApi;
      return yield* api.v2.services.FsService.use(service =>
        service.readFile(Utils.joinPath(dataViewDistUri, HTML_FILE))
      );
    })
  );
  // Replace asset placeholders with webview URIs. Multiple buttons use the save icon.
  return replaceCspMetaTag(html, webview)
    .replace('${tabulatorStyleUri}', tabulatorStyleUri.toString())
    .replace('${baseStyleUri}', baseStyleUri.toString())
    .replace('${tabulatorUri}', tabulatorUri.toString())
    .replace('${viewControllerUri}', viewControllerUri.toString())
    .replaceAll('${iconSave}', saveIconUri.toString());
};
