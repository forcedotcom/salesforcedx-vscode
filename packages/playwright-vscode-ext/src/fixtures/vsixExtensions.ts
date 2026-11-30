/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// This is Node.js test infrastructure, not extension code
import * as Command from '@effect/platform/Command';
import { resolveCliPathFromVSCodeExecutablePath } from '@vscode/test-electron';
import * as DateTime from 'effect/DateTime';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as crypto from 'node:crypto';
import { fileSystem, path, runCommand, runFileSystem } from '../utils/platform';

type ExtensionPackageJson = {
  name: string;
  publisher: string;
  version: string;
  extensionDependencies?: string[];
};

type InstalledExtension = {
  identifier?: { id?: string };
  version?: string;
  location?: { path?: string; fsPath?: string };
  relativeLocation?: string;
  metadata?: { source?: string };
};

export type PrepareVsixExtensionsOptions = {
  repoRoot: string;
  packageDirs: string[];
  vscodeExecutable: string;
  marketplaceExtensions?: string[];
};

export type PreparedVsixExtension = {
  directory: string;
  id: string;
  version: string;
  vsixPath: string;
  sha256: string;
};

export type PreparedVsixExtensions = {
  extensionsDir: string;
  extensions: PreparedVsixExtension[];
};

type LocalVsixExtension = Omit<PreparedVsixExtension, 'directory'> & { packageDir: string };

type ProvenanceManifest = {
  marketplaceExtensions: string[];
  extensions: LocalVsixExtension[];
};

const DIAGNOSTIC_LIMIT = 4000;
const LOCK_RETRY_MS = 50;
const LOCK_STALE_MS = 5 * 60_000;
const LOCK_OWNER_FILE = 'owner.json';
const PROVENANCE_FILE = '.vsix-provenance.json';

const unique = <T>(values: T[]): T[] => values.filter((value, index) => values.indexOf(value) === index);

const readExtensionPackageJson = async (repoRoot: string, packageDir: string): Promise<ExtensionPackageJson> =>
  JSON.parse(
    await fileSystem.readFileString(path.join(repoRoot, 'packages', packageDir, 'package.json')).pipe(runFileSystem)
  ) as ExtensionPackageJson;

const orderExtensionDirsForInstall = async (repoRoot: string, packageDirs: string[]): Promise<string[]> => {
  const dirs = unique(packageDirs);
  const packagesByDir = new Map(
    await Promise.all(
      dirs.map(async directory => [directory, await readExtensionPackageJson(repoRoot, directory)] as const)
    )
  );
  const dirsByExtensionId = new Map(
    dirs.map(directory => {
      const extensionPackage = packagesByDir.get(directory)!;
      return [`${extensionPackage.publisher}.${extensionPackage.name}`.toLowerCase(), directory];
    })
  );
  const orderedDirs: string[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (directory: string): void => {
    if (visited.has(directory) || visiting.has(directory)) return;
    visiting.add(directory);
    packagesByDir
      .get(directory)
      ?.extensionDependencies?.map(id => dirsByExtensionId.get(id.toLowerCase()))
      .filter((dependencyDir): dependencyDir is string => dependencyDir !== undefined)
      .map(visit);
    visiting.delete(directory);
    visited.add(directory);
    orderedDirs.push(directory);
  };

  dirs.map(visit);
  return orderedDirs;
};

const resolveLocalExtensions = async (repoRoot: string, packageDirs: string[]): Promise<LocalVsixExtension[]> =>
  await Promise.all(
    (await orderExtensionDirsForInstall(repoRoot, packageDirs)).map(async packageDir => {
      const extensionPackage = await readExtensionPackageJson(repoRoot, packageDir);
      const packagePath = path.join(repoRoot, 'packages', packageDir);
      const expectedVsix = `${extensionPackage.name}-${extensionPackage.version}.vsix`;
      const vsixFiles = (await fileSystem.exists(packagePath).pipe(runFileSystem))
        ? (await fileSystem.readDirectory(packagePath).pipe(runFileSystem))
            .filter(file => file.endsWith('.vsix'))
            .toSorted()
        : [];
      if (!vsixFiles.includes(expectedVsix)) {
        throw new Error(
          `Expected packages/${packageDir}/${expectedVsix}, found [${vsixFiles.join(', ')}]. ` +
            `Run 'npm run vscode:package -w ${packageDir}' first.`
        );
      }
      const vsixPath = path.join(packagePath, expectedVsix);
      return {
        packageDir,
        id: `${extensionPackage.publisher}.${extensionPackage.name}`,
        version: extensionPackage.version,
        vsixPath,
        sha256: crypto
          .createHash('sha256')
          .update(await fileSystem.readFile(vsixPath).pipe(runFileSystem))
          .digest('hex')
      };
    })
  );

const computeCacheKey = (extensions: LocalVsixExtension[], marketplaceExtensions: string[]): string =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify({ vsix: extensions.map(extension => extension.sha256), marketplaceExtensions }))
    .digest('hex')
    .slice(0, 16);

