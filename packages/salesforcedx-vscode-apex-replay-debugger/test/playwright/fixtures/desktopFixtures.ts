/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  createDesktopTest,
  createMinimalOrg,
  env,
  execAsync,
  MINIMAL_ORG_ALIAS
} from '@salesforce/playwright-vscode-ext';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

type ApexClassFixture = {
  name: string;
  source: string;
};

const apexClassMetadata = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata">',
  '  <apiVersion>64.0</apiVersion>',
  '  <status>Active</status>',
  '</ApexClass>',
  ''
].join('\n');

const apexClasses: readonly ApexClassFixture[] = [
  {
    name: 'ReplayExample',
    source: [
      'public with sharing class ReplayExample {',
      '  public static void SayHello(String name) {',
      '    ReplayOrgOnly.run();',
      "    System.debug('Hello, ' + name + '!');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayExampleTest',
    source: [
      '@IsTest public class ReplayExampleTest {',
      '  @IsTest static void validateSayHello() {',
      "    System.debug('Starting validate');",
      "    ReplayExample.SayHello('Cody');",
      "    System.assertEquals(1, 1, 'all good');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayOrgOnly',
    source: [
      'public class ReplayOrgOnly {',
      '  public static void run() {',
      "    System.debug('org-only replay source');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'NestedRelExample',
    source: [
      'public with sharing class NestedRelExample {',
      '  public static void build() {',
      "    Account a = new Account(Name = 'Acme');",
      "    Contact c = new Contact(LastName = 'Bond', Account = a);",
      '    System.debug(c);',
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'AccountService',
    source: [
      'public with sharing class AccountService {',
      '  public Account createAccount(String accountName, String accountNumber, String tickerSymbol) {',
      '    Account newAcct = new Account(',
      '      Name = accountName,',
      '      AccountNumber = accountNumber,',
      '      TickerSymbol = accountNumber',
      '    );',
      '    return newAcct;',
      '  }',
      '}',
      ''
    ].join('\n')
  },
  ...[1, 2, 3, 4, 5, 6].map(index => ({
    name: `AccountService${index}`,
    source: [
      `public with sharing class AccountService${index} {`,
      '  public Account createAccount(String name) {',
      '    Account acct = new Account(Name = name);',
      '    return acct;',
      '  }',
      '}',
      ''
    ].join('\n')
  })),
  {
    name: 'ReplayApexClass1',
    source: [
      'public with sharing class ReplayApexClass1 {',
      '  public static void SayHello(String name) {',
      "    System.debug('Hello, ' + name + '!');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayApexClass1Test',
    source: [
      '@IsTest public class ReplayApexClass1Test {',
      '  @IsTest static void validateSayHello() {',
      "    System.debug('Starting validate');",
      "    ReplayApexClass1.SayHello('Cody');",
      "    System.assertEquals(1, 1, 'all good');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayApexClass2',
    source: [
      'public with sharing class ReplayApexClass2 {',
      '  public static void SayHello(String name) {',
      "    System.debug('Hello, ' + name + '!');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayApexClass2Test',
    source: [
      '@IsTest public class ReplayApexClass2Test {',
      '  @IsTest static void validateSayHelloTwo() {',
      "    System.debug('Starting validate');",
      "    ReplayApexClass2.SayHello('Cody');",
      "    System.assertEquals(1, 1, 'all good');",
      '  }',
      '}',
      ''
    ].join('\n')
  },
  {
    name: 'ReplayFailingApexTest',
    source: [
      '@IsTest public class ReplayFailingApexTest {',
      '  @IsTest static void validateFails() {',
      "    System.debug('Starting validate');",
      "    System.assertEquals(1, 2, 'expected failure');",
      '  }',
      '}',
      ''
    ].join('\n')
  }
];

const workspaceSettings = {
  'editor.autoClosingBrackets': 'never',
  'editor.autoClosingQuotes': 'never',
  'editor.autoClosingOvertype': 'never',
  'git.terminalAuthentication': false,
  'git.autofetch': false,
  'apex.loadWorkspace': {
    batchSize: 100,
    enabled: true
  },
  'salesforcedx-vscode-core.useMetadataExtensionCommands': true
};
const launchConfiguration = {
  version: '0.2.0',
  configurations: [
    {
      name: 'Prompt for Apex Replay Debug Log',
      type: 'apex-replay',
      request: 'launch',
      logFile: '${command:AskForLogFileName}',
      stopOnEntry: true,
      trace: true
    }
  ]
};

const fixtureClassesFor = (testFile: string): readonly ApexClassFixture[] => {
  if (testFile.endsWith('apexReplayDebugger.desktop.spec.ts')) {
    return apexClasses.filter(({ name }) => ['ReplayExample', 'ReplayExampleTest', 'ReplayOrgOnly'].includes(name));
  }
  if (testFile.endsWith('apexReplayDebuggerVariables.desktop.spec.ts')) {
    return apexClasses.filter(({ name }) => name === 'NestedRelExample');
  }
  if (testFile.endsWith('checkpoints.desktop.spec.ts')) {
    return apexClasses.filter(({ name }) => name === 'AccountService');
  }
  if (testFile.endsWith('debugApexTests.desktop.spec.ts')) {
    return apexClasses.filter(({ name }) => name.startsWith('ReplayApexClass') || name === 'ReplayFailingApexTest');
  }
  if (testFile.endsWith('errorPaths.desktop.spec.ts')) {
    return apexClasses.filter(({ name }) => /^AccountService[1-6]$/.test(name));
  }
  return [];
};

const writePreparedWorkspace = async (workspaceDir: string, apexClassFixtures: readonly ApexClassFixture[]): Promise<void> => {
  const classesDir = path.join(workspaceDir, 'force-app', 'main', 'default', 'classes');
  const scriptsDir = path.join(workspaceDir, 'scripts', 'apex');
  await Promise.all([
    fs.mkdir(classesDir, { recursive: true }),
    fs.mkdir(scriptsDir, { recursive: true }),
    fs.mkdir(path.join(workspaceDir, '.vscode'), { recursive: true })
  ]);

  await Promise.all([
    fs.writeFile(path.join(workspaceDir, '.vscode', 'settings.json'), JSON.stringify(workspaceSettings, null, 2)),
    fs.writeFile(path.join(workspaceDir, '.vscode', 'launch.json'), JSON.stringify(launchConfiguration, null, 2)),
    fs.writeFile(path.join(scriptsDir, 'anonymous.apex'), "System.debug('hello from anonymous apex');\n"),
    fs.writeFile(path.join(scriptsDir, 'nestedRel.apex'), 'NestedRelExample.build();\n'),
    fs.writeFile(
      path.join(scriptsDir, 'accountCheckpoint.apex'),
      "new AccountService().createAccount('Acme', '123', 'ACME');\n"
    ),
    fs.writeFile(path.join(scriptsDir, 'replayHello.apex'), "System.debug('hello, world');\n"),
    ...apexClassFixtures.flatMap(({ name, source }) => [
      fs.writeFile(path.join(classesDir, `${name}.cls`), source),
      fs.writeFile(path.join(classesDir, `${name}.cls-meta.xml`), apexClassMetadata)
    ])
  ]);
};

const deployPreparedWorkspace = async (workspaceDir: string, deploySource: boolean): Promise<void> => {
  if (!deploySource) return;
  await execAsync(
    `sf project deploy start --source-dir force-app/main/default/classes --target-org ${MINIMAL_ORG_ALIAS} --ignore-conflicts --wait 10`,
    { cwd: workspaceDir, env }
  );
  const orgOnlySource = path.join(workspaceDir, 'force-app', 'main', 'default', 'classes', 'ReplayOrgOnly.cls');
  await Promise.all([fs.rm(orgOnlySource, { force: true }), fs.rm(`${orgOnlySource}-meta.xml`, { force: true })]);
};

const baseDesktopTest = createDesktopTest({
  fixturesDir: __dirname,
  orgAlias: MINIMAL_ORG_ALIAS,
  // The Replay Debugger declares this as an extension dependency, but development-extension
  // launches do not install marketplace dependencies automatically.
  marketplaceExtensions: ['salesforce.apex-language-server-extension'],
  additionalExtensionDirs: [
    'salesforcedx-vscode-core',
    'salesforcedx-vscode-apex-log',
    'salesforcedx-vscode-apex-testing',
    'salesforcedx-vscode-metadata'
  ],
  disableOtherExtensions: false,
  recordVideo: false,
  beforeLaunch: createMinimalOrg,
  prepareWorkspace: async (workspaceDir, testInfo) => {
    const apexClassFixtures = fixtureClassesFor(testInfo.file);
    await writePreparedWorkspace(workspaceDir, apexClassFixtures);
    await deployPreparedWorkspace(workspaceDir, apexClassFixtures.length > 0);
  }
});

export const desktopTest = baseDesktopTest;
