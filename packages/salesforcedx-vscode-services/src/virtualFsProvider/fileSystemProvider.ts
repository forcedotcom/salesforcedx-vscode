/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// we disable this rule so the methods match the vscode interface
/* eslint-disable class-methods-use-this */
/* eslint-disable functional/no-throw-statements */
/* eslint-disable functional/no-try-statements */

import { fs } from '@salesforce/core/fs';
import type { MetadataType, RegistryAccess } from '@salesforce/source-deploy-retrieve';
import * as Effect from 'effect/Effect';
import { isError, isNullish, isString, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Buffer } from 'node:buffer';
// Native directory-entry type for the memfs-backed VS Code provider; no runtime import.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import type { Dirent } from 'node:fs'; // eslint-disable-line no-restricted-imports
import * as vscode from 'vscode';
import { Utils, type URI } from 'vscode-uri';
import { unknownToErrorCause } from '../core/shared';
import { joinPathWithBase } from '../vscode/uriUtils';
import { emitter } from './memfsWatcher';
import { VirtualFsProviderError } from './virtualFsProviderError';

/** Convert ENOENT errors to VS Code FileSystemError.FileNotFound */
const handleFileSystemError = (error: unknown, uri: URI): never => {
  if (isError(error) && 'code' in error && error.code === 'ENOENT') {
    throw vscode.FileSystemError.FileNotFound(uri);
  }
  throw error;
};

/** Extract SDR suffix from path: "MyClass.cls" -> "cls", "MyClass.cls-meta.xml" -> "cls" */
const suffixFromPath = (uri: URI): string | undefined => {
  const base = Utils.basename(uri);
  const metaMatch = base.match(/\.([^.]+)-meta\.xml$/);
  if (metaMatch) return metaMatch[1];
  const ext = Utils.extname(uri).slice(1);
  return ext || undefined;
};

/** Bootstrap captures the shared native registry; imperative FS callbacks never run asynchronous service admission. */
const isItReadOnly = (readOnly: FsProvider['readOnly'], uri: URI): boolean => {
  if (!readOnly || readOnly.types.length === 0) return false;
  const suffix = suffixFromPath(uri);
  if (!suffix) return false;
  const metadataType = readOnly.registry.getTypeBySuffix(suffix);
  if (!metadataType) return false;
  return readOnly.types.some(opt => opt.id === metadataType.id);
};

export class FsProvider implements vscode.FileSystemProvider {
  public readonly onDidChangeFile: vscode.Event<vscode.FileChangeEvent[]> = emitter.event;
  public readOnly: { readonly types: readonly MetadataType[]; readonly registry: RegistryAccess } | undefined;

  public exists(uri: URI): boolean {
    return fs.existsSync(uri.path);
  }

  public async stat(uri: URI): Promise<vscode.FileStat> {
    try {
      const stats = fs.statSync(uri.path);

      return {
        type: stats.isDirectory() ? vscode.FileType.Directory : vscode.FileType.File,
        ctime: stats.ctimeMs,
        mtime: stats.mtimeMs,
        size: stats.size,
        ...(isItReadOnly(this.readOnly, uri) ? { permissions: vscode.FilePermission.Readonly } : {})
      };
    } catch (error) {
      return handleFileSystemError(error, uri);
    }
  }

  public readDirectory(uri: URI): [string, vscode.FileType][] {
    try {
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      return (fs.readdirSync(uri.path, { withFileTypes: true }) as Dirent[]).map(dirent => [
        dirent.name,
        dirent.isDirectory() ? vscode.FileType.Directory : vscode.FileType.File
      ]);
    } catch (error) {
      return handleFileSystemError(error, uri);
    }
  }

  public async createDirectory(uri: URI): Promise<void> {
    await fs.promises.mkdir(uri.path, { recursive: true });
    emitter.fire([{ type: vscode.FileChangeType.Created, uri }]);
  }

  public readFile(uri: URI): Uint8Array {
    try {
      // memfs types are loose around readFileSync
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      return new Uint8Array(fs.readFileSync(uri.path) as Buffer);
    } catch (error) {
      return handleFileSystemError(error, uri);
    }
  }

  public async writeFile(
    uri: URI,
    content: Uint8Array,
    _options: { create: boolean; overwrite: boolean }
  ): Promise<void> {
    if (isItReadOnly(this.readOnly, uri)) {
      throw vscode.FileSystemError.NoPermissions(uri);
    }
    const fileExisted = this.exists(uri);
    const program = Effect.tryPromise({
      try: () => fs.promises.writeFile(uri.path, Buffer.from(content)),
      catch: e => new VirtualFsProviderError({ ...unknownToErrorCause(e), message: 'writeFile', path: uri.path })
    });

    await program.pipe(Effect.scoped, Effect.runPromise);

    emitter.fire([{ type: fileExisted ? vscode.FileChangeType.Changed : vscode.FileChangeType.Created, uri }]);
  }

  public async delete(uri: URI, options: { recursive: boolean }): Promise<void> {
    if (isItReadOnly(this.readOnly, uri)) {
      throw vscode.FileSystemError.NoPermissions(uri);
    }
    await fs.promises.rm(uri.path, { recursive: options.recursive, force: true });
    emitter.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
  }

  public async rename(oldUri: URI, newUri: URI, options: { overwrite: boolean }): Promise<void> {
    if (isItReadOnly(this.readOnly, oldUri)) {
      throw vscode.FileSystemError.NoPermissions(oldUri);
    }
    if (!options.overwrite && this.exists(newUri)) {
      throw vscode.FileSystemError.FileExists(newUri);
    }
    await fs.promises.rename(oldUri.path, newUri.path);

    emitter.fire([
      { type: vscode.FileChangeType.Deleted, uri: oldUri },
      { type: vscode.FileChangeType.Created, uri: newUri }
    ]);
  }

  public watch(_uri: URI, _options: { recursive: boolean; excludes: string[] }): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  /**
   * Find files by glob. baseUri optional: when provided (via RelativePattern), search under that URI only; otherwise use workspace folder.
   * The 4 param is usually a cancellation token.  That is omitted here because there's no way to interrupt the glob operation..
   */
  public async findFiles(
    include: vscode.GlobPattern,
    exclude?: vscode.GlobPattern | null,
    maxResults?: number
  ): Promise<URI[]> {
    const pattern = isString(include) ? include : include.pattern;
    const baseUri =
      (typeof include === 'object' && 'baseUri' in include ? include.baseUri : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!baseUri) return [];
    const excludeArr = isNullish(exclude) ? undefined : isString(exclude) ? [exclude] : [exclude.pattern];
    return await Stream.fromAsyncIterable(
      fs.promises.glob(pattern, { cwd: baseUri.path, exclude: excludeArr }),
      error => new VirtualFsProviderError({ ...unknownToErrorCause(error), path: baseUri.path })
    ).pipe(
      Stream.mapEffect(p => Schema.decodeUnknownEffect(Schema.String)(p)),
      Stream.map(p => joinPathWithBase(baseUri, p)),
      // Exclude confirmed directories; keep matches whose stat cannot be read.
      Stream.filterEffect(uri =>
        Effect.try(() => !fs.statSync(uri.path).isDirectory()).pipe(
          Effect.catchTag('UnknownError', () => Effect.succeed(true))
        )
      ),
      stream => (isUndefined(maxResults) ? stream : stream.pipe(Stream.take(maxResults))),
      Stream.runCollect,
      Effect.runPromise
    );
  }
}