const capturedCommand = async (command: string, args: string[]): Promise<string> => {
  const result = await Command.make(command, ...args).pipe(
    Command.runInShell(process.platform === 'win32'),
    runCommand
  );
  if (result.status !== 0) {
    const diagnostics = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().slice(-DIAGNOSTIC_LIMIT);
    throw new Error(
      `VS Code CLI failed with exit ${result.status}` +
        `${diagnostics ? `\nCaptured diagnostics (last ${diagnostics.length} characters):\n${diagnostics}` : ''}`
    );
  }
  return result.stdout;
};

const extensionDirectory = (extensionsDir: string, extension: InstalledExtension): string => {
  if (extension.relativeLocation) return path.resolve(extensionsDir, extension.relativeLocation);
  const location = extension.location?.fsPath ?? extension.location?.path;
  if (!location)
    throw new Error(`Installed extension ${extension.identifier?.id ?? '<unknown>'} has no directory location`);
  const decoded = decodeURIComponent(location);
  return process.platform === 'win32' && /^\/[A-Za-z]:/u.test(decoded) ? decoded.slice(1) : decoded;
};

const expectedProvenance = (extensions: LocalVsixExtension[], marketplaceExtensions: string[]): ProvenanceManifest => ({
  extensions,
  marketplaceExtensions
});

const validateCache = async (
  extensionsDir: string,
  expectedExtensions: LocalVsixExtension[],
  marketplaceExtensions: string[],
  vscodeExecutable: string
): Promise<PreparedVsixExtension[]> => {
  const provenance = JSON.parse(
    await fileSystem.readFileString(path.join(extensionsDir, PROVENANCE_FILE)).pipe(runFileSystem)
  ) as ProvenanceManifest;
  const expected = expectedProvenance(expectedExtensions, marketplaceExtensions);
  if (JSON.stringify(provenance) !== JSON.stringify(expected)) {
    throw new Error('Invalid VSIX cache provenance manifest');
  }

  const installed = JSON.parse(
    await fileSystem.readFileString(path.join(extensionsDir, 'extensions.json')).pipe(runFileSystem)
  ) as InstalledExtension[];
  const expectedById = new Map(expectedExtensions.map(extension => [extension.id.toLowerCase(), extension]));
  const localInstalled = installed.filter(extension => extension.metadata?.source === 'vsix');
  const localIds = localInstalled.map(extension => extension.identifier?.id?.toLowerCase());
  const duplicates = localIds.filter((id, index) => id !== undefined && localIds.indexOf(id) !== index);
  const localInventory = localInstalled.map(
    extension => `${extension.identifier?.id ?? '<missing-id>'}@${extension.version ?? '<missing-version>'}`
  );
  const expectedInventory = expectedExtensions.map(extension => `${extension.id}@${extension.version}`);
  if (
    localInstalled.length !== expectedExtensions.length ||
    duplicates.length > 0 ||
    localInstalled.some(extension => {
      const expectedExtension = extension.identifier?.id
        ? expectedById.get(extension.identifier.id.toLowerCase())
        : undefined;
      return !expectedExtension || extension.version !== expectedExtension.version;
    })
  ) {
    throw new Error(
      `Invalid local VSIX inventory. Expected exactly [${expectedInventory.join(', ')}], found [${localInventory.join(', ')}]`
    );
  }

  const prepared = await Promise.all(
    expectedExtensions.map(async expectedExtension => {
      const installedExtension = localInstalled.find(
        extension => extension.identifier?.id?.toLowerCase() === expectedExtension.id.toLowerCase()
      )!;
      const directory = extensionDirectory(extensionsDir, installedExtension);
      const relativeDirectory = path.relative(extensionsDir, directory);
      if (relativeDirectory.startsWith('..') || path.isAbsolute(relativeDirectory)) {
        throw new Error(`Installed extension ${expectedExtension.id} references directory outside cache: ${directory}`);
      }
      const extensionPackage = JSON.parse(
        await fileSystem.readFileString(path.join(directory, 'package.json')).pipe(runFileSystem)
      ) as ExtensionPackageJson;
      const packageId = `${extensionPackage.publisher}.${extensionPackage.name}`;
      if (
        packageId.toLowerCase() !== expectedExtension.id.toLowerCase() ||
        extensionPackage.version !== expectedExtension.version
      ) {
        throw new Error(
          `Installed extension directory mismatch for ${expectedExtension.id}: package.json contains ${packageId}@${extensionPackage.version}`
        );
      }
      return {
        directory,
        id: expectedExtension.id,
        version: expectedExtension.version,
        vsixPath: expectedExtension.vsixPath,
        sha256: expectedExtension.sha256
      };
    })
  );

  const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutable);
  const listed = (
    await capturedCommand(cli, ['--extensions-dir', extensionsDir, '--list-extensions', '--show-versions'])
  )
    .split(/\r?\n/u)
    .map(line => line.trim().toLowerCase())
    .filter(Boolean);
  const missing = [
    ...expectedExtensions.map(extension => `${extension.id}@${extension.version}`.toLowerCase()),
    ...marketplaceExtensions.map(id => `${id.toLowerCase()}@`)
  ].filter(expectedEntry =>
    expectedEntry.endsWith('@')
      ? !listed.some(entry => entry.startsWith(expectedEntry))
      : !listed.includes(expectedEntry)
  );
  if (missing.length > 0) {
    throw new Error(
      `Invalid VS Code CLI extension inventory. Missing [${missing.join(', ')}], found [${listed.join(', ')}]`
    );
  }
  return prepared;
};

