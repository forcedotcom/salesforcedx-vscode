/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodePath from '@effect/platform-node/NodePath';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import { isString } from 'effect/Predicate';
import { URI, Utils } from 'vscode-uri';

/** Native string paths required by SDK cache keys and Node exporters, including on Windows. */
export const nativePath = NodePath.layer.pipe(
  Layer.build,
  Effect.scoped,
  Effect.map(Context.get(Path.Path)),
  Effect.runSync
);

/** Preserve URI schemes, UNC paths and Windows drive normalization used by FsService. */
export const toUri = (filePath: string | URI): URI => {
  if (!isString(filePath)) return filePath;
  if (/^[a-z][\w+.-]*:/i.test(filePath) && !/^[a-z]:/i.test(filePath)) return URI.parse(filePath);
  if (filePath.startsWith('\\\\')) return URI.file(`/${filePath.slice(2).replaceAll('\\', '/')}`);
  // Build-time define must remain visible to esbuild for dead-code elimination.
  // @effect-diagnostics-next-line effect/processEnv:off
  if (process.env.ESBUILD_PLATFORM === 'web') return URI.parse(`memfs:${filePath}`);
  const uri = URI.file(filePath);
  return /^\/[A-Z]:[/\\]/.test(uri.path)
    ? uri.with({ path: uri.path.replace(/^\/[A-Z]:/, match => match.toLowerCase()) })
    : uri;
};
export const uriToPath = (uri: URI): string => (uri.scheme === 'file' ? uri.fsPath : uri.path);
export const uriOrString = (value: URI | string): string => (isString(value) ? value : value.toString());

/** Join baseUri with a path string (e.g. glob result). Normalizes backslashes for cross-platform. */
export const joinPathWithBase = (baseUri: URI, pathString: string): URI =>
  Utils.joinPath(baseUri, ...pathString.replaceAll('\\', '/').split('/').filter(Boolean));
