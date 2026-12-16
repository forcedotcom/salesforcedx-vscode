/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as FileSystem from 'effect/FileSystem';
import * as Path from 'effect/Path';
import * as Effect from 'effect/Effect';
import { isContainer, test as containerTest } from '../fixtures';
import { noOrgDesktopTest } from '../fixtures/desktopFixtures';
import { runTest } from '../../runTest';

export const QA_COMPONENT = '<aura:component implements="c:QaContract">\n<c:aura1></c:aura1>\n</aura:component>\n';
export const QA_CONTROLLER = '({\n  run: function(component, event, helper) {\n    helper.save(component);\n  }\n});\n';
export const QA_HELPER =
  '({\n  /** Save the component identifier.\n   * @param {Aura.Component} component\n   * @returns {string}\n   */\n  save: function(component) { return component.getGlobalId(); }\n});\n';

/** Seeds only this desktop test's temporary SFDX workspace before extension startup. */
export const qaDesktopTest = noOrgDesktopTest.extend<{ workspaceDir: string }>({
  workspaceDir: ({ workspaceDir }, use) =>
    runTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const aura = path.join(workspaceDir, 'force-app', 'main', 'default', 'aura');
        yield* Effect.forEach(
          [
            ['QaUi/QaUi.cmp', QA_COMPONENT],
            ['QaUi/QaUiController.js', QA_CONTROLLER],
            ['QaUi/QaUiHelper.js', QA_HELPER],
            [
              'QaContract/QaContract.intf',
              '<aura:interface description="QA contract documentation"><aura:attribute name="entry" type="String"/></aura:interface>'
            ]
          ],
          ([relative, content]) =>
            fs
              .makeDirectory(path.dirname(path.join(aura, relative)), { recursive: true })
              .pipe(Effect.andThen(fs.writeFileString(path.join(aura, relative), content)))
        );
        yield* Effect.promise(() => use(workspaceDir));
      })
    )
});

/** The container fixture workspace already has the QA bundles for the Aura LS startup scan. */
export const qaTest = isContainer ? containerTest : qaDesktopTest;
