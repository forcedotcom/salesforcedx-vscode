/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Command from '@effect/platform/Command';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import * as NodeContext from '@effect/platform-node/NodeContext';
import { chromium, expect } from '@playwright/test';
import { runTests } from '@vscode/test-electron';
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/Encoding';
import { isNotUndefined } from 'effect/Predicate';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { messages } from '../../packages/salesforcedx-vscode-lightning/out/src/messages/i18n.js';
import { commandFailed } from '../commandOutput.mts';
import { decodeProductionEvidence } from './captureProductionEvidence.mts';

const root = 'packages/salesforcedx-vscode-lightning/test/productionAuraHost';
const generated = `${root}/generated`;
const development = process.argv.includes('--development');
const extensionNames = ['lightning', 'services', ...(process.argv.includes('--lwc') ? ['lwc'] : [])];
const encode = Schema.encode(Schema.parseJson(Schema.Unknown));
const debugPort = 9337;
const submitAuraCommandPrompts = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    Effect.tryPromise(() => chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`)).pipe(
      Effect.retry(Schedule.recurs(60).pipe(Schedule.addDelay(() => '1 second')))
    ),
    connected => Effect.promise(() => connected.close())
  );
  const page = yield* Effect.sync(() =>
    browser
      .contexts()[0]
      ?.pages()
      .find(candidate => /workbench|localhost/.test(candidate.url()))
  ).pipe(
    Effect.filterOrFail(isNotUndefined, () => new HostDriverError({ message: 'No workbench page' })),
    Effect.retry(Schedule.recurs(30).pipe(Schedule.addDelay(() => '1 second')))
  );
  const prompts = [
    { name: 'ProductionApp', prompt: messages.aura_app_name_prompt, initialValue: '' },
    { name: 'ProductionComponent', prompt: messages.aura_component_name_prompt, initialValue: '' },
    { name: 'ProductionEvent', prompt: messages.aura_event_name_prompt, initialValue: '' },
    { name: 'ProductionInterface', prompt: messages.aura_interface_name_prompt, initialValue: '' },
    {
      name: 'RenamedProductionComponent',
      prompt: messages.aura_component_name_prompt,
      initialValue: 'ProductionComponent'
    }
  ];
  yield* Effect.forEach(prompts, ({ name, prompt, initialValue }) =>
    Effect.gen(function* () {
      // Widget visibility/value transitions can belong to the previous command.
      // Match the real production prompt and its initial value before typing.
      const input = page.locator('.quick-input-widget').filter({ hasText: prompt }).locator('input');
      yield* Effect.tryPromise(() => expect(input).toHaveValue(initialValue, { timeout: 300_000 }));
      yield* Effect.tryPromise(() => input.fill(name, { timeout: 300_000 }));
      // fill focuses the real input. Validation can replace its prompt text before
      // Playwright resolves the filtered locator again; submit the focused control.
      yield* Effect.tryPromise(() => page.keyboard.press('Enter'));
      yield* Effect.log('Aura production prompt submitted', name);
    })
  );
});
class HostDriverError extends Schema.TaggedError<HostDriverError>()('HostDriverError', { message: Schema.String }) {}
const execute = Effect.fn('productionAuraHost.command')(function* (command: string, args: readonly string[]) {
  const exitCode = yield* Command.make(command, ...args).pipe(
    Command.stdout('inherit'),
    Command.stderr('inherit'),
    Command.exitCode
  );
  if (exitCode !== 0)
    return yield* commandFailed(command, [...args], Number(exitCode), 'Production host command failed');
});

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const captureIndex = process.argv.indexOf('--capture');
  if (captureIndex !== -1) {
    const log = yield* fs.readFileString(process.argv[captureIndex + 1]);
    yield* fs.makeDirectory(`${generated}/evidence`, { recursive: true });
    yield* decodeProductionEvidence(log).pipe(
      Effect.flatMap(
        Effect.forEach(({ kind, text }) =>
          Effect.gen(function* () {
            const details = yield* Schema.decodeUnknown(
              Schema.parseJson(Schema.Struct({ workspaceUri: Schema.String }))
            )(text);
            const host = development ? 'development' : details.workspaceUri.startsWith('file:') ? 'desktop' : 'browser';
            const suffix = kind === 'EVIDENCE' ? '' : kind === 'OFF' ? 'Off' : 'Commands';
            yield* fs.writeFileString(`${generated}/evidence/${host}${suffix}.json`, text);
            yield* Effect.log('Captured production evidence', `${host}${suffix}`);
          })
        )
      )
    );
    const artifacts = yield* Effect.forEach(development ? [] : ['lightning', 'services', 'lwc'], name =>
      Effect.gen(function* () {
        const extensionPath = `${generated}/installed/${name}/extension`;
        if (!(yield* fs.exists(`${extensionPath}/package.json`))) return [];
        const packageDetails = yield* fs
          .readFileString(`${extensionPath}/package.json`)
          .pipe(Effect.flatMap(Schema.decodeUnknown(Schema.parseJson(Schema.Struct({ version: Schema.String })))));
        const file = `packages/salesforcedx-vscode-${name}/salesforcedx-vscode-${name}-${packageDetails.version}.vsix`;
        const bytes = yield* fs.readFile(file);
        const digest = yield* Effect.tryPromise(() =>
          globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
        );
        return [{ file, sha256: Encoding.encodeHex(new Uint8Array(digest)) }];
      })
    );
    const typescriptPackage =
      '/Applications/Visual Studio Code.app/Contents/Resources/app/extensions/node_modules/typescript/package.json';
    const desktopTypeScript = yield* fs
      .exists(typescriptPackage)
      .pipe(
        Effect.flatMap(exists =>
          exists
            ? fs
                .readFileString(typescriptPackage)
                .pipe(Effect.flatMap(Schema.decodeUnknown(Schema.parseJson(Schema.Struct({ version: Schema.String })))))
            : Effect.succeed(undefined)
        )
      );
    const workerFile =
      '.vscode-test-web/vscode-web-stable-661626d0e72f97806550790a98fb87116c9db825/extensions/typescript-language-features/dist/browser/typescript/tsserver.web.js';
    const browserTypeScript = yield* fs
      .exists(workerFile)
      .pipe(
        Effect.flatMap(exists =>
          exists
            ? fs
                .readFileString(workerFile)
                .pipe(Effect.map(text => text.match(/var [\w$]+="\d+\.\d+",[\w$]+="(\d+\.\d+\.\d+[^"]*)"/)?.[1]))
            : Effect.succeed(undefined)
        )
      );
    yield* fs.writeFileString(
      `${generated}/evidence/hostArtifacts.json`,
      yield* encode({
        checkout: path.resolve('.'),
        vscodeCommit: '661626d0e72f97806550790a98fb87116c9db825',
        desktopTypeScript,
        browserTypeScript,
        host: development ? 'development' : 'packaged',
        sourceAudit: development
          ? yield* fs
              .readFileString(`${generated}/developmentSourceAudit.json`)
              .pipe(Effect.flatMap(Schema.decodeUnknown(Schema.parseJson(Schema.Unknown))))
          : undefined,
        artifacts: artifacts.flat()
      })
    );
    return;
  }
  const fixtureFileContents = new Map<string, string>();
  const writeFixtureFile = (file: string, text: string) =>
    fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(file, text)),
      Effect.tap(() => Effect.sync(() => fixtureFileContents.set(file, text)))
    );
  yield* writeFixtureFile(
    `${generated}/package.json`,
    yield* encode({
      name: 'aura-production-host-test',
      publisher: 'salesforce',
      version: '0.0.1',
      engines: { vscode: '^1.129.0' },
      main: './hostTest.cjs',
      browser: './hostTest.cjs',
      capabilities: { virtualWorkspaces: true, untrustedWorkspaces: { supported: true } }
    })
  );
  yield* fs.makeDirectory(`${generated}/installed`, { recursive: true });
  yield* Effect.forEach(extensionNames, name =>
    Effect.gen(function* () {
      if (development) return;
      const packageDirectory = `packages/salesforcedx-vscode-${name}`;
      const packageDetails = yield* fs
        .readFileString(`${packageDirectory}/package.json`)
        .pipe(Effect.flatMap(Schema.decodeUnknown(Schema.parseJson(Schema.Struct({ version: Schema.String })))));
      yield* execute('unzip', [
        '-o',
        '-q',
        `${packageDirectory}/salesforcedx-vscode-${name}-${packageDetails.version}.vsix`,
        '-d',
        `${generated}/installed/${name}`
      ]);
    })
  );
  const workspace = `${generated}/workspace`;
  // Only this harness's generated fixture is recreated; never a caller workspace.
  yield* fs.remove(workspace, { recursive: true, force: true });
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/contactRow/contactRowController.js`,
    `({
    selectEntry: function(component, event, helper) { helper.fireSelection(component); }
})`
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/contactRow/contactRowHelper.js`,
    `({
    /** example text that should show up in hover */
    fireSelection: function(component) {
        const name = component.get('v.name');
        const selected = component.getEvent('entrySelected');
        if (selected && typeof name === 'string') {
            selected.setParams({name: name});
            selected.fire();
        }
    }
})`
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/contactRow/contactRow.cmp`,
    `<aura:component implements="c:namedEntry">
    <aura:attribute name="role" type="String" default=""/>
    <aura:registerEvent name="entrySelected" type="c:entrySelected"/>
    <div class="slds-box slds-m-bottom_x-small">
        <lightning:icon iconName="standard:contact" size="large" alternativeText="Fictional contact"/>
        <lightning:button label="{!v.name}" onclick="{!c.selectEntry}"/>
        <lightning:badge label="{!v.role}"/>
    </div>
</aura:component>`
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/namedEntry/namedEntry.intf`,
    '<aura:interface description="An entry with a display name"><aura:attribute name="name" type="String" access="public" default="Fictional contact"/></aura:interface>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/entrySelected/entrySelected.evt`,
    '<aura:event type="FOO" description="A fictional contact was selected"><aura:attribute name="name" type="String"/></aura:event>'
  );
  yield* writeFixtureFile(
    `${workspace}/sfdx-project.json`,
    yield* encode({
      packageDirectories: [{ path: 'force-app', default: true }, { path: 'extra-pkg' }],
      namespace: '',
      sourceApiVersion: '64.0'
    })
  );
  yield* writeFixtureFile(
    `${workspace}/.vscode/settings.json`,
    yield* encode({
      'typescript.tsserver.log': 'verbose',
      'js/ts.suggestionActions.enabled': true,
      'js/ts.tsserver.web.projectWideIntellisense.enabled': true,
      'auraLanguageServer.trace.server': 'verbose',
      'typescript.tsserver.web.projectWideIntellisense.enabled': true,
      'typescript.disableAutomaticTypeAcquisition': true,
      'salesforcedx-vscode-lightning.activationMode': process.argv.includes('--off') ? 'off' : 'autodetect',
      'auraProductionTest.templates': process.argv.includes('--templates'),
      'auraProductionTest.commandsOnly': process.argv.includes('--commands-only'),
      'auraProductionTest.lwc': process.argv.includes('--lwc')
    })
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Demo/DemoController.js`,
    `({
  run: function(cmp, evt, tools) {
    $A.util.isEmpty('');
    const eventAlias = $A.get('e.c:ready');
    eventAlias.setParams({}).fire();
    cmp.get('c.save').setParams({});
    evt.getParam('name');
    tools.save(cmp);
    $A.localizationService.formatDate(new Date());
    const alias = cmp; alias.getGlobalId();
    const result = this.other(); result.toUpperCase();
    const contextualResult = this.typedOther(cmp); contextualResult.toUpperCase();
  },
  other: function() { return 'ok'; },
  typedOther: function(cmp) { return cmp.getGlobalId(); },
  /** @param {string} text */
  annotated: function(text) { text.toUpperCase(); },
  standardApis: async function(cmp) {
    $A.getToken('section.configuration');
    cmp.getType();
    cmp.addEventHandler('change', function(changeEvent) { changeEvent.getName(); });
    const action = cmp.get('c.save');
    if (action) { action.setParam('recordId', '001'); action.getName().toUpperCase(); }
    $A.util.getBooleanValue('false');
    const storage = $A.storageService.initStorage({ name: 'production' });
    storage.getSize().then(size => size.toFixed());
    const awaitedSize = await storage.getSize(); awaitedSize.toFixed();
    const existingStorage = $A.storageService.getStorage('production');
    if (existingStorage) existingStorage.getName();
  }
});\n`
  );
  yield* Effect.forEach(['SyncOne', 'SyncTwo', 'SyncThree', 'AsyncTwo', 'AsyncThree'], name =>
    writeFixtureFile(
      `${workspace}/force-app/main/default/aura/Cold${name}/Cold${name}Controller.js`,
      `({ action: ${name.startsWith('Async') ? 'async ' : ''}function(${name.endsWith('One') ? 'cmp' : name.endsWith('Two') ? 'cmp, event' : 'cmp, event, helper'}) { cmp.getType(); } });\n`
    )
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Readiness/ReadinessController.js`,
    "({ run: function() { $A.util.isEmpty(''); } });\n"
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Demo/DemoHelper.js`,
    '({\n/** Save a component.\n * @param {Aura.Component} component\n * @returns {string}\n */\nsave: function(component) { return component.getGlobalId(); },\nother: function() { return "ok"; },\nviaThis: function() { const helperResult = this.other(); helperResult.toUpperCase(); }\n});\n'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Demo/DemoRenderer.js`,
    '({ render: function(view, helpers) { view.getGlobalId(); helpers.save(view); } });\n'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/QaNamedEntry/QaNamedEntry.intf`,
    '<aura:interface description="Named interface documentation"><aura:attribute name="entry" type="String"/></aura:interface>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Qa/Qa.cmp`,
    '<aura:component implements="c:QaNamedEntry"><c:Demo></c:Demo><lightning:formattedNumber value="12" style="currency"/><div style="color red"></div></aura:component>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/QaEvent/QaEvent.evt`,
    '<aura:event type="COMPONENT"/>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/GenericError/GenericErrorHelper.js`,
    '({ run: function(cmp) { const value = 1; value.notARealProperty(); } });\n'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/ParameterHints/ParameterHintsController.js`,
    `({ run: async function(component) {
      component.getGlobalId();
      const ordinary = function(value) { return value.toFixed(); }; ordinary(1);
      /** @type {number} */ const invalid = 'wrong';
    } });\n`
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/QaLate/QaLate.cmp`,
    '<aura:component><c:Late/></aura:component>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Demo/Demo.cmp`,
    '<aura:component description="Production documentation">\n<aura:attribute name="message" type="String" description="Message documentation"/>\n<aura:attribute name="nameOnly"/>\n<aura:attribute name="docsOnly" description="Documentation without a type."/>\n{!v.message}\n</aura:component>\n'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/Query/Query.cmp`,
    '<aura:component><c:Demo message="hello" docsOnly="ready" nameOnly="ready"/></aura:component>'
  );
  yield* writeFixtureFile(`${workspace}/extra-pkg/main/default/aura/Existing/Existing.cmp`, '<aura:component/>\n');
  yield* writeFixtureFile(
    `${workspace}/extra-pkg/main/default/aura/Existing/ExistingController.js`,
    "({ run: function(local) { local.getGlobalId(); $A.util.isEmpty(''); } });\n"
  );
  yield* writeFixtureFile(
    `${workspace}/extra-pkg/main/default/aura/jsconfig.json`,
    '{"compilerOptions":{"checkJs":false},"include":["**/*.js"]}\n'
  );
  yield* writeFixtureFile(`${workspace}/unrelated/jsconfig.json`, '{"include":["*.js"]}\n');
  yield* writeFixtureFile(
    `${workspace}/unrelated/plain.js`,
    "const ordinary = 'ready'; ordinary.toUpperCase(); $A.util.isEmpty(0);\n"
  );
  // Baseline LWC integration only: do not require fixes to legacy name/doc lookup.
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/lwc/productioncard/productioncard.js`,
    "import { LightningElement, api } from 'lwc'; export default class ProductionCard extends LightningElement {\n/** Public record identifier. */\n@api recordid;\n}\n"
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/lwc/productioncard/productioncard.html`,
    '<template><div>{recordid}</div></template>'
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/lwc/productionConsumer/productionConsumer.js`,
    "import { LightningElement } from 'lwc'; export default class ProductionConsumer extends LightningElement {}\n"
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/lwc/productionConsumer/productionConsumer.html`,
    '<template><c-productioncard recordid="hello"></c-productioncard></template>'
  );
  yield* Effect.forEach(['productioncard', 'productionConsumer'], name =>
    writeFixtureFile(
      `${workspace}/force-app/main/default/lwc/${name}/${name}.js-meta.xml`,
      '<LightningComponentBundle xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>64.0</apiVersion><isExposed>true</isExposed></LightningComponentBundle>'
    )
  );
  yield* writeFixtureFile(
    `${workspace}/force-app/main/default/aura/LwcQuery/LwcQuery.cmp`,
    '<aura:component><c:productioncard recordid="hello"/></aura:component>'
  );
  // Source web tests must use run:web's actual extension selection, not the
  // packaged fixture's explicit Aura list (which hid a missing launcher entry).
  const runWeb = yield* fs.readFileString('package.json').pipe(
    Effect.flatMap(
      Schema.decodeUnknown(
        Schema.parseJson(
          Schema.Struct({ wireit: Schema.Struct({ 'run:web': Schema.Struct({ command: Schema.String }) }) })
        )
      )
    ),
    Effect.map(packageJson => packageJson.wireit['run:web'].command)
  );
  const unpackedExtensionDirectories =
    development && process.argv.includes('--web')
      ? [...runWeb.matchAll(/--extension(?:Development)?Path(?:=|\s+)(\S+)/g)].map(match => path.resolve(match[1]))
      : extensionNames.map(name =>
          path.resolve(
            development ? `packages/salesforcedx-vscode-${name}` : `${generated}/installed/${name}/extension`
          )
        );
  if (development) {
    const lightningPackage = path.resolve('packages/salesforcedx-vscode-lightning/package.json');
    const pluginEntry = yield* Effect.try(() =>
      createRequire(lightningPackage).resolve('@salesforce/aura-typescript-plugin')
    );
    const physicalPluginEntry = yield* fs.realPath(pluginEntry);
    const pluginBytes = yield* fs.readFile(physicalPluginEntry);
    const pluginDigest = yield* Effect.tryPromise(() =>
      globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(pluginBytes).buffer)
    );
    yield* fs.writeFileString(
      `${generated}/developmentSourceAudit.json`,
      yield* encode({
        lightningPackage,
        pluginEntry,
        physicalPluginEntry,
        runWebCommand: process.argv.includes('--web') ? runWeb : undefined,
        sha256: Encoding.encodeHex(new Uint8Array(pluginDigest)),
        extensionDevelopmentPaths: unpackedExtensionDirectories
      })
    );
    yield* Effect.log('Aura source dependency resolved', pluginEntry);
  }
  const workspaceFiles = yield* encode(
    Object.fromEntries(
      [...fixtureFileContents]
        .filter(([file]) => file.startsWith(`${workspace}/`))
        .map(([file, text]) => [file.slice(workspace.length + 1), text])
    )
  );
  yield* Effect.tryPromise(() =>
    build({
      entryPoints: [`${root}/hostTest.ts`],
      outfile: `${generated}/hostTest.cjs`,
      bundle: true,
      platform: 'browser',
      format: 'cjs',
      external: ['vscode'],
      define: {
        AURA_WORKSPACE_FILES: workspaceFiles,
        AURA_DEVELOPMENT: String(development),
        AURA_COLD_HELPER_ONLY: String(process.argv.includes('--cold-helper-only')),
        AURA_COMMANDS_ONLY: String(process.argv.includes('--commands-only')),
        AURA_TEMPLATES: String(process.argv.includes('--templates')),
        AURA_LWC: String(process.argv.includes('--lwc')),
        AURA_OFF: String(process.argv.includes('--off'))
      }
    })
  );
  if (process.argv.includes('--desktop')) {
    // Electron's IPC socket must fit macOS's 103-character Unix socket path limit.
    const profile = yield* fs.makeTempDirectory({ prefix: 'aura-host-' });
    yield* Effect.log('Aura test user profile', profile);
    const extensions = path.resolve(`${generated}/desktop-extensions`);
    yield* fs.remove(extensions, { recursive: true, force: true });
    yield* fs.makeDirectory(extensions, { recursive: true });
    yield* Effect.forEach(development ? [] : unpackedExtensionDirectories, (source, index) =>
      fs.copy(source, `${extensions}/salesforce.${index}`, { overwrite: true })
    );
    const desktop = Effect.tryPromise(() =>
      runTests({
        vscodeExecutablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
        extensionDevelopmentPath: development
          ? [path.resolve(generated), ...unpackedExtensionDirectories]
          : path.resolve(generated),
        extensionTestsPath: path.resolve(`${generated}/hostTest.cjs`),
        extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined },
        launchArgs: [
          path.resolve(workspace),
          '--extensions-dir',
          extensions,
          '--user-data-dir',
          profile,
          '--skip-welcome',
          '--skip-release-notes',
          '--disable-workspace-trust',
          `--remote-debugging-port=${debugPort}`
        ]
      })
    );
    yield* process.argv.includes('--templates')
      ? Effect.all([desktop, submitAuraCommandPrompts], { concurrency: 'unbounded' })
      : desktop;
  }
  if (process.argv.includes('--web')) {
    const args = [
      '--browser=chromium',
      '--headless',
      '--port=3037',
      ...(!development || runWeb.split(/\s+/).includes('--coi') ? ['--coi'] : []),
      '--quality=stable',
      '--commit=661626d0e72f97806550790a98fb87116c9db825',
      `--extensionDevelopmentPath=${path.resolve(generated)}`,
      `--extensionTestsPath=${path.resolve(`${generated}/hostTest.cjs`)}`,
      ...unpackedExtensionDirectories.map(extension => `--extensionPath=${extension}`),
      '--printServerLog',
      '--verbose',
      ...(development
        ? [...runWeb.matchAll(/--browserOption=(\S+)/g)]
            .map(match => match[1])
            .filter(option => !option.startsWith('--remote-debugging-port='))
            .map(option => `--browserOption=${option}`)
        : []),
      `--browserOption=--remote-debugging-port=${debugPort}`,
      ...(process.argv.includes('--web-mount') ? [path.resolve(workspace)] : ['--folder-uri=memfs:/aura-production'])
    ];
    yield* Effect.log('Aura production web launch options', args);
    const web = execute(path.resolve('node_modules/.bin/vscode-test-web'), args);
    yield* process.argv.includes('--templates')
      ? Effect.all([web, submitAuraCommandPrompts], { concurrency: 'unbounded' })
      : web;
  }
}).pipe(Effect.scoped, Effect.provide(NodeContext.layer));

await Effect.runPromise(program);