const isFileSystemError = (error: unknown, code: string): boolean =>
  error instanceof Error && 'code' in error && error.code === code;

type CacheLockOwner = {
  pid: number;
  createdAt: number;
  token: string;
};

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isFileSystemError(error, 'EPERM');
  }
};

const isCacheLockStale = async (lockDir: string): Promise<boolean> => {
  const lockStat = await fileSystem.stat(lockDir).pipe(runFileSystem);
  const lockAge =
    DateTime.unsafeNow().pipe(DateTime.toEpochMillis) -
    Option.match(lockStat.mtime, {
      onNone: () => {
        throw new Error(`Missing modification time for cache lock: ${lockDir}`);
      },
      onSome: date => date.getTime()
    });
  try {
    const owner = JSON.parse(
      await fileSystem.readFileString(path.join(lockDir, LOCK_OWNER_FILE)).pipe(runFileSystem)
    ) as Partial<CacheLockOwner>;
    return typeof owner.pid !== 'number' || typeof owner.createdAt !== 'number' || !isProcessAlive(owner.pid);
  } catch (error) {
    if (!isFileSystemError(error, 'ENOENT') && !(error instanceof SyntaxError)) throw error;
    return lockAge > LOCK_STALE_MS;
  }
};

const removeStaleCacheLock = async (lockDir: string): Promise<void> => {
  const abandonedDir = `${lockDir}.abandoned.${process.pid}.${crypto.randomUUID()}`;
  try {
    await fileSystem.rename(lockDir, abandonedDir).pipe(runFileSystem);
  } catch (error) {
    if (isFileSystemError(error, 'ENOENT')) return;
    throw error;
  }
  await fileSystem.remove(abandonedDir, { recursive: true, force: true }).pipe(runFileSystem);
};

const acquireCacheLock = async (lockDir: string): Promise<() => Promise<void>> => {
  await fileSystem.makeDirectory(path.dirname(lockDir), { recursive: true }).pipe(runFileSystem);
  const owner: CacheLockOwner = {
    pid: process.pid,
    createdAt: DateTime.unsafeNow().pipe(DateTime.toEpochMillis),
    token: crypto.randomUUID()
  };
  while (true) {
    try {
      await fileSystem.makeDirectory(lockDir).pipe(runFileSystem);
      try {
        await fileSystem
          .writeFileString(path.join(lockDir, LOCK_OWNER_FILE), JSON.stringify(owner))
          .pipe(runFileSystem);
      } catch (error) {
        await fileSystem.remove(lockDir, { recursive: true, force: true }).pipe(runFileSystem);
        throw error;
      }
      return async () => {
        try {
          const currentOwner = JSON.parse(
            await fileSystem.readFileString(path.join(lockDir, LOCK_OWNER_FILE)).pipe(runFileSystem)
          ) as CacheLockOwner;
          if (currentOwner.token === owner.token)
            await fileSystem.remove(lockDir, { recursive: true, force: true }).pipe(runFileSystem);
        } catch (error) {
          if (!isFileSystemError(error, 'ENOENT')) throw error;
        }
      };
    } catch (error) {
      if (!isFileSystemError(error, 'EEXIST')) throw error;
      try {
        if (await isCacheLockStale(lockDir)) {
          await removeStaleCacheLock(lockDir);
          continue;
        }
      } catch (staleCheckError) {
        if (isFileSystemError(staleCheckError, 'ENOENT')) continue;
        throw staleCheckError;
      }
      await Effect.sleep(Duration.millis(LOCK_RETRY_MS)).pipe(Effect.runPromise);
    }
  }
};

