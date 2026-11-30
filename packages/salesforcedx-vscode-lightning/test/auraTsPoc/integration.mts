/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import assert from 'node:assert/strict';
// eslint-disable-next-line no-restricted-imports -- Standalone Node tsserver harness, never bundled into either extension host.
import { readFileSync } from 'node:fs';
// eslint-disable-next-line import/no-extraneous-dependencies -- Uses repository-root TypeScript devDependency in this standalone harness.
import ts from 'typescript/lib/tsserverlibrary.js';

const root = new URL('./generated/', import.meta.url).pathname;
const file = `${root}workspace/force-app/main/default/aura/Demo/DemoController.js`;
const text = readFileSync(file, 'utf8');
const ambientOnly = process.argv.includes('--ambient-only');
const log: string[] = [];
const watchers: ts.FileWatcher[] = [];
const host: ts.server.ServerHost = {
  ...ts.sys,
  setImmediate,
  clearImmediate,
  setTimeout,
  clearTimeout,
  watchFile: (...args) => {
    const watcher = ts.sys.watchFile!(...args);
    watchers.push(watcher);
    return watcher;
  },
  watchDirectory: (...args) => {
    const watcher = ts.sys.watchDirectory!(...args);
    watchers.push(watcher);
    return watcher;
  }
};
const session = new ts.server.Session({
  host,
  cancellationToken: ts.server.nullCancellationToken,
  useSingleInferredProject: false,
  useInferredProjectPerProjectRoot: false,
  typingsInstaller: ts.server.nullTypingsInstaller,
  byteLength: value => Buffer.byteLength(value),
  hrtime: () => {
    const nanos = performance.now() * 1e6;
    return [Math.floor(nanos / 1e9), nanos % 1e9];
  },
  canUseEvents: false,
  logger: {
    close: () => {},
    hasLevel: () => true,
    loggingEnabled: () => true,
    perftrc: () => {},
    info: message => log.push(message),
    startGroup: () => {},
    endGroup: () => {},
    msg: message => log.push(message),
    getLogFileName: () => undefined
  },
  globalPlugins: ambientOnly ? [] : ['@salesforce/aura-ts-poc'],
  pluginProbeLocations: [root],
  allowLocalPluginLoads: false
});
let seq = 0;
type Responses = {
  open: undefined;
  close: undefined;
  change: undefined;
  projectInfo: NonNullable<ts.server.protocol.ProjectInfoResponse['body']>;
  completionInfo: ts.server.protocol.CompletionInfo;
  quickinfo: ts.server.protocol.QuickInfoResponseBody;
  definition: ts.server.protocol.FileSpan[];
  signatureHelp: ts.server.protocol.SignatureHelpItems;
};
const request = <Command extends keyof Responses>(command: Command, args: object): Responses[Command] =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- TS Session erases command/response correlation. Keep that protocol boundary here, not at every assertion.
  session.executeCommand({ seq: ++seq, type: 'request', command, arguments: args }).response as Responses[Command];
