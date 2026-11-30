/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { completion, controllerFile, controllerText, helperFile, helperText, makeSession } from '../sessionHarness.js';

describe('Gate 3/4: helper symbol identity and private output', () => {
  it('renames from helper declaration or controller use; does not match unrelated same-name members', () => {
    const otherHelper = '/workspace/aura/Other/OtherHelper.js';
    const otherController = '/workspace/aura/Other/OtherController.js';
    const session = makeSession({
      files: new Map([
        [otherHelper, helperText],
        [otherController, controllerText]
      ])
    });
    session.open(helperFile);
    const positions = [
      [controllerFile, controllerText.indexOf('helper.save') + 8],
      [helperFile, helperText.indexOf('save') + 2]
    ] as const;
    positions.forEach(([file, position]) => {
      const locations = session.service.findRenameLocations(file, position, false, false, {});
      expect(locations).toHaveLength(2);
      expect(locations?.map(location => location.fileName).toSorted()).toEqual([controllerFile, helperFile]);
      expect(locations).toContainEqual(
        expect.objectContaining({ fileName: helperFile, textSpan: { start: helperText.indexOf('save'), length: 4 } })
      );
      expect(session.service.getReferencesAtPosition(file, position)?.length).toBe(2);
      expect(session.service.findReferences(file, position)?.flatMap(group => group.references).length).toBe(2);
      expect(JSON.stringify(locations)).not.toContain('.__aura_typescript_');
    });
    const completions = completion(session, controllerFile, controllerText, 'helper.');
    expect(JSON.stringify(completions)).not.toContain('.__aura_typescript_');
    session.close();
  });

  it('maps CRLF and UTF-16 precisely and leaves source bytes intact after edits', () => {
    const text = `// 😀\r\n${controllerText.replaceAll('\n', '\r\n')}`;
    const helper = `// 😀\r\n${helperText}`;
    const session = makeSession({
      files: new Map([
        [controllerFile, text],
        [helperFile, helper]
      ])
    });
    const position = text.indexOf('helper.save') + 8;
    expect(session.service.getDefinitionAndBoundSpan(controllerFile, position)).toMatchObject({
      textSpan: { start: text.indexOf('helper.save') + 7, length: 4 },
      definitions: [
        expect.objectContaining({ fileName: helperFile, textSpan: { start: helper.indexOf('save'), length: 4 } })
      ]
    });
    expect(session.service.getQuickInfoAtPosition(controllerFile, position)?.textSpan).toEqual({
      start: text.indexOf('helper.save') + 7,
      length: 4
    });
    expect(session.project.getScriptSnapshot(controllerFile)?.getText(0, text.length)).toBe(text);
    session.close();
  });
});
