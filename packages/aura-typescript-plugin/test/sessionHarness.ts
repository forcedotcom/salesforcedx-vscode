/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNotUndefined } from 'effect/Predicate';
import ts from 'typescript/lib/tsserverlibrary.js';
import init from '../src/plugin.js';

export const controllerFile = '/workspace/aura/Demo/DemoController.js';
export const helperFile = '/workspace/aura/Demo/DemoHelper.js';
export const rendererFile = '/workspace/aura/Demo/DemoRenderer.js';
export const declarationsFile = '/resources/aura.d.ts';
// Deliberately tiny host fixture, not a second maintained Aura schema.
export const declarations = `
export namespace Aura {
  interface Component { getGlobalId(): string; getEvent(name: string): Event; }
  interface Event { getParam(name: string): unknown; fire(): void; }
}
export declare const $A: { get(name: string): Aura.Event; util: { isEmpty(value: unknown): boolean; }; };
`;
export const controllerText = `({
  run: function(component, event, helper) {
    const alias = component;
    alias.getGlobalId();
    event.fire();
    helper.save('value');
    $A.util.isEmpty('value');
  }
});`;
export const helperText = '({ save: function(value) { return String(value); } });';

type Settings = {
  partialSemantic?: boolean;
  readableFiles?: readonly string[];
  controllerFileName?: string;
  canUseEvents?: boolean;
  configured?: boolean;
  enabled?: boolean;
  late?: boolean;
  files?: ReadonlyMap<string, string>;
  config?: object;
  factory?: ts.server.PluginModuleFactory;
};