const at = (needle: string, delta = needle.length) => {
  const offset = text.indexOf(needle) + delta;
  const prefix = text.slice(0, offset).split('\n');
  return { file, line: prefix.length, offset: prefix.at(-1)!.length + 1 };
};
const program = Effect.sync(() => {
  request('open', { file });
  const project = request('projectInfo', {
    file,
    needFileNameList: true
  });
  assert(project);
  assert(project.configFileName.endsWith('/aura/jsconfig.json'));
  assert(
    project.fileNames?.some(name => name.endsWith('/.sfdx/typings/aura/aura.d.ts')),
    'config must discover declarations'
  );
  const completions = (needle: string) => request('completionInfo', at(needle));
  assert(completions('$A.util.').entries.some(entry => entry.name === 'hasClass'));
  assert(completions('eventAlias.').entries.some(entry => entry.name === 'setParams'));
  assert(completions('$A.localizationService.').entries.some(entry => entry.name === 'formatDate'));
  const hover = request('quickinfo', at('formatDate', 3));
  assert(hover.displayString.includes('string'), JSON.stringify(hover));
  const definition = request('definition', at('formatDate', 3));
  assert(definition.some(item => item.file.endsWith('/aura.d.ts')));
  const signature = request('signatureHelp', at('formatDate('));
  assert(signature.items[0].parameters[0].displayParts.some(part => part.text === 'value'));
  const plainFile = `${root}workspace/unrelated/plain.js`;
  request('open', { file: plainFile });
  const plainProject = request('projectInfo', {
    file: plainFile,
    needFileNameList: true
  });
  assert(
    !plainProject?.fileNames?.some(name => name.endsWith('/aura/aura.d.ts')),
    'unrelated configured project excludes Aura'
  );
  const plainCompletion = request('completionInfo', { file: plainFile, line: 1, offset: 9 });
  assert(
    !plainCompletion?.entries.some(entry => entry.name === 'hasClass'),
    'no declarations means no typed util members'
  );
  if (ambientOnly) {
    assert(
      !completions('cmp.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      ),
      'ambient declarations cannot type a local parameter'
    );
    return {
      typescript: ts.version,
      project,
      checks: [
        'ambient-only: config discovery, util, event alias, localization, hover, definition, signature',
        'unrelated project exclusion',
        'no declarations negative',
        'unannotated parameter negative'
      ]
    };
  }
  assert(
    log.some(line => line.includes('aura-ts-poc loaded TypeScript')),
    log.join('\n')
  );
  assert(
    completions('cmp.').entries.some(
      entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
    ),
    'positional component completion'
  );
  assert(
    completions('evt.').entries.some(
      entry => entry.name === 'getParam' && entry.kind === ts.ScriptElementKind.memberFunctionElement
    ),
    'positional event completion'
  );
  assert(
    completions('tools.').entries.some(
      entry => entry.name === 'save' && entry.kind === ts.ScriptElementKind.memberVariableElement
    ),
    JSON.stringify(completions('tools.'))
  );
  assert(request('quickinfo', at('cmp', 2)).displayString.includes('cmp: AuraComponent'));
  assert(request('quickinfo', at('evt', 2)).displayString.includes('evt: AuraEvent'));
  assert(request('quickinfo', at('tools', 2)).displayString.includes('save:'));
  const helperDefinition = request('definition', at('tools.save', 8));
  assert(
    helperDefinition.some(item => item.file.endsWith('/DemoHelper.js')),
    JSON.stringify(helperDefinition)
  );
  const helperText = readFileSync(`${root}workspace/force-app/main/default/aura/Demo/DemoHelper.js`, 'utf8');
  const target = helperDefinition.find(item => item.file.endsWith('/DemoHelper.js'))!;
  assert.equal(target.start.line, 1);
  assert.equal(target.start.offset, helperText.indexOf('save') + 1, 'helper original-source definition offset');
  const helperFile = file.replace('Controller.js', 'Helper.js');
  request('open', { file: helperFile });
  assert(
    completions('tools.').entries.some(
      entry => entry.name === 'save' && entry.kind === ts.ScriptElementKind.memberVariableElement
    )
  );
  const changedHelper = "\n({ newer: function() { return 'hello'.toUpperCase(); } });\n";
  request('change', { file: helperFile, line: 1, offset: 1, endLine: 2, endOffset: 1, insertString: changedHelper });
  const edited = completions('tools.');
  assert(
    edited.entries.some(entry => entry.name === 'newer' && entry.kind === ts.ScriptElementKind.memberVariableElement),
    'unsaved helper edits refresh'
  );
  assert(
    !edited.entries.some(entry => entry.name === 'save' && entry.kind === ts.ScriptElementKind.memberVariableElement),
    'deleted helper member disappears'
  );
  const changedController = text.replace('tools.save', 'tools.newer');
  request('change', {
    file,
    line: 1,
    offset: 1,
    endLine: text.split('\n').length,
    endOffset: 1,
    insertString: changedController
  });
  const changedDefinition = request('definition', at('tools.save', 8));
  assert(
    changedDefinition.some(item => item.file === helperFile && item.start.line === 2 && item.start.offset === 4),
    JSON.stringify(changedDefinition)
  );
  const changedHover = request('quickinfo', at('tools.save', 8));
  assert(changedHover.displayString.includes('newer: () => string'), changedHover.displayString);
  const shadow =
    '({ run: function(renamed, event, helper) { const alias = renamed; alias.getGlobalId(); function inner(renamed) { renamed.missing(); } } });';
  request('close', { file });
  request('open', { file, fileContent: shadow });
  const shadowAt = (needle: string) => ({ file, line: 1, offset: shadow.indexOf(needle) + needle.length + 1 });
  const aliasCompletion = request('completionInfo', shadowAt('alias.'));
  assert(
    aliasCompletion.entries.some(
      entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
    ),
    JSON.stringify({
      message: 'parameter alias preserves type',
      aliasCompletion,
      hover: request('quickinfo', shadowAt('alias'))
    })
  );
  const shadowCompletion = request('completionInfo', shadowAt('renamed.missing'));
  assert(
    !shadowCompletion?.entries.some(
      entry => entry.name === 'getGlobalId' && entry.kind !== ts.ScriptElementKind.warning
    ),
    'nested parameter shadows Aura parameter'
  );
  return {
    typescript: ts.version,
    project,
    checks: [
      'config discovery',
      'util completion',
      'event alias chain',
      'localization completion',
      'quickinfo',
      'declaration definition',
      'signature',
      'plugin loaded',
      'renamed positional component/event',
      'helper completion/definition'
    ],
    pluginLog: log.filter(line => line.includes('aura-ts-poc'))
  };
});
await Effect.runPromise(
  program.pipe(
    Effect.tap(result =>
      Effect.log({ typescript: result.typescript, config: result.project?.configFileName, checks: result.checks })
    ),
    Effect.ensuring(Effect.sync(() => watchers.forEach(watcher => watcher.close())))
  )
);