const removeInvalidCache = async (extensionsDir: string): Promise<void> => {
  const invalidDir = `${extensionsDir}.invalid.${process.pid}.${crypto.randomUUID()}`;
  try {
    await fileSystem.rename(extensionsDir, invalidDir).pipe(runFileSystem);
  } catch (error) {
    if (isFileSystemError(error, 'ENOENT')) return;
    throw error;
  }
  await fileSystem.remove(invalidDir, { recursive: true, force: true }).pipe(runFileSystem);
};

const installCache = async (
  extensionsDir: string,
  extensions: LocalVsixExtension[],
  marketplaceExtensions: string[],
  vscodeExecutable: string
): Promise<void> => {
  const temporaryDir = await fileSystem
    .makeTempDirectory({
      directory: path.dirname(extensionsDir),
      prefix: `${path.basename(extensionsDir)}.tmp.${process.pid}.`
    })
    .pipe(runFileSystem);
  const userDataDir = path.join(temporaryDir, '.ud');
  const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutable);
  try {
    for (const extension of extensions) {
      await capturedCommand(cli, [
        '--extensions-dir',
        temporaryDir,
        '--user-data-dir',
        userDataDir,
        '--install-extension',
        extension.vsixPath
      ]);
    }
    for (const id of marketplaceExtensions) {
      await capturedCommand(cli, [
        '--extensions-dir',
        temporaryDir,
        '--user-data-dir',
        userDataDir,
        '--install-extension',
        id,
        '--force'
      ]);
    }
    await fileSystem
      .writeFileString(
        path.join(temporaryDir, PROVENANCE_FILE),
        JSON.stringify(expectedProvenance(extensions, marketplaceExtensions), undefined, 2)
      )
      .pipe(runFileSystem);
    await validateCache(temporaryDir, extensions, marketplaceExtensions, vscodeExecutable);
    await fileSystem.rename(temporaryDir, extensionsDir).pipe(runFileSystem);
  } catch (error) {
    await fileSystem.remove(temporaryDir, { recursive: true, force: true }).pipe(runFileSystem);
    throw error;
  }
};

/** Prepares root-built VSIXs in an isolated, content-addressed VS Code extensions cache. */
export const prepareVsixExtensions = async ({
  repoRoot,
  packageDirs,
  vscodeExecutable,
  marketplaceExtensions: requestedMarketplaceExtensions = []
}: PrepareVsixExtensionsOptions): Promise<PreparedVsixExtensions> => {
  const extensions = await resolveLocalExtensions(repoRoot, packageDirs);
  const marketplaceExtensions = unique(requestedMarketplaceExtensions.map(id => id.toLowerCase())).toSorted();
  const cacheKey = computeCacheKey(extensions, marketplaceExtensions);
  const extensionsDir = path.join(repoRoot, '.vscode-test', `ext-${cacheKey}`);
  const releaseLock = await acquireCacheLock(`${extensionsDir}.lock`);
  try {
    if (await fileSystem.exists(extensionsDir).pipe(runFileSystem)) {
      try {
        return {
          extensionsDir,
          extensions: await validateCache(extensionsDir, extensions, marketplaceExtensions, vscodeExecutable)
        };
      } catch {
        await removeInvalidCache(extensionsDir);
      }
    }
    await installCache(extensionsDir, extensions, marketplaceExtensions, vscodeExecutable);
    return {
      extensionsDir,
      extensions: await validateCache(extensionsDir, extensions, marketplaceExtensions, vscodeExecutable)
    };
  } finally {
    await releaseLock();
  }
};