export const makeSession = (settings: Settings = {}) => {
  const files = new Map<string, string>([
    [controllerFile, controllerText],
    [helperFile, helperText],
    [declarationsFile, declarations],
    ...(settings.configured === false
      ? []
      : [
          [
            '/workspace/jsconfig.json',
            JSON.stringify({
              compileOnSave: true,
              compilerOptions: {
                allowJs: true,
                checkJs: true,
                noEmit: false,
                outDir: '/workspace/out',
                target: 'es2022'
              },
              include: ['aura/**/*.js', 'plain.js']
            })
          ] as const
        ]),
    ...(settings.files ?? [])
  ]);
  const plugin = (settings.factory ?? init)({ typescript: ts });
  const loaded: { info: ts.server.PluginCreateInfo; service: ts.LanguageService }[] = [];
  const deferred: (() => void)[] = [];
  const logs: string[] = [];
  const writes: { file: string; text: string }[] = [];
  const events: { name: string; body: object }[] = [];
  const canceled = new Set<boolean>();
  const fileWatchers = new Map<string, readonly ts.FileWatcherCallback[]>();
  const directoryWatchers = new Map<string, readonly ts.DirectoryWatcherCallback[]>();
  const config = {
    enable: settings.enabled !== false,
    roots: ['/workspace/aura'],
    declarationsPath: declarationsFile,
    activationMode: 'always',
    ...settings.config
  };
  const factory: ts.server.PluginModuleFactory = () => ({
    create: info => {
      const actualInfo = { ...info, config };
      if (settings.late === true) {
        const slot = { info: actualInfo, service: info.languageService };
        loaded.push(slot);
        deferred.push(() => {
          slot.service = plugin.create(actualInfo);
        });
        return new Proxy(info.languageService, {
          get: (_target, key, receiver) => Reflect.get(slot.service, key, receiver)
        });
      }
      const service = plugin.create(actualInfo);
      loaded.push({ info: actualInfo, service });
      return service;
    },
    onConfigurationChanged: value => plugin.onConfigurationChanged?.(value)
  });
  const host: ts.server.ServerHost = {
    ...ts.sys,
    readFile: name =>
      settings.partialSemantic === true && files.has(name) && settings.readableFiles?.includes(name) !== true
        ? undefined
        : (files.get(name) ?? ts.sys.readFile(name)),
    fileExists: name =>
      settings.partialSemantic === true && files.has(name) && settings.readableFiles?.includes(name) !== true
        ? false
        : files.has(name) || ts.sys.fileExists(name),
    directoryExists: name =>
      name === '/workspace' || name.startsWith('/workspace/') || name === '/resources' || ts.sys.directoryExists(name),
    getDirectories: path =>
      path.startsWith('/workspace')
        ? [
            ...new Set(
              [...files.keys()]
                .filter(name => name.startsWith(`${path.replace(/\/$/, '')}/`))
                .flatMap(name => {
                  const rest = name.slice(path.replace(/\/$/, '').length + 1);
                  return rest.includes('/') ? [rest.split('/')[0]!] : [];
                })
            )
          ]
        : ts.sys.getDirectories(path),
    readDirectory: (path, extensions, exclude, include, depth) =>
      path.startsWith('/workspace')
        ? [...files.keys()].filter(
            name =>
              name.startsWith(`${path.replace(/\/$/, '')}/`) &&
              !name.slice(path.replace(/\/$/, '').length + 1).includes('/')
          )
        : ts.sys.readDirectory(path, extensions, exclude, include, depth),
    getCurrentDirectory: () => '/workspace',
    watchFile: (path, callback) => {
      fileWatchers.set(path, [...(fileWatchers.get(path) ?? []), callback]);
      return {
        close: () =>
          fileWatchers.set(
            path,
            (fileWatchers.get(path) ?? []).filter(candidate => candidate !== callback)
          )
      };
    },
    watchDirectory: (path, callback) => {
      directoryWatchers.set(path, [...(directoryWatchers.get(path) ?? []), callback]);
      return {
        close: () =>
          directoryWatchers.set(
            path,
            (directoryWatchers.get(path) ?? []).filter(candidate => candidate !== callback)
          )
      };
    },
    setImmediate,
    clearImmediate,
    setTimeout,
    clearTimeout,
    write: () => undefined,
    writeFile: (file, text) => {
      writes.push({ file, text });
    },
    require: () => ({ module: factory, error: undefined })
  };
  const session = new ts.server.Session({
    serverMode:
      settings.partialSemantic === true ? ts.LanguageServiceMode.PartialSemantic : ts.LanguageServiceMode.Semantic,
    host,
    cancellationToken: {
      isCancellationRequested: () => canceled.has(true),
      setRequest: () => undefined,
      resetRequest: () => undefined
    },
    useSingleInferredProject: true,
    useInferredProjectPerProjectRoot: false,
    typingsInstaller: ts.server.nullTypingsInstaller,
    byteLength: value => Buffer.byteLength(value),
    hrtime: () => [0, 0],
    canUseEvents: settings.canUseEvents ?? false,
    logger: {
      close: () => undefined,
      hasLevel: () => true,
      loggingEnabled: () => true,
      perftrc: () => undefined,
      info: message => logs.push(message),
      startGroup: () => undefined,
      endGroup: () => undefined,
      msg: message => logs.push(message),
      getLogFileName: () => undefined
    },
    globalPlugins: ['@salesforce/aura-typescript-plugin'],
    pluginProbeLocations: ['/plugins'],
    allowLocalPluginLoads: false
  });
  const emitEvent = session.event.bind(session);
  session.event = (body, name) => {
    events.push({ name, body });
    emitEvent(body, name);
  };
  const request = (command: string, args: object) =>
    session.executeCommand({ seq: 1, type: 'request', command, arguments: args }).response;
  const open = (file: string, text?: string) =>
    request('open', { file, ...(isNotUndefined(text) ? { fileContent: text } : {}) });
  open(settings.controllerFileName ?? controllerFile, settings.partialSemantic === true ? controllerText : undefined);
  const entry = loaded[0];
  assert(entry, logs.join('\n'));
  const notifyFile = (file: string, event: ts.FileWatcherEventKind) => {
    (fileWatchers.get(file) ?? []).forEach(callback => callback(file, event));
    [...directoryWatchers]
      .filter(([path]) => file.startsWith(`${path}/`))
      .forEach(([, callbacks]) => callbacks.forEach(callback => callback(file)));
    entry.info.project.updateGraph();
  };
  const change = (file: string, before: string, after: string) => {
    const lines = before.split('\n');
    return request('change', {
      file,
      line: 1,
      offset: 1,
      endLine: lines.length,
      endOffset: (lines.at(-1)?.length ?? 0) + 1,
      insertString: after
    });
  };
  return {
    request,
    open,
    change,
    files,
    writes,
    events,
    logs,
    cancel: () => canceled.add(true),
    resetCancellation: () => canceled.clear(),
    get service() {
      return entry.service;
    },
    get project() {
      return entry.info.project;
    },
    load: () => deferred.forEach(load => load()),
    configure: (value: object) => plugin.onConfigurationChanged?.({ ...config, ...value }),
    removeFile: (file: string) => {
      files.delete(file);
      notifyFile(file, ts.FileWatcherEventKind.Deleted);
    },
    renameFile: (before: string, after: string) => {
      const contents = files.get(before);
      assert(typeof contents === 'string');
      files.delete(before);
      files.set(after, contents);
      notifyFile(before, ts.FileWatcherEventKind.Deleted);
      notifyFile(after, ts.FileWatcherEventKind.Created);
    },
    close: () => loaded.forEach(loadedProject => loadedProject.info.project.close())
  };
};

export const display = (value: ts.QuickInfo | undefined) => value?.displayParts?.map(part => part.text).join('');
export const completion = (session: ReturnType<typeof makeSession>, file: string, text: string, needle: string) =>
  session.service.getCompletionsAtPosition(file, text.indexOf(needle) + needle.length, {});
